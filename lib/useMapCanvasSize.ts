"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

export const MAP_ASPECT_RATIO = 2400 / 1792;

// The canvas layer is rendered at this multiple of the viewport's short side.
// A larger value means the SVG has more native pixels to work with before any
// camera zoom is applied, so lines stay crisp even at high zoom levels.
// 2× means the SVG is rasterised at double the viewport resolution at zoom=1.
const CANVAS_SCALE = 2;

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
