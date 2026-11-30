"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
} from "react";
import {
  SEABLING_MAP_NODES,
  type SeablingMapNode,
} from "@/data/seablingMapNodes";
import MapControls from "@/components/MapControls";

const MAP_URL = "/models/Untitled-4.svg";
const MIN_ZOOM = 1;
const MAX_ZOOM = 5;

type ViewBox = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };
type Camera = { zoom: number; centerX: number; centerY: number };

const MAP_VIEWBOX: ViewBox = { x: 0, y: 0, width: 2400, height: 1792 };

function clampCamera(camera: Camera, base: ViewBox, map: ViewBox): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom));
  const width = base.width / zoom;
  const height = base.height / zoom;

  return {
    zoom,
    centerX: Math.min(
      map.x + map.width - width / 2,
      Math.max(map.x + width / 2, camera.centerX),
    ),
    centerY: Math.min(
      map.y + map.height - height / 2,
      Math.max(map.y + height / 2, camera.centerY),
    ),
  };
}

function getCameraViewBox(camera: Camera, base: ViewBox, map: ViewBox): ViewBox {
  const boundedCamera = clampCamera(camera, base, map);
  const width = base.width / boundedCamera.zoom;
  const height = base.height / boundedCamera.zoom;

  return {
    x: boundedCamera.centerX - width / 2,
    y: boundedCamera.centerY - height / 2,
    width,
    height,
  };
}

function getPinPosition(node: SeablingMapNode, map: ViewBox) {
  return {
    x: map.x + (node.x / 100) * map.width,
    y: map.y + (node.y / 100) * map.height,
  };
}

function MapNodePin({
  buttonRef,
  node,
  number,
  selected,
  onSelect,
  position,
  viewBox,
  viewportSize,
  zoom,
}: {
  buttonRef: (element: HTMLButtonElement | null) => void;
  node: SeablingMapNode;
  number: string;
  selected: boolean;
  onSelect: () => void;
  position: Point;
  viewBox: ViewBox;
  viewportSize: Point;
  zoom: number;
}) {
  const x = ((position.x - viewBox.x) / viewBox.width) * viewportSize.x;
  const y = ((position.y - viewBox.y) / viewBox.height) * viewportSize.y;

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`map-pin map-pin--top${selected ? " map-pin--selected" : ""}`}
      style={{
        left: `${x}px`,
        top: `${y}px`,
        transform: `translate3d(-50%, -50%, 0) scale(${zoom})`,
        transformOrigin: "center",
      }}
      onClick={onSelect}
      aria-label={`Explore ${node.label}`}
      aria-pressed={selected}
    >
      <span className="map-pin__marker" aria-hidden="true">
        <span className="map-pin__pulse" />
        <span className="map-pin__badge">
          <span className="map-pin__badge-number">{number}</span>
        </span>
        <span className="map-pin__shadow" />
      </span>
      <span className="map-pin__label">
        <span className="map-pin__flag" aria-hidden="true">
          ✦
        </span>
        <span className="map-pin__label-copy">
          <strong>{node.label}</strong>
          <span>Explore area</span>
        </span>
      </span>
    </button>
  );
}

