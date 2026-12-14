// Adversary round 3 against test dollars r2 (70f6a4c). Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { markerFor, type Chain } from "../src/lib/testdollars/chain";

import { storeOver, type Rpc } from "../src/lib/testdollars/store";
import { Rig, addUser, clearDb, freshDb, newWallet, pgRpc, grantSignupFor, linkWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); vi.spyOn(console, "error").mockImplementation(() => {}); });

const sig = () => (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").padEnd(88, "z").slice(0, 88);

describe("comments the code must not contradict", () => {
  // Spec (brief): "Any code comment or migration comment the code contradicts." grant.ts documents SWEEP_MAX_MS (8 s)
  // as "The longest one request spends settling old reservations". The 8 s is only checked BEFORE each row is
  // started; the database calls that settle a row (confirm or release, each allowed up to 10 s) are not bounded by it.
  // Two expired rows, each release taking 6 s: row one starts at 0 s, row two at 6 s (still inside 8 s), the sweep ends at 12 s.
  it("one request never spends longer than the documented SWEEP_MAX_MS (8 s) settling old reservations, database time included", async () => {
    for (let i = 0; i < 2; i++) {
      const wallet = newWallet();
      const user = await addUser(db, wallet);
      const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
      const c = await rig.deps().store.claimSignup(user, wallet, BigInt(50_000_000), sig(), marker.address.toBase58(), crypto.randomUUID(), 1_000);
      expect(c.outcome).toBe("ok");
    }
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes', checked_at = now() - interval '6 minutes'");

    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const base = pgRpc(db);
    const slowDb: Rpc = async (fn, args) => {
      if (fn === "release_grant") await sleep(6_000);
      return base(fn, args);
    };
    let sweepEnded: number | null = null;
    // the chain proves both rows expired at once: finalized height far past their last valid height, marker absent
    const chain: Chain = {
      ...rig.chain,
      finalizedHeight: async () => ({ height: 10_000, slot: 10_000 }),
      markerAt: async () => ({ exists: false, slot: 10_000 }),
      markerRent: async () => { sweepEnded ??= performance.now(); return rig.chain.markerRent(); },
    };
    const requester = await addUser(db, newWallet());
    const started = performance.now();
    await grantSignupFor({ chain, store: storeOver(slowDb), authority: rig.authority }, requester);
    expect(sweepEnded).not.toBeNull();
    expect((sweepEnded as unknown as number) - started).toBeLessThanOrEqual(8_000 + 500);
  }, 60_000);
});

describe("answers true for the person's real situation", () => {
  // Spec (brief): "Every answer is plain words that tell the truth about the person's real situation ... Never 'already
  // received' or 'sent' when nothing was." messages.ts says of `pending`: "Your earlier test dollars aren't confirmed yet."
  // A person with NO earlier grant of their own (their wallet is held by someone else's unconfirmed reservation) is told
  // they have earlier test dollars.
  it("a sign-up refused only because another account's unconfirmed grant holds the wallet does not talk about 'your earlier test dollars'", async () => {
    const wallet = newWallet();
    const first = await addUser(db, wallet);
    const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: first });
    const c = await rig.deps().store.claimSignup(first, wallet, BigInt(50_000_000), sig(), marker.address.toBase58(), crypto.randomUUID(), 1_000_000);
    expect(c.outcome).toBe("ok");
    const second = await addUser(db);
    // CHANGED (wallet link): one vault belongs to one account, so the second account links it only after the first
    // moved to another wallet while its grant to this one is still unconfirmed
    await linkWallet(db, first, newWallet());
    await linkWallet(db, second, wallet);
    const r = await grantSignupFor(rig.deps(), second);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(rig.supply()).toBe(BigInt(0));
    expect(r.message).not.toMatch(/your earlier test dollars/i);
  });
});
