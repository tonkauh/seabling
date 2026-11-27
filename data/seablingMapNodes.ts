export const SEABLING_MAP_NODES = [
  { id: "cl-building", label: "CL Building", x: 50, y: 48 },
  { id: "food-stalls", label: "Food Stalls 1-10", x: 28, y: 32 },
  { id: "ls-regist", label: "L&S / Registration", x: 25, y: 55 },
  { id: "workshop", label: "Workshop Zone", x: 34, y: 65 },
  { id: "sponsor", label: "Sponsor Area", x: 48, y: 72 },
  { id: "stage-vip", label: "Main Stage & VIP", x: 68, y: 58 },
] as const;

export type SeablingMapNode = (typeof SEABLING_MAP_NODES)[number];