export default function AseanMap({
  selectedNodeId,
  onNodeSelect,
}: {
  selectedNodeId: string | null;
  onNodeSelect: (nodeId: string) => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const cameraLayerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pinElementsRef = useRef(new Map<string, HTMLButtonElement>());
  const pointerPositions = useRef(new Map<number, Point>());
  const interactivePointers = useRef(new Set<number>());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [viewportSize, setViewportSize] = useState<Point>({ x: 0, y: 0 });
  const cameraRef = useRef<Camera>({
    zoom: MIN_ZOOM,
    centerX: 1200,
    centerY: 896,
  });
  const committedCameraRef = useRef(cameraRef.current);
  const cameraFrameRef = useRef<number | null>(null);
  const cameraRenderPreviewRef = useRef(false);
  const zoomCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const observer = new ResizeObserver(([entry]) => {
      setViewportSize({
        x: entry.contentRect.width,
        y: entry.contentRect.height,
      });
    });

    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!svgRef.current) return;

    const controller = new AbortController();

    async function loadMap() {
      try {
        const response = await fetch(MAP_URL, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Map request failed with status ${response.status}`);
        }

        const markup = await response.text();
        const parsedMap = new DOMParser().parseFromString(
          markup,
          "image/svg+xml",
        );
        const root = parsedMap.documentElement;
        if (
          root.localName !== "svg" ||
          root.namespaceURI !== "http://www.w3.org/2000/svg"
        ) {
          throw new Error("Map response did not contain a valid SVG.");
        }

        const targetSvg = svgRef.current;
        if (!targetSvg || controller.signal.aborted) return;

        targetSvg.replaceChildren(
          ...Array.from(root.childNodes, (node) =>
            document.importNode(node, true),
          ),
        );
        setMapLoaded(true);
        setLoadError(null);
      } catch (error) {
        if (controller.signal.aborted) return;

        console.error("Could not load the venue map.", error);
        setLoadError(
          "Could not load the venue map. Check your connection and refresh the page.",
        );
      }
    }

    void loadMap();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (mapLoaded || loadError) return;

    const timeout = setTimeout(() => {
      setLoadError(
        "The venue map is taking too long to load. Check your connection and refresh the page.",
      );
    }, 15_000);

    return () => clearTimeout(timeout);
  }, [loadError, mapLoaded]);

  const baseViewBox = useMemo((): ViewBox => {
    const viewBox = MAP_VIEWBOX;
    if (viewportSize.x <= 0 || viewportSize.y <= 0) return viewBox;

    const viewportAspect = viewportSize.x / viewportSize.y;
    const mapAspect = viewBox.width / viewBox.height;
    if (viewportAspect >= mapAspect) {
      const height = viewBox.width / viewportAspect;
      return {
        x: viewBox.x,
        y: viewBox.y + (viewBox.height - height) / 2,
        width: viewBox.width,
        height,
      };
    }

    const width = viewBox.height * viewportAspect;
    return {
      x: viewBox.x + (viewBox.width - width) / 2,
      y: viewBox.y,
      width,
      height: viewBox.height,
    };
  }, [viewportSize.x, viewportSize.y]);

  const map = MAP_VIEWBOX;
  const mapViewBox = getCameraViewBox(
    cameraRef.current,
    baseViewBox,
    map,
  );

  const renderCamera = useCallback(
    (nextCamera: Camera) => {
      const currentMap = MAP_VIEWBOX;
      const viewBox = getCameraViewBox(nextCamera, baseViewBox, currentMap);

      // Mutate SVG and pins directly so camera frames never reconcile the React tree.
      committedCameraRef.current = nextCamera;
      if (cameraLayerRef.current) cameraLayerRef.current.style.transform = "";
      svgRef.current?.setAttribute(
        "viewBox",
        `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`,
      );

      if (viewportSize.x <= 0 || viewportSize.y <= 0) return;
      SEABLING_MAP_NODES.forEach((node) => {
        const element = pinElementsRef.current.get(node.id);
        if (!element) return;

        const position = getPinPosition(node, currentMap);
        const x = ((position.x - viewBox.x) / viewBox.width) * viewportSize.x;
        const y = ((position.y - viewBox.y) / viewBox.height) * viewportSize.y;
        element.style.left = `${x}px`;
        element.style.top = `${y}px`;
        element.style.transform = `translate3d(-50%, -50%, 0) scale(${nextCamera.zoom})`;
      });
    },
    [baseViewBox, viewportSize.x, viewportSize.y],
  );

  const renderZoomPreview = useCallback(
    (nextCamera: Camera) => {
      if (!cameraLayerRef.current || viewportSize.x <= 0 || viewportSize.y <= 0) {
        return;
      }

      const currentMap = MAP_VIEWBOX;
      const committedViewBox = getCameraViewBox(
        committedCameraRef.current,
        baseViewBox,
        currentMap,
      );
      const previewViewBox = getCameraViewBox(
        nextCamera,
        baseViewBox,
        currentMap,
      );
      const scale = committedViewBox.width / previewViewBox.width;
      const translateX =
        ((committedViewBox.x - previewViewBox.x) / previewViewBox.width) *
        viewportSize.x;
      const translateY =
        ((committedViewBox.y - previewViewBox.y) / previewViewBox.height) *
        viewportSize.y;

      cameraLayerRef.current.style.transformOrigin = "0 0";
      cameraLayerRef.current.style.transform =
        `translate3d(${translateX}px, ${translateY}px, 0) scale(${scale})`;
    },
    [baseViewBox, viewportSize.x, viewportSize.y],
  );

  const scheduleCameraRender = useCallback((preview = false) => {
    cameraRenderPreviewRef.current = preview;
    if (cameraFrameRef.current !== null) return;

    // Keep active zoom on the compositor; rebuild the SVG viewBox after zoom settles.
    cameraFrameRef.current = requestAnimationFrame(() => {
      cameraFrameRef.current = null;
      if (cameraRenderPreviewRef.current) renderZoomPreview(cameraRef.current);
      else renderCamera(cameraRef.current);
    });
  }, [renderCamera, renderZoomPreview]);

  const updateCamera = useCallback(
    (update: (current: Camera) => Camera, preview = false) => {
      cameraRef.current = update(cameraRef.current);
      if (preview) {
        if (zoomCommitTimerRef.current !== null) {
          clearTimeout(zoomCommitTimerRef.current);
        }
        scheduleCameraRender(true);
        zoomCommitTimerRef.current = setTimeout(() => {
          zoomCommitTimerRef.current = null;
          scheduleCameraRender();
        }, 120);
      } else {
        if (zoomCommitTimerRef.current !== null) {
          clearTimeout(zoomCommitTimerRef.current);
          zoomCommitTimerRef.current = null;
        }
        scheduleCameraRender();
      }
    },
    [scheduleCameraRender],
  );

  useEffect(() => {
    cameraRef.current = clampCamera(
      cameraRef.current,
      baseViewBox,
      map,
    );
    renderCamera(cameraRef.current);
  }, [baseViewBox, map, renderCamera]);

  useEffect(
    () => () => {
      if (cameraFrameRef.current !== null) {
        cancelAnimationFrame(cameraFrameRef.current);
      }
      if (zoomCommitTimerRef.current !== null) {
        clearTimeout(zoomCommitTimerRef.current);
      }
    },
    [],
  );

  const zoomAt = useCallback(
    (factor: number, anchor?: Point, preview = false) => {
      updateCamera((current) => {
        const bounded = clampCamera(
          current,
          baseViewBox,
          MAP_VIEWBOX,
        );
        const zoom = Math.min(
          MAX_ZOOM,
          Math.max(MIN_ZOOM, bounded.zoom * factor),
        );
        if (!anchor || viewportSize.x <= 0 || viewportSize.y <= 0) {
          return clampCamera(
            { ...bounded, zoom },
            baseViewBox,
            MAP_VIEWBOX,
          );
        }

        const currentViewBox = getCameraViewBox(
          bounded,
          baseViewBox,
          MAP_VIEWBOX,
        );
        const mapX =
          currentViewBox.x +
          (anchor.x / viewportSize.x) * currentViewBox.width;
        const mapY =
          currentViewBox.y +
          (anchor.y / viewportSize.y) * currentViewBox.height;
        const ratio = zoom / bounded.zoom;

        return clampCamera(
          {
            zoom,
            centerX: mapX + (bounded.centerX - mapX) * ratio,
            centerY: mapY + (bounded.centerY - mapY) * ratio,
          },
          baseViewBox,
          MAP_VIEWBOX,
        );
      }, preview);
    },
    [baseViewBox, updateCamera, viewportSize.x, viewportSize.y],
  );

  const handleWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.0015), {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      }, true);
    },
    [zoomAt],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const startedOnButton = Boolean(
        (event.target as HTMLElement).closest("button"),
      );
      if (startedOnButton) interactivePointers.current.add(event.pointerId);
      else event.currentTarget.setPointerCapture(event.pointerId);

      // Include pointers on pins in pinch gestures without making pin taps pan the map.
      pointerPositions.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
    },
    [],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const previous = pointerPositions.current.get(event.pointerId);
      if (!previous || viewportSize.x <= 0 || viewportSize.y <= 0) return;

      const previousPointers = Array.from(pointerPositions.current.values());
      const current = { x: event.clientX, y: event.clientY };
      pointerPositions.current.set(event.pointerId, current);
      const pointers = Array.from(pointerPositions.current.values());
      const bounds = event.currentTarget.getBoundingClientRect();
      const mapBounds = MAP_VIEWBOX;

      if (pointers.length >= 2) {
        const [first, second] = pointers;
        const [oldFirst, oldSecond] = previousPointers;
        const oldMid = {
          x: (oldFirst.x + oldSecond.x) / 2 - bounds.left,
          y: (oldFirst.y + oldSecond.y) / 2 - bounds.top,
        };
        const newMid = {
          x: (first.x + second.x) / 2 - bounds.left,
          y: (first.y + second.y) / 2 - bounds.top,
        };
        const oldDistance = Math.hypot(
          oldFirst.x - oldSecond.x,
          oldFirst.y - oldSecond.y,
        );
        const newDistance = Math.hypot(
          first.x - second.x,
          first.y - second.y,
        );
        if (oldDistance <= 0) return;

        updateCamera((currentCamera) => {
          const bounded = clampCamera(currentCamera, baseViewBox, mapBounds);
          const zoom = Math.min(
            MAX_ZOOM,
            Math.max(MIN_ZOOM, bounded.zoom * (newDistance / oldDistance)),
          );
          const currentViewBox = getCameraViewBox(
            bounded,
            baseViewBox,
            mapBounds,
          );
          const anchorX =
            currentViewBox.x +
            (oldMid.x / viewportSize.x) * currentViewBox.width;
          const anchorY =
            currentViewBox.y +
            (oldMid.y / viewportSize.y) * currentViewBox.height;
          const ratio = zoom / bounded.zoom;

          return clampCamera(
            {
              zoom,
              centerX:
                anchorX +
                (bounded.centerX - anchorX) * ratio -
                ((newMid.x - oldMid.x) * baseViewBox.width) /
                  (viewportSize.x * zoom),
              centerY:
                anchorY +
                (bounded.centerY - anchorY) * ratio -
                ((newMid.y - oldMid.y) * baseViewBox.height) /
                  (viewportSize.y * zoom),
            },
            baseViewBox,
            mapBounds,
          );
        }, true);
        return;
      }

      if (interactivePointers.current.has(event.pointerId)) return;

      const deltaX = current.x - previous.x;
      const deltaY = current.y - previous.y;
      updateCamera((currentCamera) => {
        const bounded = clampCamera(currentCamera, baseViewBox, mapBounds);
        return clampCamera(
          {
            ...bounded,
            centerX:
              bounded.centerX -
              (deltaX * baseViewBox.width) / (viewportSize.x * bounded.zoom),
            centerY:
              bounded.centerY -
              (deltaY * baseViewBox.height) / (viewportSize.y * bounded.zoom),
          },
          baseViewBox,
          mapBounds,
        );
      });
    },
    [
      baseViewBox,
      updateCamera,
      viewportSize.x,
      viewportSize.y,
    ],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      pointerPositions.current.delete(event.pointerId);
      interactivePointers.current.delete(event.pointerId);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    },
    [],
  );

  const resetCamera = useCallback(() => {
    const map = MAP_VIEWBOX;
    cameraRef.current = {
      zoom: MIN_ZOOM,
      centerX: map.x + map.width / 2,
      centerY: map.y + map.height / 2,
    };
    if (zoomCommitTimerRef.current !== null) {
      clearTimeout(zoomCommitTimerRef.current);
      zoomCommitTimerRef.current = null;
    }
    scheduleCameraRender();
  }, [scheduleCameraRender]);

  return (
    <section className="map-stage" aria-label="Interactive SEABLING event map">
      <div
        ref={viewportRef}
        className="map-vector-viewport"
        role="region"
        aria-label="Pan and zoom the SEABLING event map"
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div ref={cameraLayerRef} className="map-camera-layer">
          <svg
            ref={svgRef}
            className="map-vector-art"
            xmlns="http://www.w3.org/2000/svg"
            viewBox={`${mapViewBox.x} ${mapViewBox.y} ${mapViewBox.width} ${mapViewBox.height}`}
            preserveAspectRatio="none"
            role="img"
            aria-label="Illustrated 2.5D site plan of the SEABLING festival grounds"
          />
          {viewportSize.x > 0 &&
            viewportSize.y > 0 &&
            SEABLING_MAP_NODES.map((node, index) => (
              <MapNodePin
                key={node.id}
                buttonRef={(element) => {
                  if (element) pinElementsRef.current.set(node.id, element);
                  else pinElementsRef.current.delete(node.id);
                }}
                node={node}
                number={String(index + 1).padStart(2, "0")}
                selected={selectedNodeId === node.id}
                onSelect={() => onNodeSelect(node.id)}
                position={getPinPosition(node, map)}
                viewBox={mapViewBox}
                viewportSize={viewportSize}
                zoom={cameraRef.current.zoom}
              />
            ))}
        </div>
        {(!mapLoaded || loadError) && (
          <div
            className="map-vector-status"
            role={loadError ? "alert" : "status"}
          >
            {loadError ?? "Loading venue map…"}
          </div>
        )}
      </div>
      <MapControls onZoom={zoomAt} onReset={resetCamera} />
    </section>
  );
}
