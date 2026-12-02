"use client";

import { useCallback, useEffect, useRef } from "react";
import type {
  PointerEvent as ReactPointerEvent,
  RefObject,
  WheelEvent as ReactWheelEvent,
} from "react";

const INITIAL_ZOOM = 1;
const MAX_ZOOM = 4;
const DOUBLE_TAP_INTERVAL = 320;
const DOUBLE_TAP_DISTANCE = 28;
const WHEEL_EASING_MS = 40;
const MAP_VIEWBOX = { x: 0, y: 0, width: 2400, height: 1792 };

type Point = { x: number; y: number };
type Camera = Point & { zoom: number };
type Size = { width: number; height: number };
type ViewportBounds = Size & { left: number; top: number };
type Tap = Point & { time: number };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function getBaseSize(layer: HTMLDivElement): Size {
  const width = Number(layer.dataset.mapBaseWidth);
  const height = Number(layer.dataset.mapBaseHeight);
  return {
    width: Number.isFinite(width) && width > 0 ? width : layer.offsetWidth,
    height: Number.isFinite(height) && height > 0 ? height : layer.offsetHeight,
  };
}

export function useMapCamera(
  viewportRef: RefObject<HTMLDivElement | null>,
) {
  const cameraLayerRef = useRef<HTMLDivElement>(null);
  const mapSvgRef = useRef<SVGSVGElement>(null);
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
  const wheelTargetRef = useRef<Camera | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);

  const markCameraInteraction = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    viewport.setAttribute("data-camera-active", "");
    if (interactionTimerRef.current !== null) {
      clearTimeout(interactionTimerRef.current);
    }
    interactionTimerRef.current = setTimeout(() => {
      viewport.removeAttribute("data-camera-active");
      interactionTimerRef.current = null;
    }, 140);
  }, [viewportRef]);

  const measureViewport = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return viewportBoundsRef.current;

    const bounds = viewport.getBoundingClientRect();
    viewportBoundsRef.current = {
      left: bounds.left,
      top: bounds.top,
      width: bounds.width,
      height: bounds.height,
    };
    return viewportBoundsRef.current;
  }, [viewportRef]);

  const getMinimumZoom = useCallback(() => {
    const layer = cameraLayerRef.current;
    if (!layer) return INITIAL_ZOOM;
    const baseSize = getBaseSize(layer);
    if (!baseSize.width || !baseSize.height) return INITIAL_ZOOM;

    const bounds = viewportBoundsRef.current;
    if (!bounds.width || !bounds.height) return INITIAL_ZOOM;
    return Math.min(
      INITIAL_ZOOM,
      bounds.width / baseSize.width,
      bounds.height / baseSize.height,
    );
  }, []);

  const clampCamera = useCallback((camera: Camera): Camera => {
    const layer = cameraLayerRef.current;
    if (!layer) return camera;

    const viewportBounds = viewportBoundsRef.current;
    const baseSize = getBaseSize(layer);
    if (
      !baseSize.width ||
      !baseSize.height ||
      !viewportBounds.width ||
      !viewportBounds.height
    ) {
      return camera;
    }
    const minZoom = Math.min(
      INITIAL_ZOOM,
      viewportBounds.width / baseSize.width,
      viewportBounds.height / baseSize.height,
    );
    const zoom = clamp(camera.zoom, minZoom, MAX_ZOOM);
    const width = baseSize.width * zoom;
    const height = baseSize.height * zoom;
    const maxX = Math.max(0, (width - viewportBounds.width) / 2);
    const maxY = Math.max(0, (height - viewportBounds.height) / 2);

    return {
      zoom,
      x: clamp(camera.x, -maxX, maxX),
      y: clamp(camera.y, -maxY, maxY),
    };
  }, []);

  const getZoomedCamera = useCallback(
    (startCamera: Camera, factor: number, anchor?: Point): Camera => {
      const bounds = viewportBoundsRef.current;
      if (!bounds.width || !bounds.height) return startCamera;
      const camera = clampCamera(startCamera);
      const zoom = clamp(camera.zoom * factor, getMinimumZoom(), MAX_ZOOM);
      const point = anchor ?? { x: bounds.width / 2, y: bounds.height / 2 };
      const baseSize = cameraLayerRef.current
        ? getBaseSize(cameraLayerRef.current)
        : null;
      if (!baseSize || !baseSize.width || !baseSize.height) return camera;
      const mapFraction = {
        x:
          (point.x -
            (bounds.width / 2 +
              camera.x -
              (baseSize.width * camera.zoom) / 2)) /
          (baseSize.width * camera.zoom),
        y:
          (point.y -
            (bounds.height / 2 +
              camera.y -
              (baseSize.height * camera.zoom) / 2)) /
          (baseSize.height * camera.zoom),
      };

      return clampCamera({
        zoom,
        x:
          point.x -
          bounds.width / 2 -
          (mapFraction.x - 0.5) * baseSize.width * zoom,
        y:
          point.y -
          bounds.height / 2 -
          (mapFraction.y - 0.5) * baseSize.height * zoom,
      });
    },
    [getMinimumZoom, clampCamera],
  );

  const renderCamera = useCallback(() => {
    frameRef.current = null;
    const layer = cameraLayerRef.current;
    const svg = mapSvgRef.current;
    if (!layer || !svg) return;
    const wheelTarget = wheelTargetRef.current;
    let camera = cameraRef.current;

    if (wheelTarget) {
      const now = performance.now();
      const previousTime = lastFrameTimeRef.current;
      const elapsed = previousTime === null ? 16 : Math.min(now - previousTime, 32);
      const progress = 1 - Math.exp(-elapsed / WHEEL_EASING_MS);
      const target = clampCamera(wheelTarget);
      const next = clampCamera({
        zoom: camera.zoom + (target.zoom - camera.zoom) * progress,
        x: camera.x + (target.x - camera.x) * progress,
        y: camera.y + (target.y - camera.y) * progress,
      });

      if (
        Math.abs(target.zoom - next.zoom) < 0.001 &&
        Math.abs(target.x - next.x) < 0.1 &&
        Math.abs(target.y - next.y) < 0.1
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
    const baseSize = getBaseSize(layer);
    const viewport = viewportBoundsRef.current;
    const viewBoxWidth =
      (MAP_VIEWBOX.width * viewport.width) / (baseSize.width * camera.zoom);
    const viewBoxHeight =
      (MAP_VIEWBOX.height * viewport.height) / (baseSize.height * camera.zoom);
    const centerX =
      MAP_VIEWBOX.x +
      MAP_VIEWBOX.width / 2 -
      (camera.x * MAP_VIEWBOX.width) / (baseSize.width * camera.zoom);
    const centerY =
      MAP_VIEWBOX.y +
      MAP_VIEWBOX.height / 2 -
      (camera.y * MAP_VIEWBOX.height) / (baseSize.height * camera.zoom);
    const viewBox = {
      x: centerX - viewBoxWidth / 2,
      y: centerY - viewBoxHeight / 2,
      width: viewBoxWidth,
      height: viewBoxHeight,
    };

    svg.setAttribute(
      "viewBox",
      `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`,
    );
    // Inverse scale keeps every pin at a constant visual size regardless of zoom
    // level.  At zoom 1 scale(1/1)=1× — no change.  At zoom 4 scale(0.25) —
    // the pin shrinks back to its original CSS pixel footprint so it stays
    // crisp and correctly anchored to its point on the map.
    const pinScale = 1 / camera.zoom;
    layer.querySelectorAll<HTMLElement>("[data-map-pin]").forEach((pin) => {
      const xPercent = Number(pin.dataset.mapXPercent);
      const yPercent = Number(pin.dataset.mapYPercent);
      if (!Number.isFinite(xPercent) || !Number.isFinite(yPercent)) return;
      const mapX = MAP_VIEWBOX.x + (xPercent / 100) * MAP_VIEWBOX.width;
      const mapY = MAP_VIEWBOX.y + (yPercent / 100) * MAP_VIEWBOX.height;
      pin.style.left = `${((mapX - viewBox.x) / viewBox.width) * viewport.width}px`;
      pin.style.top = `${((mapY - viewBox.y) / viewBox.height) * viewport.height}px`;
      // Keep the bottom-centre anchor point stationary while scaling.
      // The pin's initial CSS transform is translate3d(-50%, -96.875%, 0);
      // we prepend the inverse-zoom scale around that same origin so the tip
      // of the pin stays exactly on the map coordinate.
      pin.style.transform = `translate3d(-50%, -96.875%, 0) scale(${pinScale})`;
    });

    if (wheelTargetRef.current) {
      frameRef.current = requestAnimationFrame(renderCamera);
    }
  }, [clampCamera]);

  const scheduleRender = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(renderCamera);
  }, [renderCamera]);

  const zoomAt = useCallback(
    (factor: number, anchor?: Point) => {
      wheelTargetRef.current = null;
      lastFrameTimeRef.current = null;
      cameraRef.current = getZoomedCamera(cameraRef.current, factor, anchor);
      scheduleRender();
    },
    [getZoomedCamera, scheduleRender],
  );

  const handleWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      markCameraInteraction();
      const bounds = viewportBoundsRef.current;
      const deltaY =
        event.deltaY *
        (event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? bounds.height
            : 1);
      const anchor = {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      };
      wheelTargetRef.current = getZoomedCamera(
        wheelTargetRef.current ?? cameraRef.current,
        Math.exp(-deltaY * 0.0015),
        anchor,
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
          const previousTap = lastTapRef.current;
          if (
            previousTap &&
            performance.now() - previousTap.time <= DOUBLE_TAP_INTERVAL &&
            Math.hypot(
              event.clientX - previousTap.x,
              event.clientY - previousTap.y,
            ) <= DOUBLE_TAP_DISTANCE
          ) {
            const bounds = viewportBoundsRef.current;
            const camera = clampCamera(cameraRef.current);
            const targetZoom =
              camera.zoom > INITIAL_ZOOM + 0.05 ? INITIAL_ZOOM : 2;
            zoomAt(targetZoom / camera.zoom, {
              x: event.clientX - bounds.left,
              y: event.clientY - bounds.top,
            });
            lastTapRef.current = null;
            pointersRef.current.clear();
            return;
          }
          lastTapRef.current = {
            x: event.clientX,
            y: event.clientY,
            time: performance.now(),
          };
        } else {
          lastTapRef.current = null;
        }
      }
      markCameraInteraction();
      wheelTargetRef.current = null;
      lastFrameTimeRef.current = null;
      if (event.pointerType !== "touch") pointersRef.current.clear();
      pointersRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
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
      pointers.set(event.pointerId, {
        ...previous,
        x: event.clientX,
        y: event.clientY,
      });
      const currentPointers = Array.from(pointers.values());
      const bounds = viewportBoundsRef.current;
      if (!bounds.width || !bounds.height) return;

      if (event.pointerType === "touch" && oldPointers.length >= 2) {
        const [oldFirst, oldSecond] = oldPointers;
        const [newFirst, newSecond] = currentPointers;
        const oldDistance = Math.hypot(
          oldFirst.x - oldSecond.x,
          oldFirst.y - oldSecond.y,
        );
        if (oldDistance <= 0) return;
        const newDistance = Math.hypot(
          newFirst.x - newSecond.x,
          newFirst.y - newSecond.y,
        );
        const oldCenter = {
          x: (oldFirst.x + oldSecond.x) / 2 - bounds.left,
          y: (oldFirst.y + oldSecond.y) / 2 - bounds.top,
        };
        const newCenter = {
          x: (newFirst.x + newSecond.x) / 2 - bounds.left,
          y: (newFirst.y + newSecond.y) / 2 - bounds.top,
        };
        wheelTargetRef.current = null;
        lastFrameTimeRef.current = null;
        const camera = clampCamera(cameraRef.current);
        const layer = cameraLayerRef.current;
        if (!layer) return;
        const baseSize = getBaseSize(layer);
        const zoom = clamp(
          camera.zoom * (newDistance / oldDistance),
          getMinimumZoom(),
          MAX_ZOOM,
        );
        const mapFraction = {
          x:
            (oldCenter.x -
              (bounds.width / 2 +
                camera.x -
                (baseSize.width * camera.zoom) / 2)) /
            (baseSize.width * camera.zoom),
          y:
            (oldCenter.y -
              (bounds.height / 2 +
                camera.y -
                (baseSize.height * camera.zoom) / 2)) /
            (baseSize.height * camera.zoom),
        };
        cameraRef.current = clampCamera({
          zoom,
          x:
            newCenter.x -
            bounds.width / 2 -
            (mapFraction.x - 0.5) * baseSize.width * zoom,
          y:
            newCenter.y -
            bounds.height / 2 -
            (mapFraction.y - 0.5) * baseSize.height * zoom,
        });
        scheduleRender();
        return;
      }

      if (event.pointerType === "touch" && currentPointers.length !== 1) return;
      cameraRef.current = clampCamera({
        ...cameraRef.current,
        x: cameraRef.current.x + event.clientX - previous.x,
        y: cameraRef.current.y + event.clientY - previous.y,
      });
      scheduleRender();
    },
    [
      getMinimumZoom,
      clampCamera,
      scheduleRender,
      markCameraInteraction,
    ],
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
      const bounds = viewportBoundsRef.current;
      if (!layer || !bounds.width || !bounds.height) return null;
      const baseSize = getBaseSize(layer);
      const camera = cameraRef.current;
      return {
        x:
          (clientX -
            bounds.left -
            bounds.width / 2 -
            camera.x) /
            camera.zoom +
          baseSize.width / 2,
        y:
          (clientY -
            bounds.top -
            bounds.height / 2 -
            camera.y) /
            camera.zoom +
          baseSize.height / 2,
      };
    },
    [],
  );

  useEffect(() => {
    const viewport = viewportRef.current;
    const layer = cameraLayerRef.current;
    if (!viewport || !layer) return;
    measureViewport();
    const observer = new ResizeObserver(() => {
      measureViewport();
      scheduleRender();
    });
    observer.observe(viewport);
    observer.observe(layer);
    const pinsObserver = new MutationObserver(() => scheduleRender());
    pinsObserver.observe(layer, {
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

    // ── Native touch listeners (passive: false) ───────────────────────────
    // React's synthetic pointer events fire after the browser's default touch
    // handling, so the browser has already decided whether to scroll or trigger
    // pull-to-refresh before our handlers run.  By registering non-passive
    // native listeners we can call e.preventDefault() synchronously, which
    // suppresses iOS elastic scroll, Android pull-to-refresh, and the native
    // browser pinch-to-navigate gesture during a two-finger interaction.
    //
    // We only block when two or more fingers are on screen; single-finger
    // scroll suppression is handled by the `touch-action: none` CSS already
    // applied to the viewport container in page.tsx.
    function handleNativeTouchStart(e: TouchEvent) {
      if (e.touches.length >= 2) e.preventDefault();
    }
    function handleNativeTouchMove(e: TouchEvent) {
      if (e.touches.length >= 2) e.preventDefault();
    }

    viewport.addEventListener("touchstart", handleNativeTouchStart, {
      passive: false,
    });
    viewport.addEventListener("touchmove", handleNativeTouchMove, {
      passive: false,
    });

    return () => {
      observer.disconnect();
      pinsObserver.disconnect();
      viewport.removeEventListener("touchstart", handleNativeTouchStart);
      viewport.removeEventListener("touchmove", handleNativeTouchMove);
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
