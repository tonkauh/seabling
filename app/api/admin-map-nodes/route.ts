import {
  createAdminDataClient,
  getAdminSession,
  isSameOriginRequest,
} from "@/lib/serverAdminAuth";
import { isMapNode } from "@/lib/supabaseClient";
import type { MapNode } from "@/lib/supabaseClient";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET() {
  try {
    const session = await getAdminSession();
    if (!session.user || !session.accessToken) {
      return json({ error: "Admin sign-in required." }, 401);
    }

    const client = createAdminDataClient(session.accessToken);
    const { data, error } = await client.from("map_nodes").select("*");
    if (error) {
      console.error("Could not load admin map nodes.", error);
      return json({ error: "Could not load map nodes." }, 500);
    }

    const nodes: MapNode[] = [];
    for (const value of data) {
      const candidate: unknown = value;
      if (!isMapNode(candidate)) {
        return json({ error: "Map node data is invalid." }, 500);
      }
      nodes.push(candidate);
    }
    return json({ nodes });
  } catch (error) {
    console.error("Could not load admin map nodes.", error);
    return json({ error: "Could not load map nodes." }, 500);
  }
}

export async function PATCH(request: Request) {
  if (!isSameOriginRequest(request)) {
    return json({ error: "Invalid request origin." }, 403);
  }

  const session = await getAdminSession();
  if (!session.user || !session.accessToken) {
    return json({ error: "Admin sign-in required." }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid map position update." }, 400);
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !("nodes" in body) ||
    !Array.isArray(body.nodes) ||
    body.nodes.length === 0 ||
    body.nodes.length > 100
  ) {
    return json({ error: "Invalid map position update." }, 400);
  }

  const updates: Array<{
    id: string;
    x_percent: number;
    y_percent: number;
  }> = [];
  for (const value of body.nodes) {
    if (
      typeof value !== "object" ||
      value === null ||
      !("id" in value) ||
      typeof value.id !== "string" ||
      !("x_percent" in value) ||
      !("y_percent" in value) ||
      typeof value.x_percent !== "number" ||
      !Number.isFinite(value.x_percent) ||
      value.x_percent < 0 ||
      value.x_percent > 100 ||
      typeof value.y_percent !== "number" ||
      !Number.isFinite(value.y_percent) ||
      value.y_percent < 0 ||
      value.y_percent > 100
    ) {
      return json({ error: "Invalid map node coordinates." }, 400);
    }
    updates.push({
      id: value.id,
      x_percent: value.x_percent,
      y_percent: value.y_percent,
    });
  }

  if (new Set(updates.map((node) => node.id)).size !== updates.length) {
    return json({ error: "Duplicate map node identifiers." }, 400);
  }

  try {
    const client = createAdminDataClient(session.accessToken);
    const results = await Promise.all(
      updates.map(async (node) => {
        const { data, error } = await client
          .from("map_nodes")
          .update({
            x_percent: node.x_percent,
            y_percent: node.y_percent,
          })
          .eq("id", node.id)
          .select("id")
          .maybeSingle();
        return { data, error };
      }),
    );

    const failed = results.filter(({ data, error }) => error || !data);
    if (failed.length > 0) {
      console.error(
        "Some map node updates failed.",
        failed.map(({ error }) => error?.message ?? "Row not found or forbidden"),
      );
      return json({ error: "Could not save all map positions." }, 500);
    }

    return json({ success: true, updated: updates.length });
  } catch (error) {
    console.error("Could not save map node positions.", error);
    return json({ error: "Could not save map positions." }, 500);
  }
}
