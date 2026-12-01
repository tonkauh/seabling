import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabaseClient";
import {
  clearAdminSessionCookies,
  getAdminSession,
  isSameOriginRequest,
  setAdminSessionCookies,
} from "@/lib/serverAdminAuth";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function createUnauthenticatedClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("Supabase URL and anon key are required.");
  }

  return createClient<Database>(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}

function createServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error("Supabase server credentials are not configured.");
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}

export async function GET() {
  try {
    const { user } = await getAdminSession();
    return user
      ? json({ authenticated: true, email: user.email ?? null })
      : json({ authenticated: false }, 401);
  } catch (error) {
    console.error("Could not check the admin session.", error);
    return json({ error: "Could not check the admin session." }, 500);
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return json({ error: "Invalid request origin." }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid login request." }, 400);
  }

  if (typeof body !== "object" || body === null) {
    return json({ error: "Invalid login request." }, 400);
  }

  const { identifier, password } = body as Record<string, unknown>;
  if (
    typeof identifier !== "string" ||
    identifier.trim().length === 0 ||
    identifier.trim().length > 254 ||
    typeof password !== "string" ||
    password.length === 0 ||
    password.length > 1024
  ) {
    return json({ error: "Invalid username/email or password." }, 400);
  }

  try {
    const serviceClient = createServiceClient();
    const { data: alias, error: aliasError } = await serviceClient
      .from("admin_users")
      .select("auth_email")
      .eq("email", identifier.trim())
      .maybeSingle();

    if (aliasError) {
      console.error("Could not resolve admin login identifier.", aliasError);
      return json({ error: "Admin sign-in is unavailable." }, 500);
    }
    if (!alias || typeof alias.auth_email !== "string") {
      return json(
        { error: "Username/Email หรือ Password ไม่ถูกต้อง" },
        401,
      );
    }

    const authClient = createUnauthenticatedClient();
    const { data, error } = await authClient.auth.signInWithPassword({
      email: alias.auth_email,
      password,
    });

    if (error || !data.session) {
      return json(
        { error: "Username/Email หรือ Password ไม่ถูกต้อง" },
        401,
      );
    }
    if (data.user.app_metadata.role !== "admin") {
      await authClient.auth.signOut({ scope: "local" });
      return json(
        { error: "Username/Email หรือ Password ไม่ถูกต้อง" },
        401,
      );
    }

    await setAdminSessionCookies(
      data.session.access_token,
      data.session.refresh_token,
      data.session.expires_in,
    );
    return json({ success: true, email: data.user.email ?? null });
  } catch (error) {
    console.error("Admin sign-in failed.", error);
    return json({ error: "Admin sign-in is unavailable." }, 500);
  }
}

export async function DELETE(request: Request) {
  if (!isSameOriginRequest(request)) {
    return json({ error: "Invalid request origin." }, 403);
  }

  try {
    const cookieStore = await cookies();
    const accessToken = cookieStore.get("seabling-admin-access")?.value;
    if (accessToken) {
      const client = createUnauthenticatedClient();
      await client.auth.setSession({
        access_token: accessToken,
        refresh_token:
          cookieStore.get("seabling-admin-refresh")?.value ?? "",
      });
      await client.auth.signOut({ scope: "local" });
    }

    await clearAdminSessionCookies();
    return json({ success: true });
  } catch (error) {
    console.error("Admin sign-out failed.", error);
    await clearAdminSessionCookies();
    return json({ error: "Could not sign out cleanly." }, 500);
  }
}
