"use client";

function ResetIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3.5 8a6.6 6.6 0 1 1 .3 4.2M3.5 3.8v4.6h4.6" />
    </svg>
  );
}

export default function MapControls({
  onReset,
  className = "",
}: {
  onReset: () => void;
  className?: string;
}) {
  return (
    <div
      className={`map-controls ${className}`.trim()}
      role="group"
      aria-label="Map controls"
    >
      <button
        type="button"
        onClick={onReset}
        aria-label="Reset map view"
        title="Reset map view"
        className="map-controls__reset transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-900"
      >
        <ResetIcon />
        <span>Reset</span>
      </button>
    </div>
  );
}
