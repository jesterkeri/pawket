// POST: a fresh demo account for a hackathon judge (see src/lib/demo/account.ts). Answers { email, password } once;
// the password is never stored by Pawket in readable form, never logged and never cached.
import { createDemoAccount, DEMO_MESSAGES, serviceDemoStore, type DemoResult } from "@/lib/demo/account";
import { clientOf } from "@/lib/pay/handlers";

// At most four calls of at most 7 s each one after another (the slot, the user, its record, removing an unrecorded
// user): 28 s, inside this. Removing abandoned users runs alongside the second, only once the limits allowed the request.
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" };

/** Only Pawket's own pages, shown by a browser: another site cannot make accounts through a visitor's browser, and a
 *  request with no sign of where it came from takes no slot. Sec-Fetch-Site is set by the browser, never by a page, and
 *  is "same-origin" only for a request from a page with exactly this scheme, host and port, whatever address the
 *  server was started with. A browser that does not send it must send an Origin equal, whole (scheme, host and port),
 *  to this request's own URL. Host and forwarded-host headers are never trusted. A script outside a browser can write
 *  any of these headers; the per-network and daily limits are what hold it. */
function fromOwnPage(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin";
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}

export async function POST(request: Request) {
  if (!fromOwnPage(request)) {
    return Response.json({ message: "Demo accounts can only be made from Pawket’s sign-in page, in a browser." }, { status: 403, headers: NO_STORE });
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
