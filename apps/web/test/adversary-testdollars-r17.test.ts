// Adversary round 17 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

const jar = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [{ name: "sb-proj-auth-token", value: JSON.stringify(jar.session) }],
    set: () => {},
  }),
}));

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

async function signupWith(authAnswer: () => Response) {
  const user = await addUser(db, newWallet());
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-sentinel");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-sentinel");
  vi.stubEnv("SOLANA_RPC_URL", "http://node.invalid");
  vi.stubEnv("TEST_DOLLAR_MINT_AUTHORITY_SECRET", JSON.stringify(Array.from(rig.authority.secretKey)));
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: user, aud: "authenticated", role: "authenticated", exp: 4_000_000_000 })}.c2ln`;
  const userJson = { id: user, aud: "authenticated", role: "authenticated", email: "x@example.com", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  jar.session = { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: 4_000_000_000, user: userJson };
  vi.stubGlobal("fetch", async (): Promise<Response> => authAnswer());
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { POST } = await import("../src/app/api/test-dollars/signup/route");
  const res = await POST(new Request("http://localhost/api/test-dollars/signup", { method: "POST" }));
  return { status: res.status, message: ((await res.json()) as { message: string }).message };
}

describe("the sign-up route tells the truth when the auth service is rate limiting", () => {
  // Spec (brief): "Each route never throws and answers in plain words that tell the truth about what happened
  // (never ... 'signed out' when the person is signed in)" and "whatever the node, database or auth service does
  // (lag, ... slowness)". A 429 from the auth service (over_request_rate_limit) says nothing about the person's
  // session, yet session() treats every 4xx as signed out.
  it("an auth service that answers 429 is not answered as 'signed out'", async () => {
    const r = await signupWith(() =>
      new Response(JSON.stringify({ code: 429, error_code: "over_request_rate_limit", msg: "Request rate limit reached" }), { status: 429, headers: { "content-type": "application/json" } }),
    );
    expect(`${r.status} ${r.message}`).not.toMatch(/signed out/);
  }, 60_000);
});
