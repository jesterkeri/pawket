// Adversary round 2 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Chain } from "../src/lib/testdollars/chain";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { serviceStore } from "../src/lib/testdollars/store";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, grantSignupFor } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("sign-up grant: once ever", () => {
  it("a pay-page request for the same wallet and amount, in the same blockhash, cannot cancel a sign-up grant that is being sent", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const invoice = await addInvoice(db, { total: "50" });
    // hold the sign-up transaction in flight, after its reservation and before it lands
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const inFlight = new Promise<void>((r) => { entered = r; });
    const slow: Chain = {
      ...rig.chain,
      // setup change (r2 marker): sendAndConfirm also takes the marker address
      sendAndConfirm: async (tx, bh, marker) => { entered(); await gate; return rig.chain.sendAndConfirm(tx, bh, marker); },
    };
    // setup change (r2 marker): the grants now have different signatures, so the pay-page one is really sent while the sign-up
    // one waits; the SVM would refuse the waiting one's older blockhash, which a live network still accepts for 150 blocks
    rig.svm.withBlockhashCheck(false);
    const signup = grantSignupFor({ ...rig.deps(), chain: slow }, user);
    await inFlight;
    // same wallet and amount: (before the markers, the same transaction signature)
    await grantForInvoice(rig.deps(), invoice, wallet);
    release();
    expect((await signup).ok).toBe(true);
    // the sign-up grant landed, so asking again must be refused
    const again = await grantSignupFor(rig.deps(), user);
    expect(again.ok).toBe(false);
    // ASSERTION CHANGED (r2 marker): the pay-page grant no longer shares the sign-up grant's signature, so both eligible grants land (50 + 50); the sign-up one is not cancelled and not repeated
    expect(rig.balance(wallet)).toBe(BigInt(100_000_000));
  });
});

describe("requests end in bounded time", () => {
  const hanging = () =>
    vi.fn((_i: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))));

  it("a database that never answers does not hang the grant store", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-sentinel");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-sentinel");
    vi.useFakeTimers();
    vi.stubGlobal("fetch", hanging());
    const store = serviceStore()!;
    const outcome = store.walletOf("00000000-0000-4000-8000-000000000000").then(() => "answered", () => "failed");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await Promise.race([outcome, Promise.resolve("still waiting")])).not.toBe("still waiting");
  });
});
