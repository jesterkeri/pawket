// Adversary round 5 against the demo accounts. Each test quotes the rule it holds the code to
// (apps/web/src/lib/demo/AGENTS.md). The route runs over the real supabase client with a fake admin API: no network.
import { afterEach, describe, expect, it, vi } from "vitest";

const signInWithPasswordSpy = vi.fn(async (_c: { email: string; password: string }) => ({ error: null }));
vi.mock("../src/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: { signInWithPassword: signInWithPasswordSpy } }) }));

import { POST } from "../src/app/api/demo-account/route";
import { signInWithPassword } from "../src/lib/auth/session";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); signInWithPasswordSpy.mockClear(); });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const REQ = () => new Request("https://pawket.test/api/demo-account", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-real-ip": "203.0.113.5" } });
const USER_ID = "7d4c1a52-6a2a-4c9e-9a51-6f0f6b9f2d11";

/** The route over the real supabase client. demo_set_user answers `setAnswer` the way PostgREST renders the function's
 *  result: the function (supabase/migrations/20261209130000_demo_accounts.sql) is `update ... returning true`, so it
 *  answers true when it recorded the user and SQL NULL (JSON null) when no row was updated; the existing test
 *  "a slot records one user, once" in demo-account.test.ts shows the NULL in PGlite. */
function routeWithSetAnswer(setAnswer: unknown) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-sentinel");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-sentinel");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const deleted: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("demo_take_slot")) return json([{ outcome: "ok", slot: 5, retry_after: 0 }]);
    if (url.includes("demo_set_user")) return json(setAnswer);
    if (url.includes("/auth/v1/admin/users") && init?.method === "DELETE") { deleted.push(url); return json({}); }
    if (url.includes("/auth/v1/admin/users")) return json({ id: USER_ID, email: "x" });
    return json(true);
  });
  return POST(REQ()).then((r) => ({ r, deleted }));
}

describe("a demo account is recorded before its credentials are shown", () => {
  // AGENTS.md: "A user whose slot cannot record it is removed again, and its credentials are never shown."
  it("control: the slot answers that it recorded the user, so the credentials are shown", async () => {
    const { r } = await routeWithSetAnswer(true);
    expect(r.status).toBe(200);
  });

  it("a slot that answers that it recorded nothing (NULL) gives no credentials and the user is removed", async () => {
    const { r, deleted } = await routeWithSetAnswer(null);
    const body = await r.json();
    expect(body).not.toHaveProperty("password");
    expect(r.status).toBe(503);
    expect(deleted.length).toBe(1);
  });
});

describe("a returning judge can get back into the account they saved", () => {
  // AGENTS.md: "a form where a returning judge types the demo email and password they saved". A demo password never
  // holds whitespace (newCredentials: base64url plus "-7Kq"), and the email is trimmed before sign-in; a space a phone
  // keyboard or a notes app adds after the pasted password must not lock the judge out of their own account.
  it("control: the exact saved credentials are sent as they are", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-sentinel");
    await signInWithPassword("judge-abcdef012345@demo.pawket.app", "Zm9vYmFyYmF6cXV4Zm9vYmFy-7Kq");
    expect(signInWithPasswordSpy).toHaveBeenCalledWith({ email: "judge-abcdef012345@demo.pawket.app", password: "Zm9vYmFyYmF6cXV4Zm9vYmFy-7Kq" });
  });

  it("a space after the pasted password does not make it a wrong password (the email's is already trimmed)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-sentinel");
    await signInWithPassword("judge-abcdef012345@demo.pawket.app ", "Zm9vYmFyYmF6cXV4Zm9vYmFy-7Kq ");
    expect(signInWithPasswordSpy).toHaveBeenCalledWith({ email: "judge-abcdef012345@demo.pawket.app", password: "Zm9vYmFyYmF6cXV4Zm9vYmFy-7Kq" });
  });
});
