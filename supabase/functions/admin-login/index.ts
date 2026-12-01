import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("Admin login function is missing Supabase environment.");
    return jsonResponse({ error: "Admin sign-in is unavailable." }, 500);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid request." }, 400);
  }

  if (typeof body !== "object" || body === null) {
    return jsonResponse({ error: "Invalid request." }, 400);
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
    return jsonResponse({ error: "Invalid username or password." }, 400);
  }

  try {
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    });
    const { data: alias, error: aliasError } = await adminClient
      .from("admin_users")
      .select("auth_email")
      .eq("email", identifier.trim())
      .maybeSingle();

    if (aliasError) {
      console.error("Could not resolve admin login identifier.", aliasError);
      return jsonResponse({ error: "Admin sign-in is unavailable." }, 500);
    }
    if (!alias || typeof alias.auth_email !== "string") {
      return jsonResponse({ error: "Invalid username or password." }, 401);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    });
    const { data: authData, error: authError } =
      await authClient.auth.signInWithPassword({
        email: alias.auth_email,
        password,
      });

    if (authError || !authData.session) {
      return jsonResponse({ error: "Invalid username or password." }, 401);
    }
    if (authData.user.app_metadata.role !== "admin") {
      await authClient.auth.signOut();
      return jsonResponse({ error: "Invalid username or password." }, 401);
    }

    return jsonResponse({ session: authData.session }, 200);
  } catch (error) {
    console.error("Admin sign-in failed.", error);
    return jsonResponse({ error: "Admin sign-in is unavailable." }, 500);
  }
});
