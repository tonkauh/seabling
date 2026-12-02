"use client";

import { useCallback, useEffect, useRef } from "react";
import type {
  PointerEvent as ReactPointerEvent,
  RefObject,
  WheelEvent as ReactWheelEvent,
} from "react";

// ─── Constants ────────────────────────────────────────────────────────────────

const MIN_ZOOM = 1;
const MAX_ZOOM = 2;
const DOUBLE_TAP_INTERVAL = 320; // ms
const DOUBLE_TAP_DISTANCE = 28;  // px
const WHEEL_EASING_MS = 40;      // exponential easing time constant

// Initial zoom matches the canvas scale set in useMapCanvasSize (canvas is 2×
// viewport size), so the map fits the viewport exactly on first load.
const INITIAL_ZOOM = 0.5;

// ─── Types ────────────────────────────────────────────────────────────────────

type Point = { x: number; y: number };
// Camera: x/y are pixel offsets from viewport centre, zoom is scale factor
type Camera = { x: number; y: number; zoom: number };
type Size = { width: number; height: number };
type ViewportBounds = Size & { left: number; top: number };
type Tap = Point & { time: number };

// ─── Helpers ──────────────────────────────────────────────────────────────────

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** Read the natural (un-zoomed) canvas size from data attributes set by page.tsx. */
function getBaseSize(layer: HTMLDivElement): Size {
  const w = Number(layer.dataset.mapBaseWidth);
  const h = Number(layer.dataset.mapBaseHeight);
  return {
    width: Number.isFinite(w) && w > 0 ? w : layer.offsetWidth,
    height: Number.isFinite(h) && h > 0 ? h : layer.offsetHeight,
  };
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

/**
 * GPU-compositor camera for the venue map.
 *
 * Rendering strategy
 * ------------------
 * Everything — SVG artwork and all pins — lives inside `cameraLayerRef`.
 * The only DOM write per animation frame is:
 *
 *   layer.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${zoom})`
 *   layer.style.setProperty("--map-scale", zoom)
 *
 * The SVG's viewBox is set once at mount and never touched again, so the
 * browser renders SVG paths at full vector precision regardless of zoom level.
 * Pin positions are set once (percentage-based) when nodes mount; CSS reads
 * `--map-scale` to counter-scale them so they stay the same visual size.
 *
 * Zero layout thrash, zero paint during interaction — the compositor moves the
 * promoted layer entirely on the GPU, identical to how Google Maps works.
 */
export function useMapCamera(viewportRef: RefObject<HTMLDivElement | null>) {
  const cameraLayerRef = useRef<HTMLDivElement>(null);
  const mapSvgRef = useRef<SVGSVGElement>(null);

  // All camera state lives in a ref — no React re-renders during interaction.
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: INITIAL_ZOOM });

  const viewportBoundsRef = useRef<ViewportBounds>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });

  const pointersRef = useRef(new Map<number, Point>());
  const frameRef = useRef<number | null>(null);
  const interactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<Tap | null>(null);

  // Wheel easing: we interpolate toward a target camera over several frames.
  const wheelTargetRef = useRef<Camera | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);

  // ── Viewport measurement ────────────────────────────────────────────────────

  const measureViewport = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return viewportBoundsRef.current;
    const r = viewport.getBoundingClientRect();
    viewportBoundsRef.current = {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
    };
    return viewportBoundsRef.current;
  }, [viewportRef]);

  // ── Camera interaction marker (suppresses pin animations during movement) ───

  const markCameraInteraction = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.setAttribute("data-camera-active", "");
    if (interactionTimerRef.current !== null) clearTimeout(interactionTimerRef.current);
    interactionTimerRef.current = setTimeout(() => {
      viewport.removeAttribute("data-camera-active");
      interactionTimerRef.current = null;
    }, 140);
  }, [viewportRef]);

  // ── Zoom bounds ─────────────────────────────────────────────────────────────

  const getMinimumZoom = useCallback(() => {
    const layer = cameraLayerRef.current;
    if (!layer) return INITIAL_ZOOM;
    const base = getBaseSize(layer);
    const vp = viewportBoundsRef.current;
    if (!base.width || !base.height || !vp.width || !vp.height) return INITIAL_ZOOM;
    // The minimum zoom is whatever makes the canvas exactly fill the viewport.
    // Since the canvas is 2× viewport size, this works out to ~0.5 on most screens.
    return Math.min(INITIAL_ZOOM, vp.width / base.width, vp.height / base.height);
  }, []);

  // ── Camera clamping ─────────────────────────────────────────────────────────

  const clampCamera = useCallback((camera: Camera): Camera => {
    const layer = cameraLayerRef.current;
    if (!layer) return camera;
    const vp = viewportBoundsRef.current;
    const base = getBaseSize(layer);
    if (!base.width || !base.height || !vp.width || !vp.height) return camera;

    const minZoom = Math.min(INITIAL_ZOOM, vp.width / base.width, vp.height / base.height);
    const zoom = clamp(camera.zoom, minZoom, MAX_ZOOM);

    // At a given zoom, the scaled layer is base*zoom pixels wide/tall.
    // The layer is centred in the viewport, so panning range is symmetric.
    const scaledW = base.width * zoom;
    const scaledH = base.height * zoom;
    const maxX = Math.max(0, (scaledW - vp.width) / 2);
    const maxY = Math.max(0, (scaledH - vp.height) / 2);

    return {
      zoom,
      x: clamp(camera.x, -maxX, maxX),
      y: clamp(camera.y, -maxY, maxY),
    };
  }, []);

  // ── Focal-point zoom ────────────────────────────────────────────────────────

  /**
   * Returns a new camera that zooms by `factor` while keeping `anchor`
   * (viewport-local px) stationary on the map.
   */
  const getZoomedCamera = useCallback(
    (startCamera: Camera, factor: number, anchor?: Point): Camera => {
      const vp = viewportBoundsRef.current;
      if (!vp.width || !vp.height) return startCamera;
      const camera = clampCamera(startCamera);
      const zoom = clamp(camera.zoom * factor, getMinimumZoom(), MAX_ZOOM);
      const pt = anchor ?? { x: vp.width / 2, y: vp.height / 2 };
      const base = cameraLayerRef.current ? getBaseSize(cameraLayerRef.current) : null;
      if (!base?.width || !base?.height) return camera;

      // Fraction of the map canvas under the anchor point before the zoom.
      const fx = (pt.x - (vp.width / 2 + camera.x - (base.width * camera.zoom) / 2))
        / (base.width * camera.zoom);
      const fy = (pt.y - (vp.height / 2 + camera.y - (base.height * camera.zoom) / 2))
        / (base.height * camera.zoom);

      return clampCamera({
        zoom,
        x: pt.x - vp.width / 2 - (fx - 0.5) * base.width * zoom,
        y: pt.y - vp.height / 2 - (fy - 0.5) * base.height * zoom,
      });
    },
    [getMinimumZoom, clampCamera],
  );

  // ── Render ──────────────────────────────────────────────────────────────────

  /**
   * The only function that writes to the DOM.  It writes exactly two things:
   *   1. layer.style.transform  — moves the compositor layer (GPU only, no paint)
   *   2. layer CSS --map-scale  — CSS propagates to pins for inverse scaling
   *
   * The SVG viewBox is NEVER touched here.  The SVG always renders at its full
   * 2400×1792 resolution; the layer transform provides the zoom effect.
   */
  const renderCamera = useCallback(() => {
    frameRef.current = null;
    const layer = cameraLayerRef.current;
    if (!layer) return;

    let camera = cameraRef.current;

    // Wheel easing: exponential interpolation toward target.
    const wheelTarget = wheelTargetRef.current;
    if (wheelTarget) {
      const now = performance.now();
      const elapsed = lastFrameTimeRef.current === null
        ? 16
        : Math.min(now - lastFrameTimeRef.current, 32);
      const p = 1 - Math.exp(-elapsed / WHEEL_EASING_MS);
      const target = clampCamera(wheelTarget);
      const next = clampCamera({
        zoom: camera.zoom + (target.zoom - camera.zoom) * p,
        x:    camera.x    + (target.x    - camera.x)    * p,
        y:    camera.y    + (target.y    - camera.y)    * p,
      });

      if (
        Math.abs(target.zoom - next.zoom) < 0.001 &&
        Math.abs(target.x    - next.x)    < 0.1   &&
        Math.abs(target.y    - next.y)    < 0.1
      ) {
        camera = target;
        wheelTargetRef.current = null;
        lastFrameTimeRef.current = null;
      } else {
        camera = next;
        lastFrameTimeRef.current = now;
      }
    } else {
      lastFrameTimeRef.current = null;
    }

    camera = clampCamera(camera);
    cameraRef.current = camera;

    // ── Single GPU-compositor write ──
    // translate3d keeps the layer on a separate compositor layer (no repaint).
    // scale(zoom) zooms the entire layer — SVG + pins — in one GPU operation.
    layer.style.transform = `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.zoom})`;

    // One CSS variable write drives pin counter-scaling via CSS clamp().
    // No per-pin JS loop needed.
    layer.style.setProperty("--map-scale", String(camera.zoom));

    if (wheelTargetRef.current) {
      frameRef.current = requestAnimationFrame(renderCamera);
    }
  }, [clampCamera]);

  const scheduleRender = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(renderCamera);
  }, [renderCamera]);

  // ── Zoom helpers ────────────────────────────────────────────────────────────

  const zoomAt = useCallback(
    (factor: number, anchor?: Point) => {
      wheelTargetRef.current = null;
      lastFrameTimeRef.current = null;
      cameraRef.current = getZoomedCamera(cameraRef.current, factor, anchor);
      scheduleRender();
    },
    [getZoomedCamera, scheduleRender],
  );

  // ── Event handlers ──────────────────────────────────────────────────────────

  const handleWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      markCameraInteraction();
      const vp = viewportBoundsRef.current;
      const deltaY = event.deltaY * (
        event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
        event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? vp.height : 1
      );
      wheelTargetRef.current = getZoomedCamera(
        wheelTargetRef.current ?? cameraRef.current,
        Math.exp(-deltaY * 0.0015),
        { x: event.clientX - vp.left, y: event.clientY - vp.top },
      );
      scheduleRender();
    },
    [getZoomedCamera, markCameraInteraction, scheduleRender],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("button, input, select")) return;

      if (event.pointerType === "touch") {
        if (pointersRef.current.size === 0) {
          // Double-tap to toggle zoom
          const prev = lastTapRef.current;
          if (
            prev &&
            performance.now() - prev.time <= DOUBLE_TAP_INTERVAL &&
            Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= DOUBLE_TAP_DISTANCE
          ) {
            const vp = viewportBoundsRef.current;
            const cam = clampCamera(cameraRef.current);
            const targetZoom = cam.zoom > INITIAL_ZOOM + 0.05 ? INITIAL_ZOOM : INITIAL_ZOOM * 2;
            zoomAt(targetZoom / cam.zoom, {
              x: event.clientX - vp.left,
              y: event.clientY - vp.top,
            });
            lastTapRef.current = null;
            pointersRef.current.clear();
            return;
          }
          lastTapRef.current = { x: event.clientX, y: event.clientY, time: performance.now() };
        } else {
          lastTapRef.current = null;
        }
      }

      markCameraInteraction();
      wheelTargetRef.current = null;
      lastFrameTimeRef.current = null;
      if (event.pointerType !== "touch") pointersRef.current.clear();
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [clampCamera, markCameraInteraction, zoomAt],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const pointers = pointersRef.current;
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      if (event.pointerType === "touch") lastTapRef.current = null;
      markCameraInteraction();
      wheelTargetRef.current = null;
      lastFrameTimeRef.current = null;

      const oldPointers = Array.from(pointers.values());
      pointers.set(event.pointerId, { ...previous, x: event.clientX, y: event.clientY });
      const newPointers = Array.from(pointers.values());
      const vp = viewportBoundsRef.current;
      if (!vp.width || !vp.height) return;

      // ── Pinch-to-zoom (2 fingers) ──
      if (event.pointerType === "touch" && oldPointers.length >= 2) {
        const [o1, o2] = oldPointers;
        const [n1, n2] = newPointers;
        const oldDist = Math.hypot(o1.x - o2.x, o1.y - o2.y);
        if (oldDist <= 0) return;
        const newDist = Math.hypot(n1.x - n2.x, n1.y - n2.y);
        const oldMid = { x: (o1.x + o2.x) / 2 - vp.left, y: (o1.y + o2.y) / 2 - vp.top };
        const newMid = { x: (n1.x + n2.x) / 2 - vp.left, y: (n1.y + n2.y) / 2 - vp.top };
        const layer = cameraLayerRef.current;
        if (!layer) return;
        const base = getBaseSize(layer);
        const cam = clampCamera(cameraRef.current);
        const zoom = clamp(cam.zoom * (newDist / oldDist), getMinimumZoom(), MAX_ZOOM);
        const fx = (oldMid.x - (vp.width / 2 + cam.x - (base.width * cam.zoom) / 2))
          / (base.width * cam.zoom);
        const fy = (oldMid.y - (vp.height / 2 + cam.y - (base.height * cam.zoom) / 2))
          / (base.height * cam.zoom);
        cameraRef.current = clampCamera({
          zoom,
          x: newMid.x - vp.width / 2  - (fx - 0.5) * base.width  * zoom,
          y: newMid.y - vp.height / 2 - (fy - 0.5) * base.height * zoom,
        });
        scheduleRender();
        return;
      }

      // ── Single-finger pan ──
      if (event.pointerType === "touch" && newPointers.length !== 1) return;
      cameraRef.current = clampCamera({
        ...cameraRef.current,
        x: cameraRef.current.x + event.clientX - previous.x,
        y: cameraRef.current.y + event.clientY - previous.y,
      });
      scheduleRender();
    },
    [getMinimumZoom, clampCamera, scheduleRender, markCameraInteraction],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      pointersRef.current.delete(event.pointerId);
      markCameraInteraction();
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    },
    [markCameraInteraction],
  );

  const resetCamera = useCallback(() => {
    wheelTargetRef.current = null;
    lastFrameTimeRef.current = null;
    cameraRef.current = { x: 0, y: 0, zoom: INITIAL_ZOOM };
    scheduleRender();
  }, [scheduleRender]);

  const getMapPoint = useCallback(
    (clientX: number, clientY: number): Point | null => {
      const layer = cameraLayerRef.current;
      const vp = viewportBoundsRef.current;
      if (!layer || !vp.width || !vp.height) return null;
      const base = getBaseSize(layer);
      const cam = cameraRef.current;
      return {
        x: (clientX - vp.left - vp.width / 2 - cam.x) / cam.zoom + base.width / 2,
        y: (clientY - vp.top - vp.height / 2 - cam.y) / cam.zoom + base.height / 2,
      };
    },
    [],
  );

  // ── Setup effect ────────────────────────────────────────────────────────────

  useEffect(() => {
    const viewport = viewportRef.current;
    const layer = cameraLayerRef.current;
    if (!viewport || !layer) return;

    measureViewport();

    // Re-measure and re-render on viewport/layer resize.
    const resizeObserver = new ResizeObserver(() => {
      measureViewport();
      scheduleRender();
    });
    resizeObserver.observe(viewport);
    resizeObserver.observe(layer);

    // Re-render when nodes are added/removed or their data attributes change
    // (e.g. realtime Supabase updates moving a pin).
    const mutationObserver = new MutationObserver(() => scheduleRender());
    mutationObserver.observe(layer, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "data-map-base-width",
        "data-map-base-height",
        "data-map-x-percent",
        "data-map-y-percent",
      ],
    });

    scheduleRender();

    // ── Non-passive native touch listeners ───────────────────────────────────
    // React synthetic events fire after the browser has already decided whether
    // to scroll/pull-to-refresh.  Non-passive native listeners give us the
    // synchronous preventDefault() needed to suppress that on iOS and Android.
    function onTouchStart(e: TouchEvent) {
      if (e.touches.length >= 2) e.preventDefault();
    }
    function onTouchMove(e: TouchEvent) {
      e.preventDefault();
    }
    viewport.addEventListener("touchstart", onTouchStart, { passive: false });
    viewport.addEventListener("touchmove",  onTouchMove,  { passive: false });

    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove",  onTouchMove);
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      if (interactionTimerRef.current !== null) {
        clearTimeout(interactionTimerRef.current);
        interactionTimerRef.current = null;
      }
      lastTapRef.current = null;
      viewport.removeAttribute("data-camera-active");
    };
  }, [viewportRef, measureViewport, scheduleRender]);

  return {
    cameraLayerRef,
    mapSvgRef,
    viewportProps: {
      onWheel: handleWheel,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerUp,
    },
    resetCamera,
    getMapPoint,
  };
}
