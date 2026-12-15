// Next.js 16 calls this file "proxy" (it was "middleware"). It keeps the
// Supabase session fresh: it refreshes an expiring token and writes the new
// cookies to both the request and the response. A signed-in page asked for by
// someone Supabase says is signed out is sent to /signin. Without Supabase
// settings it does nothing.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { fetchWithTimeout } from "@/lib/supabase/deadline";
import { supabaseEnvOrNull } from "@/lib/supabase/env";

/** Pages anyone may open, signed in or not. Every other page is for a signed-in person. */
export function isPublicPath(path: string): boolean {
  return path === "/" || path === "/signin" || path === "/signup" || path === "/privacy" || /^\/(auth|pay|api)(\/|$)/.test(path) || path === "/actions.json";
}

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
  let signedOut = false;
  try {
    // getUser() checks the token with Supabase and refreshes it when needed.
    const { data, error } = await supabase.auth.getUser();
    // An auth service that could not be reached, timed out or is rate-limiting is not a signed-out person.
    const unsure = !!error && (error.name === "AuthRetryableFetchError" || !error.status || error.status === 408 || error.status === 429 || error.status >= 500);
    signedOut = !data.user && !unsure;
  } catch (e) {
    // An unreachable Supabase must not take the whole site down.
    console.error("session refresh failed:", e instanceof Error ? e.message : String(e));
  }
  if (signedOut && !isPublicPath(request.nextUrl.pathname)) {
    const away = NextResponse.redirect(new URL("/signin", request.url));
    // keep what the refresh wrote (a cleared cookie for a session Supabase refused)
    for (const c of response.cookies.getAll()) away.cookies.set(c);
    return away;
  }
  return response;
}

// The public pay routes (Solana Pay, Actions) never use a session, so they are left out: a made-up cookie there
// must not cause a Supabase call before the route counts the request.
export const config = {
  // Not the test-dollar or wallet-link routes either: their 60-second budget starts when the handler does, so nothing
  // may run before it. The sign-up and link routes check (and refresh) the session themselves, within that budget; the
  // pay route needs none.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|api/pay/|api/actions/|api/demo-account$|api/relay$|api/test-dollars/|api/wallet/|actions\\.json$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
