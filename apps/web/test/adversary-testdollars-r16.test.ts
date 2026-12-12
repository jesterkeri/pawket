// Adversary round 16 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcChain } from "../src/lib/testdollars/chain";

import { Rig, addUser, clearDb, freshDb, newWallet, grantSignupFor } from "./testdollars-env";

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

describe("the sign-up route tells the truth when the auth service is down", () => {
  // Spec (brief): "Each route never throws and answers in plain words that tell the truth about what happened."
  // and "whatever the node, database or auth service does". A person with a valid session whose auth service
  // cannot be reached is not signed out; telling them "You're signed out. Sign in again" is false (and sends
  // them to sign in again, which needs the same service).
  it("an unreachable auth service is not answered as 'signed out'", async () => {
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
    vi.stubGlobal("fetch", async (): Promise<Response> => { throw new TypeError("fetch failed"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const res = await POST(new Request("http://localhost/api/test-dollars/signup", { method: "POST" }));
    const body = (await res.json()) as { message: string };
    expect(`${res.status} ${body.message}`).not.toMatch(/^401 .*signed out/);
  }, 60_000);
});

describe("a send that never left the server is not reported as sent", () => {
  // Spec (brief): "answers in plain words that tell the truth about what happened" and "A message that tells the
  // person something false, such as 'sent' when nothing was sent." The chain's budget is 40 s from the request's
  // start and the database's is 50 s, so a slow database can reserve the grant after the chain budget has run
  // out. rpcChain then refuses the send before any network call (fetchWithin: "out of time"), nothing is sent,
  // yet the grant says "We sent your test dollars" and keeps the reservation ("Please don't ask again").
  it("a send refused for lack of time before any network call does not say 'We sent your test dollars'", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const outOfTime = rpcChain("http://node.invalid", performance.now() - 1);
    const deps = rig.deps();
    deps.chain = { ...rig.chain, sendAndConfirm: outOfTime.sendAndConfirm };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await grantSignupFor(deps, user);
    expect(rig.supply(), "nothing was minted").toBe(BigInt(0));
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.message).not.toMatch(/We sent your test dollars/);
  });
});
