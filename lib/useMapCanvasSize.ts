"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

export const MAP_ASPECT_RATIO = 2400 / 1792;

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
      const canvasWidth = Math.max(width, height * MAP_ASPECT_RATIO);
      const canvasHeight = canvasWidth / MAP_ASPECT_RATIO;

      setCanvasStyle({ width: canvasWidth, height: canvasHeight });
    }

    updateCanvasSize();
    const observer = new ResizeObserver(updateCanvasSize);
    observer.observe(observedViewport);
    return () => observer.disconnect();
  }, []);

  return { viewportRef, canvasStyle };
}
