// Next.js 16 calls this file "proxy" (it was "middleware"). It keeps the
// Supabase session fresh: it refreshes an expiring token and writes the new
// cookies to both the request and the response. Without Supabase settings it
// does nothing.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { fetchWithTimeout } from "@/lib/supabase/deadline";
import { supabaseEnvOrNull } from "@/lib/supabase/env";

export async function proxy(request: NextRequest) {
  const env = supabaseEnvOrNull();
  if (!env) return NextResponse.next({ request });

  let response = NextResponse.next({ request });
  const supabase = createServerClient(env.url, env.anonKey, {
    global: { fetch: fetchWithTimeout },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
      },
    },
  });
  try {
    // getUser() checks the token with Supabase and refreshes it when needed.
    await supabase.auth.getUser();
  } catch (e) {
    // An unreachable Supabase must not take the whole site down.
    console.error("session refresh failed:", e instanceof Error ? e.message : String(e));
  }
  return response;
}

export const config = {
  // Not the test-dollar or wallet-link routes: their 60-second budget starts when the handler does, so nothing may run
  // before it. The sign-up and link routes check (and refresh) the session themselves, within that budget; the pay
  // route needs none.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|api/test-dollars/|api/wallet/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
