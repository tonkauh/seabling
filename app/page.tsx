"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, PointerEvent as ReactPointerEvent } from "react";
import { isMapNode, supabase } from "@/lib/supabaseClient";
import type { MapNode } from "@/lib/supabaseClient";
import Image from "next/image";
import MapControls from "@/components/MapControls";
import { useMapCanvasSize } from "@/lib/useMapCanvasSize";
import { useMapCamera } from "@/lib/useMapCamera";

function readNodeId(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("id" in value)) {
    return null;
  }
  return typeof value.id === "string" ? value.id : null;
}

type SheetDragState = {
  pointerId: number;
  startY: number;
  currentY: number;
  startedAt: number;
  moved: boolean;
};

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
  const [sheetDragOffset, setSheetDragOffset] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const sheetDragRef = useRef<SheetDragState | null>(null);
  const suppressSheetClickRef = useRef(false);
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

  function handleSheetPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    sheetDragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      currentY: event.clientY,
      startedAt: performance.now(),
      moved: false,
    };
    setSheetDragOffset(0);
    setIsDraggingSheet(true);
  }

  function handleSheetPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    drag.currentY = event.clientY;
    const distance = Math.max(0, drag.currentY - drag.startY);
    if (distance > 8) drag.moved = true;
    setSheetDragOffset(distance);
  }

  function finishSheetDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    drag.currentY = event.clientY;
    const distance = Math.max(0, drag.currentY - drag.startY);
    const elapsed = Math.max(1, performance.now() - drag.startedAt);
    const velocity = distance / elapsed;
    const shouldClose = distance > 100 || (distance > 24 && velocity > 0.65);

    sheetDragRef.current = null;
    setIsDraggingSheet(false);
    setSheetDragOffset(0);

    if (drag.moved) suppressSheetClickRef.current = true;
    if (shouldClose) setSelectedNodeId(null);
  }

  function cancelSheetDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    sheetDragRef.current = null;
    setIsDraggingSheet(false);
    setSheetDragOffset(0);
  }

  function handleSheetClick() {
    if (suppressSheetClickRef.current) {
      suppressSheetClickRef.current = false;
      return;
    }
    setSelectedNodeId(null);
  }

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
              className="absolute z-10"
              style={{
                left: `${node.x_percent}%`,
                top: `${node.y_percent}%`,
                transform: "translate3d(-50%, -100%, 0)",
              }}
              onClick={() => setSelectedNodeId(node.id)}
              aria-label={`Open ${node.label}`}
              aria-pressed={selectedNodeId === node.id}
            >
              <span
                className="map-node-pin__marker relative block h-12 w-10"
                aria-hidden="true"
              >
                <span className="map-node-pin__shadow" />
                <span className="map-node-pin__body">
                  <svg viewBox="0 0 40 48" focusable="false">
                    <path d="M8 1.5h24a6.5 6.5 0 0 1 6.5 6.5v17.5a6.5 6.5 0 0 1-6.5 6.5h-5L20 46l-7-14H8a6.5 6.5 0 0 1-6.5-6.5V8A6.5 6.5 0 0 1 8 1.5Z" />
                  </svg>
                  <span className="map-node-pin__number">{index + 1}</span>
                </span>
              </span>
              <span
                className="map-node-pin__label rounded bg-white/95 px-2 py-1 text-xs font-semibold shadow"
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
          className="map-location-sheet absolute bottom-0 left-0 right-0 z-20 max-h-[min(68dvh,38rem)] overflow-y-auto overscroll-contain rounded-t-3xl border border-white/80 bg-[#fffefa]/[.98] px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3 shadow-[0_-16px_48px_rgba(38,61,53,0.22)] backdrop-blur-md sm:px-7 md:bottom-5 md:left-1/2 md:right-auto md:w-[min(90vw,34rem)] md:-translate-x-1/2 md:rounded-3xl md:px-7 md:pb-7"
          style={{
            translate: `0 ${sheetDragOffset}px`,
            transition: isDraggingSheet ? "none" : undefined,
          }}
          aria-labelledby="selected-location-title"
          aria-live="polite"
        >
          <button
            className="map-location-sheet__handle"
            type="button"
            aria-label="Close location drawer, or drag down to dismiss"
            onPointerDown={handleSheetPointerDown}
            onPointerMove={handleSheetPointerMove}
            onPointerUp={finishSheetDrag}
            onPointerCancel={cancelSheetDrag}
            onClick={handleSheetClick}
          >
            <span />
          </button>
          <button
            className="absolute right-4 top-5 grid size-11 shrink-0 place-items-center rounded-full bg-stone-100 text-xl text-stone-600 transition hover:bg-emerald-50 hover:text-emerald-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 sm:right-6 md:right-5 md:top-5"
            onClick={() => setSelectedNodeId(null)}
            type="button"
            aria-label="Close location details"
          >
            ×
          </button>
          <div className="flex items-start gap-3 pr-12">
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-emerald-100 text-sm font-bold text-emerald-900">
              {String(nodes.findIndex((node) => node.id === selectedNode.id) + 1).padStart(2, "0")}
            </span>
            <div className="min-w-0 pt-0.5">
              <p className="text-[10px] font-bold tracking-[0.18em] text-emerald-800">
                MAP LOCATION
              </p>
              <h1
                id="selected-location-title"
                className="mt-1 text-xl font-semibold leading-tight text-[#263d35]"
              >
                {selectedNode.label}
              </h1>
            </div>
          </div>
          <div className="my-4 border-t border-stone-200" />
          <section aria-label="About this location">
            <p className="text-[10px] font-bold tracking-[0.16em] text-stone-400">
              ABOUT THIS PLACE
            </p>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-stone-600">
              {selectedNode.description?.trim() ||
                "More details about this location are coming soon."}
            </p>
          </section>
          {selectedNode.image_url && (
            <figure className="mt-5 overflow-hidden rounded-2xl border border-stone-200 bg-stone-100">
              <Image
                src={selectedNode.image_url}
                alt={`${selectedNode.label} location`}
                width={1200}
                height={800}
                unoptimized
                className="max-h-64 w-full object-cover"
              />
            </figure>
          )}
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
