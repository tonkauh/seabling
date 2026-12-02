"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

export const MAP_ASPECT_RATIO = 2400 / 1792;

// The canvas layer is rendered at this multiple of the viewport's short side.
// 1.0 is sufficient because we removed will-change from the camera layer,
// so the browser re-renders the SVG at whatever scale the transform produces.
// A higher value wastes GPU memory and causes more paint work on mobile.
const CANVAS_SCALE = 1;

export function useMapCanvasSize() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [canvasStyle, setCanvasStyle] = useState<CSSProperties>({
    width: 0,
    height: 0,
  });

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observedViewport = viewport;

    function updateCanvasSize() {
      const { width, height } = observedViewport.getBoundingClientRect();

      // Make the canvas large enough to cover the viewport at the starting
      // camera zoom (which will be CANVAS_SCALE× smaller than 1:1 so the map
      // fits the screen).  Maintaining the map aspect ratio ensures no distortion.
      const baseWidth = Math.max(width, height * MAP_ASPECT_RATIO) * CANVAS_SCALE;
      const baseHeight = baseWidth / MAP_ASPECT_RATIO;

      setCanvasStyle({ width: baseWidth, height: baseHeight });
    }

    updateCanvasSize();
    const observer = new ResizeObserver(updateCanvasSize);
    observer.observe(observedViewport);
    return () => observer.disconnect();
  }, []);

  return { viewportRef, canvasStyle };
}
