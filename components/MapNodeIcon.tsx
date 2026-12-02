import type { MapNodeIcon as MapNodeIconType } from "@/lib/supabaseClient";

export const MAP_NODE_ICON_OPTIONS: {
  value: MapNodeIconType;
  label: string;
}[] = [
  { value: "palm", label: "Tropical" },
  { value: "food", label: "Food" },
  { value: "venue", label: "Venue" },
  { value: "ticket", label: "Entry" },
  { value: "workshop", label: "Workshop" },
  { value: "show", label: "Show" },
  { value: "sponsor", label: "Sponsor" },
  { value: "info", label: "Info" },
];

type Props = {
  name?: MapNodeIconType | null;
  className?: string;
};

export default function MapNodeIcon({ name = "palm", className }: Props) {
  const icon = name ?? "palm";

  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {icon === "food" && (
        <>
          <path d="M7 3v7M4.5 3v4a2.5 2.5 0 0 0 5 0V3M7 9.5V21" />
          <path d="M16 3v18M16 3c3 2 4 5 4 8h-4" />
        </>
      )}
      {icon === "venue" && (
        <>
          <path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6" />
          <path d="M8.5 10h.01M12 10h.01M15.5 10h.01" />
        </>
      )}
      {icon === "ticket" && (
        <>
          <path d="M4 7a2 2 0 0 0 0 4v2a2 2 0 0 0 0 4h16a2 2 0 0 0 0-4v-2a2 2 0 0 0 0-4H4Z" />
          <path d="M13 7v2M13 12v2M13 17v.01" />
        </>
      )}
      {icon === "workshop" && (
        <>
          <path d="m14 6 4 4M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z" />
          <path d="m4 4 .8 2.2L7 7l-2.2.8L4 10l-.8-2.2L1 7l2.2-.8L4 4Z" />
          <path d="m19 14 .7 1.8 1.8.7-1.8.7L19 19l-.7-1.8-1.8-.7 1.8-.7L19 14Z" />
        </>
      )}
      {icon === "sponsor" && (
        <>
          <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />
        </>
      )}
      {icon === "info" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </>
      )}
      {icon === "show" && (
        <>
          <path d="M12 2a3 3 0 0 1 3 3v7a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3Z" />
          <path d="M19 10a7 7 0 0 1-14 0M12 19v3M8 22h8" />
        </>
      )}
      {icon === "palm" && (
        <>
          <path d="M12 21V10" />
          <path d="M12 10C8 8 6 5 6 3c3 0 5 1 6 4 0-3 2-5 5-6 0 3-1 6-4 8 3-1 5-.5 7 1-2 2-5 2-8 1Z" />
          <path d="M12 15c-2-2-4-2-6-1 1.5 2 3.5 3 6 3 2-1 3.5-1 5-.5" />
        </>
      )}
    </svg>
  );
}
