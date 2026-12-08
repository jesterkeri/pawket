// The two routes: sign-in check, input checks, configuration and devnet guard, response bodies.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rig } from "./testdollars-env";

const session = vi.fn();
// setup change (test dollars r16 fix): the route also reads UNREACHABLE, so the mock exports it
vi.mock("@/lib/data/shared", () => ({ session: () => session(), UNREACHABLE: "Pawket can't reach its data service right now. Try again in a moment." }));
let injected: unknown = null;
vi.mock("@/lib/testdollars/deps", () => ({ defaultDeps: () => injected }));

let rig: Rig;
let env: typeof import("./testdollars-env");
let db: Awaited<ReturnType<typeof import("./testdollars-env").freshDb>>;
beforeAll(async () => {
  env = await import("./testdollars-env");
  db = await env.freshDb();
}, 60_000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await env.clearDb(db);
  rig = new env.Rig(db);
  injected = rig.deps();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const post = (body: unknown) => new Request("http://x/api/test-dollars/pay", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

describe("POST /api/test-dollars/signup", () => {
  it("is refused when signed out, and mints nothing", async () => {
    session.mockResolvedValue({ ok: false, reason: "You're signed out. Sign in again to continue." });
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const res = await POST();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, message: "You're signed out. Sign in again to get your test dollars." });
    expect(rig.supply()).toBe(BigInt(0));
  });

  it("grants 50 to the signed-in user's own recorded wallet, once", async () => {
    const wallet = env.newWallet();
    const user = await env.addUser(rig.db, wallet);
    session.mockResolvedValue({ ok: true, data: { userId: user } });
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, amount: "50000000" });
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    const again = await POST();
    expect(again.status).toBe(409);
    expect(rig.supply()).toBe(BigInt(50_000_000));
  });

  it("says unavailable when not configured for devnet", async () => {
    session.mockResolvedValue({ ok: true, data: { userId: "u" } });
    injected = null;
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const res = await POST();
    expect(res.status).toBe(503);
  });
});

describe("POST /api/test-dollars/pay", () => {
  it("grants the invoice amount", async () => {
    const wallet = env.newWallet();
    const inv = await env.addInvoice(rig.db, { total: "75" });
    const { POST } = await import("../src/app/api/test-dollars/pay/route");
    const res = await POST(post({ invoiceId: inv, wallet }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, amount: "75000000" });
    expect(rig.balance(wallet)).toBe(BigInt(75_000_000));
  });

  it.each([["not json"], ["null"], ["[]"], ["\"x\""], [JSON.stringify({ invoiceId: "x".repeat(5000) })], [JSON.stringify({})]])("rejects a bad body %#", async (body) => {
    const { POST } = await import("../src/app/api/test-dollars/pay/route");
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    expect(rig.sends).toBe(0);
  });

  it("is unavailable when not configured, and when the RPC is not devnet", async () => {
    const inv = await env.addInvoice(rig.db);
    const { POST } = await import("../src/app/api/test-dollars/pay/route");
    injected = null;
    expect((await POST(post({ invoiceId: inv, wallet: env.newWallet() }))).status).toBe(503);
    injected = rig.deps();
    rig.genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
    expect((await POST(post({ invoiceId: inv, wallet: env.newWallet() }))).status).toBe(503);
    expect(rig.supply()).toBe(BigInt(0));
  });
});

describe("real configuration check", () => {
  it("defaultDeps is null unless the cluster is devnet and the keys are set", async () => {
    vi.doUnmock("@/lib/testdollars/deps");
    vi.resetModules();
    const { defaultDeps } = await import("../src/lib/testdollars/deps");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const key = JSON.stringify(Array.from(rig.authority.secretKey));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    vi.stubEnv("TEST_DOLLAR_MINT_AUTHORITY_SECRET", key);
    vi.stubEnv("PAWKET_SOLANA_CLUSTER", "mainnet-beta");
    expect(defaultDeps()).toBeNull();
    vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
    expect(defaultDeps()).not.toBeNull();
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(defaultDeps()).toBeNull();
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    vi.stubEnv("TEST_DOLLAR_MINT_AUTHORITY_SECRET", "garbage");
    expect(defaultDeps()).toBeNull();
    vi.unstubAllEnvs();
  });
});
