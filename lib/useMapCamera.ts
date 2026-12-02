"use client";

import { useCallback, useEffect, useRef } from "react";
import type {
  PointerEvent as ReactPointerEvent,
  RefObject,
  WheelEvent as ReactWheelEvent,
} from "react";

const INITIAL_ZOOM = 1;
const MAX_ZOOM = 4;
const MIN_PIN_SCALE = 1;
const MAX_PIN_SCALE = 1.2;

type Point = { x: number; y: number };
type Camera = Point & { zoom: number };
type Size = { width: number; height: number };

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
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: INITIAL_ZOOM });
  const pointersRef = useRef(new Map<number, Point>());
  const frameRef = useRef<number | null>(null);

  const getMinimumZoom = useCallback(() => {
    const viewport = viewportRef.current;
    const layer = cameraLayerRef.current;
    if (!viewport || !layer) {
      return INITIAL_ZOOM;
    }
    const baseSize = getBaseSize(layer);
    if (!baseSize.width || !baseSize.height) return INITIAL_ZOOM;

    const bounds = viewport.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return INITIAL_ZOOM;
    return Math.min(
      INITIAL_ZOOM,
      bounds.width / baseSize.width,
      bounds.height / baseSize.height,
    );
  }, [viewportRef]);

  const clampCamera = useCallback((camera: Camera): Camera => {
    const viewport = viewportRef.current;
    const layer = cameraLayerRef.current;
    if (!viewport || !layer) return camera;

    const viewportBounds = viewport.getBoundingClientRect();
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
  }, [viewportRef]);

  const renderCamera = useCallback(() => {
    frameRef.current = null;
    const viewport = viewportRef.current;
    const layer = cameraLayerRef.current;
    if (!viewport || !layer) return;
    const camera = clampCamera(cameraRef.current);
    cameraRef.current = camera;
    const baseSize = getBaseSize(layer);
    const viewportBounds = viewport.getBoundingClientRect();
    const centerX =
      viewportBounds.width / 2 - layer.offsetLeft - baseSize.width / 2;
    const centerY =
      viewportBounds.height / 2 - layer.offsetTop - baseSize.height / 2;
    layer.style.transform =
      `translate3d(${camera.x + centerX}px, ${camera.y + centerY}px, 0) scale(${camera.zoom})`;
    layer.querySelectorAll<HTMLElement>("[data-map-pin]").forEach((pin) => {
      const pinScale = clamp(
        1 / camera.zoom,
        MIN_PIN_SCALE,
        MAX_PIN_SCALE,
      );
      pin.style.transform =
        `translate3d(-50%, -50%, 0) scale(${pinScale})`;
    });
  }, [viewportRef, clampCamera]);

  const scheduleRender = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(renderCamera);
  }, [renderCamera]);

  const zoomAt = useCallback(
    (factor: number, anchor?: Point) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const bounds = viewport.getBoundingClientRect();
      const camera = clampCamera(cameraRef.current);
      const zoom = clamp(camera.zoom * factor, getMinimumZoom(), MAX_ZOOM);
      const point = anchor ?? { x: bounds.width / 2, y: bounds.height / 2 };
      const baseSize = cameraLayerRef.current
        ? getBaseSize(cameraLayerRef.current)
        : null;
      if (!baseSize || !baseSize.width || !baseSize.height) return;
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

      cameraRef.current = clampCamera({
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
      scheduleRender();
    },
    [viewportRef, getMinimumZoom, clampCamera, scheduleRender],
  );

  const handleWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      const bounds = event.currentTarget.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.0015), {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      });
    },
    [zoomAt],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("button, input, select")) return;
      if (event.pointerType !== "touch") pointersRef.current.clear();
      pointersRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const pointers = pointersRef.current;
      const previous = pointers.get(event.pointerId);
      if (!previous) return;

      const oldPointers = Array.from(pointers.values());
      pointers.set(event.pointerId, {
        ...previous,
        x: event.clientX,
        y: event.clientY,
      });
      const currentPointers = Array.from(pointers.values());
      const viewport = viewportRef.current;
      if (!viewport) return;
      const bounds = viewport.getBoundingClientRect();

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
        const camera = clampCamera(cameraRef.current);
        const layer = cameraLayerRef.current;
        if (!layer) return;
        const layerBounds = layer.getBoundingClientRect();
        const baseSize = getBaseSize(layer);
        const zoom = clamp(
          camera.zoom * (newDistance / oldDistance),
          getMinimumZoom(),
          MAX_ZOOM,
        );
        const mapFraction = {
          x: (oldCenter.x + bounds.left - layerBounds.left) / layerBounds.width,
          y: (oldCenter.y + bounds.top - layerBounds.top) / layerBounds.height,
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
    [viewportRef, getMinimumZoom, clampCamera, scheduleRender],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      pointersRef.current.delete(event.pointerId);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    },
    [],
  );

  const resetCamera = useCallback(() => {
    cameraRef.current = { x: 0, y: 0, zoom: INITIAL_ZOOM };
    scheduleRender();
  }, [scheduleRender]);

  const getMapPoint = useCallback(
    (clientX: number, clientY: number): Point | null => {
      const layer = cameraLayerRef.current;
      if (!layer) return null;

      const bounds = layer.getBoundingClientRect();
      return {
        x: clientX - bounds.left,
        y: clientY - bounds.top,
      };
    },
    [cameraLayerRef],
  );

  useEffect(() => {
    const viewport = viewportRef.current;
    const layer = cameraLayerRef.current;
    if (!viewport || !layer) return;
    const observer = new ResizeObserver(() => scheduleRender());
    observer.observe(viewport);
    scheduleRender();

    return () => {
      observer.disconnect();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [viewportRef, scheduleRender]);

  return {
    cameraLayerRef,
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
