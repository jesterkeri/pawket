// Adversary round 14 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";
import { Rig, addUser, clearDb, freshDb, newWallet, pgRpc } from "./testdollars-env";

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
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("the sign-up route ends within 60 seconds, session check included", () => {
  // Spec (brief): "Each route ends within 60 seconds." and "A route that throws, hangs past 60 s".
  // The route first runs session() (auth-js: refresh the expired access token, then GET /user), which sits
  // outside the 50 s budget that defaultDeps() starts afterwards. Supabase answers slowly (each try inside the
  // 10 s deadline, then the refresh succeeds on its third try), the node is slow (14 s per call).
  it("a slow auth service plus a slow node does not hold POST /api/test-dollars/signup past 60 seconds", async () => {
    const user = await addUser(db, newWallet());
    vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-sentinel");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-sentinel");
    vi.stubEnv("SOLANA_RPC_URL", "http://node.invalid");
    vi.stubEnv("TEST_DOLLAR_MINT_AUTHORITY_SECRET", JSON.stringify(Array.from(rig.authority.secretKey)));
    const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: user, aud: "authenticated", role: "authenticated", exp: 4_000_000_000 })}.c2ln`;
    const userJson = { id: user, aud: "authenticated", role: "authenticated", email: "x@example.com", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
    jar.session = { access_token: "old", refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: 100, user: userJson };
    const rpc = pgRpc(db);
    let refreshes = 0;
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    vi.stubGlobal("fetch", async (input: unknown, init?: { body?: unknown }): Promise<Response> => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/auth/v1/token")) {
        if (refreshes++ < 2) await new Promise((r) => setTimeout(r, 60_000)); // hangs until the 10 s deadline
        return json({ access_token: jwt, token_type: "bearer", expires_in: 3600, refresh_token: "r2", user: userJson });
      }
      if (url.includes("/auth/v1/user")) { await new Promise((r) => setTimeout(r, 9_000)); return json(userJson); }
      if (url.includes("/rest/v1/rpc/")) return json(await rpc(url.split("/rpc/")[1], JSON.parse(String(init?.body))));
      await new Promise((r) => setTimeout(r, 14_000));
      const req = JSON.parse(String(init?.body));
      const answer = (m: string): unknown => {
        if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
        if (m === "getLatestBlockhash") return { context: { slot: 100 }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: 250 } };
        if (m === "sendTransaction") return "1".repeat(64);
        throw new Error(`unexpected ${m}`);
      };
      const one = (r: { id: number; method: string }) => {
        try { return { jsonrpc: "2.0", id: r.id, result: answer(r.method) }; }
        catch { return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } }; }
      };
      return json(Array.isArray(req) ? req.map(one) : one(req));
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const t0 = Date.now();
    let done = false;
    let status = 0;
    const p = POST(new Request("http://localhost/api/test-dollars/signup", { method: "POST" })).then((r) => { status = r.status; }).finally(() => { done = true; });
    for (let i = 0; i < 600 && !done; i++) await vi.advanceTimersByTimeAsync(500);
    await p;
    const ms = Date.now() - t0;
    expect(status, "the route must have reached the grant (not a 401)").not.toBe(401);
    expect(ms, "the route ran this many milliseconds").toBeLessThanOrEqual(60_000);
  }, 120_000);
});
