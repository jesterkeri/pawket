// Adversary sign-in r21: a sign-up request made for one account sends nothing for another that signed in meanwhile.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

const jar = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [{ name: "sb-proj-auth-token", value: JSON.stringify(jar.session) }], set: () => {} }),
}));

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("the sign-up route serves only the account a request names", () => {
  it("named for Ada while Bea is signed in: refused, nothing reserved or sent", async () => {
    const bea = await addUser(db, newWallet());
    vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-sentinel");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-sentinel");
    vi.stubEnv("SOLANA_RPC_URL", "http://node.invalid");
    vi.stubEnv("TEST_DOLLAR_MINT_AUTHORITY_SECRET", JSON.stringify(Array.from(rig.authority.secretKey)));
    const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: bea, aud: "authenticated", role: "authenticated", exp: 4_000_000_000 })}.c2ln`;
    const userJson = { id: bea, aud: "authenticated", role: "authenticated", email: "bea@example.com", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
    jar.session = { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: 4_000_000_000, user: userJson };
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: unknown, init?: { body?: unknown }): Promise<Response> => {
      const url = String(input instanceof Request ? input.url : input);
      const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
      if (url.includes("/auth/v1/user")) return json(userJson);
      if (url.includes("/rest/v1/")) { asked.push(url); return json(null); }
      const req = JSON.parse(String(init?.body)) as { id: number; method: string };
      asked.push(req.method);
      return json({ jsonrpc: "2.0", id: req.id, result: req.method === "getGenesisHash" ? DEVNET_GENESIS_HASH : null });
    });
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const res = await POST(new Request("http://localhost/api/test-dollars/signup", { method: "POST", headers: { "x-pawket-account": "ada-account-id" } }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, message: MESSAGES.otherAccount });
    expect(asked.filter((a) => a !== "getGenesisHash"), "nothing reserved or sent").toEqual([]);
  });
});
