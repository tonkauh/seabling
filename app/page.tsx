"use client";

import { useEffect, useState } from "react";
import AseanMap from "@/components/AseanMap";
import MapNodeDrawer from "@/components/MapNodeDrawer";
import { SEABLING_MAP_NODES } from "@/data/seablingMapNodes";

export default function Home() {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const selectedNode =
    SEABLING_MAP_NODES.find((node) => node.id === selectedNodeId) ?? null;

  useEffect(() => {
    if (!selectedNode) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSelectedNodeId(null);
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedNode]);

  return (
    <main className="seabling-map relative h-dvh w-full overflow-hidden">
      <AseanMap
        selectedNodeId={selectedNodeId}
        onNodeSelect={setSelectedNodeId}
      />

      <header className="map-brand" aria-label="SEABLING 2027 Event Map">
        <span className="map-brand__mark" aria-hidden="true">
          S
        </span>
        <span className="map-brand__copy">
          <strong>SEABLING</strong>
          <span>EVENT MAP</span>
        </span>
        <span className="map-brand__divider" aria-hidden="true" />
        <span className="map-brand__edition">SIX EVENT AREAS</span>
      </header>

      <div className="map-caption">
        <span className="map-caption__dot" />
        <span>DRAG TO EXPLORE</span>
        <span className="map-caption__separator" aria-hidden="true">
          ·
        </span>
        <span>SCROLL TO ZOOM</span>
      </div>

      {selectedNode && (
        <MapNodeDrawer
          node={selectedNode}
          onClose={() => setSelectedNodeId(null)}
        />
      )}
    </main>
  );
}
