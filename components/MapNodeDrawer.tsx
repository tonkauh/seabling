"use client";

import type { SeablingMapNode } from "@/data/seablingMapNodes";

type MapNodeDrawerProps = {
  node: SeablingMapNode;
  onClose: () => void;
};

export default function MapNodeDrawer({ node, onClose }: MapNodeDrawerProps) {
  return (
    <>
      <button
        type="button"
        className="drawer-backdrop"
        aria-label="Close zone details"
        onClick={onClose}
      />
      <aside
        className="zone-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="zone-drawer-title"
      >
        <button
          type="button"
          className="zone-drawer__close transition-colors hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-900"
          onClick={onClose}
          aria-label="Close zone details"
        >
          <span aria-hidden="true">×</span>
        </button>

        <div className="zone-drawer__heading">
          <span className="zone-drawer__flag" aria-hidden="true">
            ✦
          </span>
          <div>
            <p className="zone-drawer__eyebrow">SEABLING 2027 EVENT MAP</p>
            <h1 id="zone-drawer-title">{node.label}</h1>
            <p className="zone-drawer__native">Venue location</p>
          </div>
        </div>

        <section className="zone-drawer__section">
          <p className="zone-drawer__eyebrow">MAP LOCATION</p>
          <p className="zone-drawer__overview">
            View this area on the SEABLING event map.
          </p>
        </section>
      </aside>
    </>
  );
}
