import { createClient } from "@supabase/supabase-js";

export type MapNodeIcon =
  | "palm"
  | "food"
  | "venue"
  | "ticket"
  | "workshop"
  | "sponsor"
  | "info"
  | "show";

export type AgendaItem = {
  time: string;
  title: string;
  performer?: string;
  status?: "upcoming" | "live" | "ended";
};

const MAP_NODE_ICONS: MapNodeIcon[] = [
  "palm",
  "food",
  "venue",
  "ticket",
  "workshop",
  "sponsor",
  "info",
  "show",
];

export type MapNode = {
  id: string;
  label: string;
  description?: string;
  image_url?: string | null;
  images?: string[] | null;
  agenda?: AgendaItem[] | null;
  category?: string | null;
  location?: string | null;
  icon?: MapNodeIcon | null;
  pin_number?: number | null;
  x_percent: number;
  y_percent: number;
};

export type Database = {
  public: {
    Tables: {
      map_nodes: {
        Row: MapNode;
        Insert: Omit<MapNode, "id"> & { id?: string };
        Update: Partial<Omit<MapNode, "id">>;
        Relationships: [];
      };
      admin_users: {
        Row: {
          id: string;
          username: string;
          password: string;
        };
        Insert: {
          id?: string;
          username: string;
          password: string;
        };
        Update: Partial<{
          username: string;
          password: string;
        }>;
        Relationships: [];
      };
      participants: {
        Row: {
          id: string;
          student_id: string;
          full_name: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          full_name: string;
          created_at?: string;
        };
        Update: Partial<{
          student_id: string;
          full_name: string;
        }>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

export function isMapNode(value: unknown): value is MapNode {
  if (typeof value !== "object" || value === null) return false;

  const node = value as Record<string, unknown>;
  return (
    typeof node.id === "string" &&
    typeof node.label === "string" &&
    (node.description === undefined || typeof node.description === "string") &&
    (node.image_url === undefined ||
      node.image_url === null ||
      typeof node.image_url === "string") &&
    (node.images === undefined ||
      node.images === null ||
      (Array.isArray(node.images) &&
        node.images.every((image) => typeof image === "string"))) &&
    (node.agenda === undefined ||
      node.agenda === null ||
      (Array.isArray(node.agenda) &&
        node.agenda.every(
          (item) =>
            typeof item === "object" &&
            item !== null &&
            typeof item.time === "string" &&
            typeof item.title === "string" &&
            (item.performer === undefined ||
              typeof item.performer === "string") &&
            (item.status === undefined ||
              item.status === "upcoming" ||
              item.status === "live" ||
              item.status === "ended"),
        ))) &&
    (node.category === undefined ||
      node.category === null ||
      typeof node.category === "string") &&
    (node.location === undefined ||
      node.location === null ||
      typeof node.location === "string") &&
    (node.icon === undefined ||
      node.icon === null ||
      (typeof node.icon === "string" &&
        MAP_NODE_ICONS.some((icon) => icon === node.icon))) &&
    (node.pin_number === undefined ||
      node.pin_number === null ||
      (typeof node.pin_number === "number" &&
        Number.isInteger(node.pin_number) &&
        node.pin_number >= 0 &&
        node.pin_number <= 999)) &&
    typeof node.x_percent === "number" &&
    Number.isFinite(node.x_percent) &&
    node.x_percent >= 0 &&
    node.x_percent <= 100 &&
    typeof node.y_percent === "number" &&
    Number.isFinite(node.y_percent) &&
    node.y_percent >= 0 &&
    node.y_percent <= 100
  );
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY before starting the app.",
  );
}

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    autoRefreshToken: false,
    detectSessionInUrl: false,
    persistSession: false,
  },
});
