import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import type { User } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabaseClient";

const ACCESS_COOKIE = "seabling-admin-access";
const REFRESH_COOKIE = "seabling-admin-refresh";
const REFRESH_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.",
    );
  }
  return { url, anonKey };
}

function createAuthClient(accessToken?: string) {
  const { url, anonKey } = getSupabaseConfig();
  return createClient<Database>(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    ...(accessToken
      ? { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
      : {}),
  });
}

export async function setAdminSessionCookies(
  accessToken: string,
  refreshToken: string,
  expiresIn: number,
) {
  const cookieStore = await cookies();
  const commonOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
  };

  cookieStore.set(ACCESS_COOKIE, accessToken, {
    ...commonOptions,
    maxAge: Math.max(1, Math.min(expiresIn, 60 * 60)),
  });
  cookieStore.set(REFRESH_COOKIE, refreshToken, {
    ...commonOptions,
    maxAge: REFRESH_COOKIE_MAX_AGE,
  });
}

export async function clearAdminSessionCookies() {
  const cookieStore = await cookies();
  cookieStore.delete(ACCESS_COOKIE);
  cookieStore.delete(REFRESH_COOKIE);
}

export async function getAdminSession(): Promise<
  | { user: User; accessToken: string }
  | { user: null; accessToken: null }
> {
  const cookieStore = await cookies();
  const accessToken = cookieStore.get(ACCESS_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;
  if (!accessToken || !refreshToken) {
    return { user: null, accessToken: null };
  }

  const client = createAuthClient(accessToken);
  const { data, error } = await client.auth.getUser(accessToken);
  if (!error && data.user?.app_metadata.role === "admin") {
    return { user: data.user, accessToken };
  }

  const refreshClient = createAuthClient();
  const {
    data: { session },
    error: refreshError,
  } = await refreshClient.auth.refreshSession({ refresh_token: refreshToken });

  if (
    refreshError ||
    !session ||
    session.user.app_metadata.role !== "admin"
  ) {
    await clearAdminSessionCookies();
    return { user: null, accessToken: null };
  }

  await setAdminSessionCookies(
    session.access_token,
    session.refresh_token,
    session.expires_in,
  );
  return { user: session.user, accessToken: session.access_token };
}

export function createAdminDataClient(accessToken: string) {
  return createAuthClient(accessToken);
}

export function isSameOriginRequest(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
