"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, PointerEvent } from "react";
import { isMapNode, supabase } from "@/lib/supabaseClient";
import type { MapNode } from "@/lib/supabaseClient";
import { useMapCanvasSize } from "@/lib/useMapCanvasSize";
import MapControls from "@/components/MapControls";
import { useMapCamera } from "@/lib/useMapCamera";

type DragState = {
  nodeId: string;
  pointerId: number;
  startX: number;
  startY: number;
  offsetXPercent: number;
  offsetYPercent: number;
  didMove: boolean;
};
type Coordinates = Pick<MapNode, "x_percent" | "y_percent">;
type SavedNode = Pick<MapNode, "label" | "x_percent" | "y_percent">;

function clampPercent(value: number) {
  return Math.min(100, Math.max(0, value));
}

export default function MapEditorPage() {
  const { viewportRef, canvasStyle } = useMapCanvasSize();
  const {
    cameraLayerRef,
    viewportProps,
    resetCamera,
    getMapPoint,
  } = useMapCamera(viewportRef);
  const dragRef = useRef<DragState | null>(null);
  const originalNodesRef = useRef(new Map<string, SavedNode>());
  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [usernameInput, setUsernameInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setIsUnlocked(sessionStorage.getItem("seabling_admin") === "true");
    setSessionReady(true);
  }, []);

  const selectedNode =
    nodes.find((node) => node.id === selectedNodeId) ?? null;
  const dirtyNodeCount = nodes.filter((node) => {
    const original = originalNodesRef.current.get(node.id);
    return (
      !original ||
      original.label !== node.label ||
      original.x_percent !== node.x_percent ||
      original.y_percent !== node.y_percent
    );
  }).length;

  useEffect(() => {
    if (!isUnlocked) {
      setNodes([]);
      originalNodesRef.current.clear();
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    void (async () => {
      const { data, error: queryError } = await supabase
        .from("map_nodes")
        .select("*");
      if (!active) return;
      if (queryError) {
        setError(`Could not load map nodes: ${queryError.message}`);
        setLoading(false);
        return;
      }

      const fetchedNodes: MapNode[] = [];
      for (const value of data) {
        const candidate: unknown = value;
        if (!isMapNode(candidate)) {
          setError(
            "The map_nodes table must contain id, label, x_percent, and y_percent columns with valid values.",
          );
          setLoading(false);
          return;
        }
        fetchedNodes.push(candidate);
      }

      originalNodesRef.current = new Map(
        fetchedNodes.map((node) => [
          node.id,
          {
            label: node.label,
            x_percent: node.x_percent,
            y_percent: node.y_percent,
          },
        ]),
      );
      setNodes(fetchedNodes);
      setSelectedNodeId(fetchedNodes[0]?.id ?? null);
      setLoading(false);
    })().catch((queryError: unknown) => {
      if (!active) return;
      setError(
        queryError instanceof Error
          ? `Could not load map nodes: ${queryError.message}`
          : "Could not load map nodes.",
      );
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [isUnlocked]);

  const updatePosition = useCallback(
    (nodeId: string, coordinates: Coordinates) => {
      setNodes((current) =>
        current.map((node) =>
          node.id === nodeId ? { ...node, ...coordinates } : node,
        ),
      );
    },
    [],
  );

  const positionFromPointer = useCallback(
    (event: PointerEvent<HTMLButtonElement>): Coordinates | null => {
      const canvas = cameraLayerRef.current;
      if (!canvas) return null;
      const point = getMapPoint(event.clientX, event.clientY);
      const bounds = canvas.getBoundingClientRect();
      if (!point || bounds.width <= 0 || bounds.height <= 0) {
        return null;
      }

      return {
        x_percent: (point.x / bounds.width) * 100,
        y_percent: (point.y / bounds.height) * 100,
      };
    },
    [cameraLayerRef, getMapPoint],
  );

  function handlePointerDown(
    event: PointerEvent<HTMLButtonElement>,
    nodeId: string,
  ) {
    const node = nodes.find((item) => item.id === nodeId);
    const pointerPosition = positionFromPointer(event);
    if (!node || !pointerPosition) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      nodeId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetXPercent: node.x_percent - pointerPosition.x_percent,
      offsetYPercent: node.y_percent - pointerPosition.y_percent,
      didMove: false,
    };
    setSelectedNodeId(nodeId);
  }

  function handlePointerMove(event: PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    if (
      !drag.didMove &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 3
    ) {
      return;
    }
    drag.didMove = true;
    const pointerPosition = positionFromPointer(event);
    if (pointerPosition) {
      updatePosition(drag.nodeId, {
        x_percent: clampPercent(
          pointerPosition.x_percent + drag.offsetXPercent,
        ),
        y_percent: clampPercent(
          pointerPosition.y_percent + drag.offsetYPercent,
        ),
      });
    }
  }

  function handlePointerUp(event: PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    if (drag.didMove) {
      const pointerPosition = positionFromPointer(event);
      if (pointerPosition) {
        updatePosition(drag.nodeId, {
          x_percent: clampPercent(
            pointerPosition.x_percent + drag.offsetXPercent,
          ),
          y_percent: clampPercent(
            pointerPosition.y_percent + drag.offsetYPercent,
          ),
        });
      }
    }
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function updateCoordinate(
    nodeId: string,
    coordinate: keyof Coordinates,
    value: string,
  ) {
    if (value.trim() === "") return;
    const parsedValue = Number(value);
    if (!Number.isFinite(parsedValue)) return;

    const node = nodes.find((item) => item.id === nodeId);
    if (!node) return;
    updatePosition(nodeId, {
      x_percent:
        coordinate === "x_percent"
          ? clampPercent(parsedValue)
          : node.x_percent,
      y_percent:
        coordinate === "y_percent"
          ? clampPercent(parsedValue)
          : node.y_percent,
    });
  }

  function updateLabel(nodeId: string, label: string) {
    setNodes((current) =>
      current.map((node) => (node.id === nodeId ? { ...node, label } : node)),
    );
  }

  async function addPin() {
    if (saving || loading) return;

    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const { data, error: insertError } = await supabase
        .from("map_nodes")
        .insert({ label: "New pin", x_percent: 50, y_percent: 50 })
        .select("*")
        .single();

      if (insertError) {
        setError(`Could not add pin: ${insertError.message}`);
        return;
      }

      const candidate: unknown = data;
      if (!isMapNode(candidate)) {
        setError("The new pin was saved, but its returned data is invalid.");
        return;
      }

      originalNodesRef.current.set(candidate.id, {
        label: candidate.label,
        x_percent: candidate.x_percent,
        y_percent: candidate.y_percent,
      });
      setNodes((current) => [...current, candidate]);
      setSelectedNodeId(candidate.id);
      setMessage("Pin added. Set its name and position, then save changes.");
    } catch (insertError: unknown) {
      setError(
        insertError instanceof Error
          ? `Could not add pin: ${insertError.message}`
          : "Could not add pin.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteSelectedPin() {
    if (!selectedNode || saving) return;
    if (!window.confirm(`Delete the "${selectedNode.label}" pin?`)) return;

    const deletedNode = selectedNode;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const { data, error: deleteError } = await supabase
        .from("map_nodes")
        .delete()
        .eq("id", deletedNode.id)
        .select("id")
        .maybeSingle();

      if (deleteError) {
        setError(`Could not delete pin: ${deleteError.message}`);
        return;
      }
      if (!data) {
        setError(
          "Could not delete pin. Check that the anon role has DELETE permission for map_nodes.",
        );
        return;
      }

      originalNodesRef.current.delete(deletedNode.id);
      setNodes((current) =>
        current.filter((node) => node.id !== deletedNode.id),
      );
      setSelectedNodeId((current) =>
        current === deletedNode.id
          ? nodes.find((node) => node.id !== deletedNode.id)?.id ?? null
          : current,
      );
      setMessage(`Deleted "${deletedNode.label}".`);
    } catch (deleteError: unknown) {
      setError(
        deleteError instanceof Error
          ? `Could not delete pin: ${deleteError.message}`
          : "Could not delete pin.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError(null);
    try {
      const { data, error: loginError } = await supabase
        .from("admin_users")
        .select("id")
        .eq("username", usernameInput.trim())
        .eq("password", passwordInput.trim())
        .maybeSingle();

      if (loginError) {
        setAuthError(`Could not check admin credentials: ${loginError.message}`);
        return;
      }

      if (!data) {
        setAuthError("Invalid Username or Password");
        return;
      }

      sessionStorage.setItem("seabling_admin", "true");
      setIsUnlocked(true);
      setSessionReady(true);
      setAuthError(null);
      setUsernameInput("");
      setPasswordInput("");
    } catch (loginError: unknown) {
      setAuthError(
        loginError instanceof Error
          ? loginError.message
          : "Could not sign in. Please try again.",
      );
    }
  }

  function handleSignOut() {
    sessionStorage.removeItem("seabling_admin");
    setIsUnlocked(false);
    setNodes([]);
    originalNodesRef.current.clear();
    setError(null);
    setMessage(null);
  }

  async function savePositions() {
    if (nodes.some((node) => !node.label.trim())) {
      setError("Pin names cannot be empty.");
      setMessage(null);
      return;
    }

    const changedNodes = nodes.filter((node) => {
      const original = originalNodesRef.current.get(node.id);
      return (
        !original ||
        original.label !== node.label ||
        original.x_percent !== node.x_percent ||
        original.y_percent !== node.y_percent
      );
    });
    if (changedNodes.length === 0) {
      setMessage("All node positions are already saved.");
      setError(null);
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      const results = await Promise.all(
        changedNodes.map(async (node) => {
          const { data, error: updateError } = await supabase
            .from("map_nodes")
            .update({
              label: node.label,
              x_percent: node.x_percent,
              y_percent: node.y_percent,
            })
            .eq("id", node.id)
            .select("id")
            .maybeSingle();
          return { node, data, error: updateError };
        }),
      );

      const saved = results.filter(({ data, error: updateError }) => {
        return data !== null && updateError === null;
      });
      const failed = results.filter(({ data, error: updateError }) => {
        return data === null || updateError !== null;
      });
      for (const { node } of saved) {
        originalNodesRef.current.set(node.id, {
          label: node.label,
          x_percent: node.x_percent,
          y_percent: node.y_percent,
        });
      }
      if (failed.length > 0) {
        const detail = failed.find(({ error: updateError }) => updateError)
          ?.error?.message;
        setError(
          `Could not save ${failed.length} of ${changedNodes.length} node position(s).${detail ? ` ${detail}` : ""}`,
        );
        return;
      }
      setMessage(`Saved ${saved.length} node position(s).`);
    } catch (saveError: unknown) {
      setError(
        saveError instanceof Error
          ? `Could not save node positions: ${saveError.message}`
          : "Could not save node positions.",
      );
    } finally {
      setSaving(false);
    }
  }

  const adminPanel = isUnlocked ? (
    <div className="grid gap-5">
      <div>
        <h1 className="text-lg font-semibold">Map positions</h1>
        <p className="mt-1 text-xs text-stone-500">
          Add pins, edit names, or drag to reposition.
        </p>
      </div>

      <button
        className="rounded border border-emerald-800 px-4 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50"
        disabled={saving || loading}
        onClick={() => void addPin()}
        type="button"
      >
        + Add pin
      </button>

      {loading ? (
        <p role="status">Loading map nodes…</p>
      ) : nodes.length === 0 ? (
        <p className="text-sm text-stone-600">No pins yet. Add one to start.</p>
      ) : (
        <>
          <label className="grid gap-1 text-sm">
            Select node
            <select
              className="rounded border border-stone-300 px-3 py-2"
              value={selectedNodeId ?? ""}
              onChange={(event) => setSelectedNodeId(event.target.value)}
            >
              {nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.label}
                </option>
              ))}
            </select>
          </label>

          {selectedNode && (
            <section aria-label={`${selectedNode.label} position`}>
              <h2 className="font-semibold">{selectedNode.label}</h2>
              <label className="mt-3 grid gap-1 text-xs">
                Pin name
                <input
                  className="w-full rounded border border-stone-300 px-3 py-2 text-sm"
                  type="text"
                  maxLength={100}
                  value={selectedNode.label}
                  onChange={(event) =>
                    updateLabel(selectedNode.id, event.target.value)
                  }
                />
              </label>
              <div className="mt-3 grid grid-cols-2 gap-3">
                {(
                  [
                    ["X position (%)", "x_percent"],
                    ["Y position (%)", "y_percent"],
                  ] as const
                ).map(([label, coordinate]) => (
                  <label className="grid gap-1 text-xs" key={coordinate}>
                    {label}
                    <input
                      className="w-full rounded border border-stone-300 px-3 py-2 text-sm"
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      value={selectedNode[coordinate]}
                      onChange={(event) =>
                        updateCoordinate(
                          selectedNode.id,
                          coordinate,
                          event.target.value,
                        )
                      }
                    />
                  </label>
                ))}
              </div>
              <p className="mt-3 text-xs text-stone-500">
                Drag a pin on the map or enter coordinates from 0 to 100.
              </p>
              <button
                className="mt-4 rounded border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                disabled={saving}
                onClick={() => void deleteSelectedPin()}
                type="button"
              >
                Delete selected pin
              </button>
            </section>
          )}
        </>
      )}

      {error && (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="text-sm text-emerald-800" role="status">
          {message}
        </p>
      )}

      <button
        className="rounded bg-emerald-800 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        disabled={saving || loading || dirtyNodeCount === 0}
        onClick={() => void savePositions()}
        type="button"
      >
        {saving ? "Saving…" : `Save Changes to DB (${dirtyNodeCount})`}
      </button>
    </div>
  ) : null;

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[#e7ece5] text-[#263d35]">
      <div
        ref={viewportRef}
        className="absolute inset-0 grid place-items-center overflow-hidden md:right-80"
        style={{ touchAction: "none", overscrollBehavior: "none" }}
        {...viewportProps}
      >
        <div
          ref={cameraLayerRef}
          data-map-base-width={canvasStyle.width}
          data-map-base-height={canvasStyle.height}
          className="relative shrink-0 overflow-hidden shadow-[0_12px_48px_rgba(38,61,53,0.2)]"
          style={{
            ...canvasStyle,
            transformOrigin: "center",
            backgroundImage: 'url("/models/Untitled-4.svg")',
            backgroundPosition: "center",
            backgroundRepeat: "no-repeat",
            backgroundSize: "100% 100%",
          }}
          role="group"
          aria-label="SEABLING venue map. Drag pins to adjust their positions."
        >
          {nodes.map((node) => (
            <button
              key={node.id}
              type="button"
              data-map-pin
              onClick={() => setSelectedNodeId(node.id)}
              onPointerDown={(event) => handlePointerDown(event, node.id)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className={`absolute z-10 flex touch-none flex-col items-center whitespace-nowrap ${
                selectedNodeId === node.id ? "z-20" : ""
              }`}
              style={{
                left: `${node.x_percent}%`,
                top: `${node.y_percent}%`,
                transform: "translate3d(-50%, -50%, 0)",
              }}
              aria-label={`Drag to move ${node.label}`}
              aria-pressed={selectedNodeId === node.id}
            >
              <span
                className={`map-node-pin__marker grid size-9 place-items-center rounded-full border-2 border-white text-sm font-bold text-white shadow-lg ${
                  selectedNodeId === node.id
                    ? "bg-emerald-700 ring-4 ring-emerald-700/25"
                    : "bg-amber-600"
                }`}
              >
                {nodes.indexOf(node) + 1}
              </span>
              <span
                className="mt-1 rounded bg-white/95 px-2 py-1 text-xs font-semibold shadow"
                style={{
                  transform:
                    node.x_percent < 30
                      ? "translateX(50%)"
                      : node.x_percent > 70
                        ? "translateX(-50%)"
                        : undefined,
                }}
              >
                {node.label}
              </span>
            </button>
          ))}
        </div>
        {isUnlocked && (
          <MapControls
            className="map-controls--editor"
            onReset={resetCamera}
          />
        )}
      </div>

      <header className="absolute left-3 top-3 z-20 flex items-center gap-4 rounded-lg bg-white/95 px-4 py-3 shadow md:left-5 md:top-5">
        <div>
          <p className="text-sm font-bold tracking-[0.16em]">SEABLING</p>
          <p className="mt-1 text-xs text-stone-600">ADMIN MAP EDITOR</p>
        </div>
        {isUnlocked && (
          <button
            className="rounded border border-stone-300 px-3 py-1.5 text-sm"
            onClick={handleSignOut}
            type="button"
          >
            Sign out
          </button>
        )}
      </header>

      {isUnlocked && (
        <aside className="absolute inset-x-0 bottom-0 z-30 max-h-[52dvh] overflow-y-auto rounded-t-2xl bg-white p-5 shadow-[0_-8px_36px_rgba(38,61,53,0.18)] md:inset-y-0 md:left-auto md:right-0 md:h-full md:max-h-none md:w-80 md:rounded-none md:shadow-xl">
          {adminPanel}
        </aside>
      )}

      {!sessionReady ? (
        <div className="absolute inset-0 z-40 grid place-items-center bg-stone-950/45 p-4 backdrop-blur-sm">
          <p className="rounded-xl bg-white px-6 py-4 shadow-xl" role="status">
            Loading editor…
          </p>
        </div>
      ) : !isUnlocked ? (
        <div className="absolute inset-0 z-40 grid place-items-center bg-stone-950/45 p-4 backdrop-blur-sm">
          <form
            className="grid w-full max-w-sm gap-4 rounded-2xl bg-white p-6 shadow-2xl"
            onSubmit={handleLogin}
          >
            <h1 className="text-xl font-semibold">SEABLING Admin</h1>
            <input
              autoComplete="username"
              autoFocus
              className="rounded border border-stone-300 px-3 py-3"
              type="text"
              placeholder="Username / Email"
              value={usernameInput}
              onChange={(event) => setUsernameInput(event.target.value)}
              aria-label="Username or email"
              required
            />
            <input
              autoComplete="current-password"
              className="rounded border border-stone-300 px-3 py-3"
              type="password"
              placeholder="Password"
              value={passwordInput}
              onChange={(event) => setPasswordInput(event.target.value)}
              aria-label="Password"
              required
            />
            {authError && (
              <p className="text-sm text-red-700" role="alert">
                {authError}
              </p>
            )}
            <button
              className="rounded bg-emerald-800 px-4 py-3 font-semibold text-white"
              type="submit"
            >
              Sign in
            </button>
            <p className="text-xs leading-relaxed text-stone-500">
              Enter the admin username and password registered for this event.
            </p>
          </form>
        </div>
      ) : null}
    </main>
  );
}
