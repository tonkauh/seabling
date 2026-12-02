"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

const MAP_URL = "/models/Untitled-4.svg";

export default function MapArtwork({
  svgRef,
  onError,
  className = "",
}: {
  svgRef: RefObject<SVGSVGElement | null>;
  onError: (message: string) => void;
  className?: string;
}) {
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadArtwork() {
      try {
        const response = await fetch(MAP_URL, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Map request failed with status ${response.status}`);
        }

        const markup = await response.text();
        const parsed = new DOMParser().parseFromString(
          markup,
          "image/svg+xml",
        );
        const source = parsed.documentElement;
        if (
          source.localName !== "svg" ||
          source.namespaceURI !== "http://www.w3.org/2000/svg" ||
          parsed.querySelector("parsererror")
        ) {
          throw new Error("Map response did not contain a valid SVG.");
        }

        const target = svgRef.current;
        if (!target || controller.signal.aborted) return;
        target.replaceChildren(
          ...Array.from(source.childNodes, (node) =>
            document.importNode(node, true),
          ),
        );
      } catch (loadError: unknown) {
        if (controller.signal.aborted) return;
        onErrorRef.current(
          loadError instanceof Error
            ? `Could not load map artwork: ${loadError.message}`
            : "Could not load map artwork.",
        );
      }
    }

    void loadArtwork();
    return () => controller.abort();
  }, [svgRef]);

  return (
    <svg
      ref={svgRef}
      className={className}
      viewBox="0 0 2400 1792"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label="SEABLING festival venue map"
      focusable="false"
    />
  );
}
