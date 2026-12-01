"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { isMapNode, supabase } from "@/lib/supabaseClient";
import type { MapNode } from "@/lib/supabaseClient";
import MapControls from "@/components/MapControls";
import { useMapCanvasSize } from "@/lib/useMapCanvasSize";
import { useMapCamera } from "@/lib/useMapCamera";

function readNodeId(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("id" in value)) {
    return null;
  }
  return typeof value.id === "string" ? value.id : null;
}

export default function Home() {
  const { viewportRef, canvasStyle } = useMapCanvasSize();
  const {
    cameraLayerRef,
    viewportProps,
    resetCamera,
  } = useMapCamera(viewportRef);
  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [realtimeError, setRealtimeError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [registrationReady, setRegistrationReady] = useState(false);
  const [isRegistered, setIsRegistered] = useState(false);
  const [studentId, setStudentId] = useState("");
  const [fullName, setFullName] = useState("");
  const [registrationError, setRegistrationError] = useState<string | null>(
    null,
  );
  const [registering, setRegistering] = useState(false);

  useEffect(() => {
    setIsRegistered(localStorage.getItem("seabling_participant") !== null);
    setRegistrationReady(true);
  }, []);

  async function handleParticipantSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRegistrationError(null);

    const cleanId = studentId.trim();
    const cleanName = fullName.trim();
    if (!/^\d{7}$/.test(cleanId)) {
      setRegistrationError("Student ID must be exactly 7 digits.");
      return;
    }
    if (!/^[A-Za-z\s.-]+$/.test(cleanName)) {
      setRegistrationError("Full name must be in English letters only.");
      return;
    }

    setRegistering(true);
    try {
      const { data: existingUser, error: lookupError } = await supabase
        .from("participants")
        .select("student_id")
        .eq("student_id", cleanId)
        .maybeSingle();

      if (lookupError) {
        setRegistrationError(
          `Could not check registration: ${lookupError.message}`,
        );
        return;
      }

      const participant = { student_id: cleanId, full_name: cleanName };
      if (existingUser) {
        localStorage.setItem(
          "seabling_participant",
          JSON.stringify(participant),
        );
        setIsRegistered(true);
        return;
      }

      const { error: insertError } = await supabase
        .from("participants")
        .insert([participant]);

      if (insertError) {
        if (insertError.code === "23505") {
          localStorage.setItem(
            "seabling_participant",
            JSON.stringify(participant),
          );
          setIsRegistered(true);
          return;
        }
        setRegistrationError(
          `Could not complete registration: ${insertError.message}`,
        );
        return;
      }

      localStorage.setItem(
        "seabling_participant",
        JSON.stringify(participant),
      );
      setIsRegistered(true);
    } catch (submitError: unknown) {
      setRegistrationError(
        submitError instanceof Error
          ? `Could not complete registration: ${submitError.message}`
          : "Could not complete registration. Please try again.",
      );
    } finally {
      setRegistering(false);
    }
  }

  useEffect(() => {
    let active = true;
    const realtimeOverrides = new Map<string, MapNode | null>();

    const channel = supabase
      .channel("visitor-map-nodes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "map_nodes" },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const deletedId = readNodeId(payload.old);
            if (!deletedId) return;
            realtimeOverrides.set(deletedId, null);
            setNodes((current) =>
              current.filter((node) => node.id !== deletedId),
            );
            setSelectedNodeId((current) =>
              current === deletedId ? null : current,
            );
            return;
          }

          const candidate: unknown = payload.new;
          if (!isMapNode(candidate)) {
            if (active) {
              setRealtimeError(
                "A live map update did not match the expected node fields.",
              );
            }
            return;
          }

          realtimeOverrides.set(candidate.id, candidate);
          setNodes((current) => {
            const index = current.findIndex((node) => node.id === candidate.id);
            if (index === -1) return [...current, candidate];

            const updated = [...current];
            updated[index] = candidate;
            return updated;
          });
        },
      )
      .subscribe((status) => {
        if (!active) return;
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setRealtimeError(
            "Live map updates are unavailable. Reload the page to get the latest positions.",
          );
        } else if (status === "SUBSCRIBED") {
          setRealtimeError(null);
        }
      });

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

      const mergedNodes = new Map(
        fetchedNodes.map((node) => [node.id, node] as const),
      );
      for (const [id, override] of realtimeOverrides) {
        if (override) mergedNodes.set(id, override);
        else mergedNodes.delete(id);
      }

      const result = Array.from(mergedNodes.values());
      setNodes(result);
      setSelectedNodeId(result[0]?.id ?? null);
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
      void supabase.removeChannel(channel);
    };
  }, []);

  const selectedNode =
    nodes.find((node) => node.id === selectedNodeId) ?? null;

  useEffect(() => {
    if (!selectedNode) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSelectedNodeId(null);
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedNode]);

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[#e7ece5] text-[#263d35]">
      <div
        ref={viewportRef}
        className="absolute inset-0 grid place-items-center overflow-hidden"
        style={{ touchAction: "none", overscrollBehavior: "none" }}
        {...viewportProps}
      >
        <div
          ref={cameraLayerRef}
          data-map-base-width={canvasStyle.width}
          data-map-base-height={canvasStyle.height}
          className="relative shrink-0 overflow-hidden"
          style={{
            ...canvasStyle,
            transformOrigin: "center",
          }}
        >
          <div
            className="absolute inset-0 bg-contain bg-center bg-no-repeat"
            style={{ backgroundImage: 'url("/models/Untitled-4.svg")' }}
            role="img"
            aria-label="SEABLING festival venue map"
          />
          {nodes.map((node, index) => (
            <button
              key={node.id}
              type="button"
              data-map-pin
              className="absolute z-10 flex flex-col items-center whitespace-nowrap"
              style={{
                left: `${node.x_percent}%`,
                top: `${node.y_percent}%`,
                transform: "translate3d(-50%, -50%, 0)",
              }}
              onClick={() => setSelectedNodeId(node.id)}
              aria-label={`Open ${node.label}`}
              aria-pressed={selectedNodeId === node.id}
            >
              <span
              className={`map-node-pin__marker grid size-9 place-items-center rounded-full border-2 border-white text-sm font-bold text-white shadow-lg ${
                  selectedNodeId === node.id
                    ? "bg-emerald-800 ring-4 ring-emerald-800/25"
                    : "bg-amber-600"
                }`}
              >
                {index + 1}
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
        <MapControls onReset={resetCamera} />
      </div>

      <header className="absolute left-3 top-3 z-20 rounded-lg bg-white/95 px-4 py-3 shadow md:left-5 md:top-5">
        <p className="text-sm font-bold tracking-[0.16em]">SEABLING</p>
        <p className="mt-1 text-xs text-stone-600">EVENT MAP</p>
      </header>

      {(loading || error || realtimeError) && (
        <div className="absolute left-1/2 top-20 z-20 w-[min(90vw,32rem)] -translate-x-1/2 rounded-lg bg-white/95 px-4 py-3 text-center text-sm shadow">
          {loading && <p role="status">Loading venue map…</p>}
          {error && (
            <p className="text-red-700" role="alert">
              {error}
            </p>
          )}
          {!error && realtimeError && (
            <p className="text-amber-800" role="status">
              {realtimeError}
            </p>
          )}
        </div>
      )}

      {selectedNode && (
        <aside
          className="absolute bottom-4 left-1/2 z-20 flex w-[min(90vw,28rem)] -translate-x-1/2 items-center justify-between gap-4 rounded-xl bg-white/95 p-4 shadow-xl"
          aria-live="polite"
        >
          <div className="min-w-0">
            <p className="text-[10px] font-semibold tracking-widest text-stone-500">
              MAP LOCATION
            </p>
            <h1 className="truncate font-semibold">{selectedNode.label}</h1>
          </div>
          <button
            className="grid size-9 shrink-0 place-items-center rounded-full bg-stone-100 text-xl"
            onClick={() => setSelectedNodeId(null)}
            type="button"
            aria-label="Close location details"
          >
            ×
          </button>
        </aside>
      )}

      {registrationReady && !isRegistered && (
        <div className="absolute inset-0 z-50 grid place-items-center overflow-y-auto bg-[#1f332b]/65 p-4 backdrop-blur-sm">
          <form
            className="grid w-full max-w-md gap-5 rounded-2xl border border-[#d6c89e] bg-[#fffdf6] p-6 text-[#263d35] shadow-2xl sm:p-8"
            onSubmit={handleParticipantSubmit}
            aria-labelledby="participant-registration-title"
          >
            <div>
              <p className="text-xs font-semibold tracking-[0.2em] text-[#927b46]">
                SEABLING · EVENT MAP
              </p>
              <h1
                id="participant-registration-title"
                className="mt-2 text-2xl font-semibold"
              >
                Welcome to SEABLING
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-stone-600">
                Enter your details to start exploring the venue.
              </p>
            </div>

            <label className="grid gap-2 text-sm font-medium">
              Student ID
              <input
                autoFocus
                autoComplete="off"
                className="min-h-12 rounded-lg border border-stone-300 bg-white px-3 py-2 outline-none transition focus:border-emerald-800 focus:ring-2 focus:ring-emerald-800/20"
                type="text"
                inputMode="numeric"
                maxLength={7}
                placeholder="6810802"
                value={studentId}
                onChange={(inputEvent) => setStudentId(inputEvent.target.value)}
                aria-label="Student ID"
                aria-invalid={Boolean(registrationError)}
                required
              />
            </label>

            <label className="grid gap-2 text-sm font-medium">
              Full Name
              <input
                autoComplete="name"
                className="min-h-12 rounded-lg border border-stone-300 bg-white px-3 py-2 outline-none transition focus:border-emerald-800 focus:ring-2 focus:ring-emerald-800/20"
                type="text"
                placeholder="Kittiphon Maneetan"
                value={fullName}
                onChange={(inputEvent) => setFullName(inputEvent.target.value)}
                aria-label="Full Name"
                aria-invalid={Boolean(registrationError)}
                required
              />
            </label>

            {registrationError && (
              <p className="text-sm text-red-700" role="alert">
                {registrationError}
              </p>
            )}

            <button
              className="min-h-12 rounded-lg bg-emerald-800 px-4 py-3 font-semibold text-white shadow transition hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-900 disabled:cursor-wait disabled:opacity-60"
              type="submit"
              disabled={registering}
            >
              {registering ? "Registering…" : "Start Exploring"}
            </button>
          </form>
        </div>
      )}
    </main>
  );
}
