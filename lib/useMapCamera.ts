"use client";

import { useCallback, useEffect, useRef } from "react";
import type {
  PointerEvent as ReactPointerEvent,
  RefObject,
  WheelEvent as ReactWheelEvent,
} from "react";

// ─── Constants ────────────────────────────────────────────────────────────────

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const MIN_PIN_SCALE = 0.9;
const MAX_PIN_SCALE = 1.2;
const DOUBLE_TAP_INTERVAL = 320; // ms
const DOUBLE_TAP_DISTANCE = 28;  // px
const WHEEL_EASING_MS = 40;      // exponential easing time constant

// At CANVAS_SCALE=1 the canvas already fits the viewport at zoom=1.
const INITIAL_ZOOM = 1;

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
 * Animation-frame canvas camera for the venue map.
 *
 * Rendering strategy
 * ------------------
 * The canvas and HTML pins are rendered from the same camera snapshot.
 * Camera state stays in refs, so active pointer movement does not re-render React.
 */
export function useMapCamera(viewportRef: RefObject<HTMLDivElement | null>) {
  const cameraLayerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mapImageRef = useRef<HTMLImageElement>(null);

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
    // Fit the map's aspect-ratio-sized canvas inside the viewport.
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
   * Draw the map and position its HTML pins from one camera snapshot so they
   * remain aligned during pan and pinch gestures.
   */
  const renderCamera = useCallback(() => {
    frameRef.current = null;
    const layer = cameraLayerRef.current;
    const canvas = canvasRef.current;
    if (!layer || !canvas) return;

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

    // The canvas and pin coordinates already include camera zoom and pan.
    // Clear transforms left on this layer by the previous compositor renderer.
    layer.style.transform = "none";

    const base = getBaseSize(layer);
    const pixelRatio = window.devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.round(base.width * pixelRatio));
    const pixelHeight = Math.max(1, Math.round(base.height * pixelRatio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }

    const context = canvas.getContext("2d");
    if (context) {
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, base.width, base.height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";

      const image = mapImageRef.current;
      if (image?.complete && image.naturalWidth > 0) {
        context.translate(
          base.width / 2 + camera.x,
          base.height / 2 + camera.y,
        );
        context.scale(camera.zoom, camera.zoom);
        context.drawImage(
          image,
          -base.width / 2,
          -base.height / 2,
          base.width,
          base.height,
        );
      }
    }

    const pinScale = Math.min(
      Math.max(1 / camera.zoom, MIN_PIN_SCALE),
      MAX_PIN_SCALE,
    );
    layer.style.setProperty("--pin-scale", String(pinScale));
    layer.querySelectorAll<HTMLElement>("[data-map-pin]").forEach((pin) => {
      const xPercent = Number(pin.dataset.mapXPercent);
      const yPercent = Number(pin.dataset.mapYPercent);
      if (!Number.isFinite(xPercent) || !Number.isFinite(yPercent)) return;

      const mapX = (xPercent / 100) * base.width;
      const mapY = (yPercent / 100) * base.height;
      const screenX =
        base.width / 2 + camera.x + (mapX - base.width / 2) * camera.zoom;
      const screenY =
        base.height / 2 + camera.y + (mapY - base.height / 2) * camera.zoom;
      pin.style.left = `${screenX}px`;
      pin.style.top = `${screenY}px`;
    });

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
            const targetZoom = cam.zoom > INITIAL_ZOOM + 0.05 ? INITIAL_ZOOM : 2.5;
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

    // Re-render when pins are added, removed, or their stored coordinates change.
    const mutationObserver = new MutationObserver(() => scheduleRender());
    mutationObserver.observe(layer, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-map-x-percent", "data-map-y-percent"],
    });

    function handleWindowResize() {
      measureViewport();
      scheduleRender();
    }
    window.addEventListener("resize", handleWindowResize);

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
      window.removeEventListener("resize", handleWindowResize);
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
    canvasRef,
    mapImageRef,
    onMapImageLoad: scheduleRender,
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
