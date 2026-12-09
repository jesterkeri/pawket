// POST: a fresh demo account for a hackathon judge (see src/lib/demo/account.ts). Answers { email, password } once;
// the password is never stored by Pawket in readable form, never logged and never cached.
import { createDemoAccount, DEMO_MESSAGES, serviceDemoStore, type DemoResult } from "@/lib/demo/account";
import { clientOf } from "@/lib/pay/handlers";

// Three calls of at most 8 s each (the slot, the user, its record): 24 s, inside this.
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" };
const hostOf = (url: string) => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
};
const ownHosts = (request: Request) =>
  new Set(
    [new URL(request.url).host, request.headers.get("host"), request.headers.get("x-forwarded-host")?.split(",")[0]]
      .map((h) => h?.trim().toLowerCase())
      .filter((h): h is string => !!h),
  );

export async function POST(request: Request) {
  // only the sign-in page itself: another site cannot make accounts through a visitor's browser. The page's origin is the
  // host the browser asked for (Host, or the host's x-forwarded-host behind a proxy), which can differ from the address
  // the server was started with; a page on another site cannot set either header on a browser request.
  const origin = request.headers.get("origin");
  if (origin !== null && !ownHosts(request).has(hostOf(origin))) {
    return Response.json({ message: "Demo accounts can only be made from Pawket’s sign-in page." }, { status: 403, headers: NO_STORE });
  }
  const store = serviceDemoStore();
  const r: DemoResult = store
    ? await createDemoAccount(store, clientOf(request))
    : { ok: false, status: 503, message: DEMO_MESSAGES.unavailable };
  if (r.ok) return Response.json({ email: r.email, password: r.password }, { headers: NO_STORE });
  const headers: Record<string, string> = { ...NO_STORE };
  if (r.retryAfter) headers["Retry-After"] = String(r.retryAfter);
  return Response.json({ message: r.message }, { status: r.status, headers });
}
