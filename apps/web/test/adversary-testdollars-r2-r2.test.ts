// Adversary round 2 against test dollars r2 (afc77cb). Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { markerFor, type Chain } from "../src/lib/testdollars/chain";
import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("comments the code must not contradict", () => {
  // Spec (brief): "Any code comment or migration comment the code contradicts." grant.ts documents SWEEP_MAX_MS (8 s)
  // as "The longest one request spends settling old reservations". The limit is only checked BEFORE each row is
  // started, and one row can make two chain calls (finalized height, then the marker), so on a slow node a request
  // spends more than SWEEP_MAX_MS in the sweep: 3 s per call is 6 s per row, rows start at 0 s and 6 s, and the
  // sweep ends at 12 s.
  it("one request never spends longer than the documented SWEEP_MAX_MS (8 s) settling old reservations", async () => {
    // three stale reservations the chain cannot settle (last valid height far ahead of the finalized height)
    for (let i = 0; i < 3; i++) {
      const wallet = newWallet();
      const user = await addUser(db, wallet);
      const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
      const c = await rig.deps().store.claimSignup(user, wallet, BigInt(50_000_000), (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").padEnd(88, "z").slice(0, 88), marker.address.toBase58(), crypto.randomUUID(), 1_000_000);
      expect(c.outcome).toBe("ok");
    }
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes', checked_at = now() - interval '6 minutes'");

    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let sweepEnded: number | null = null;
    const slow: Chain = {
      ...rig.chain,
      finalizedHeight: async () => { await sleep(3_000); return { height: 10, slot: 10 }; },
      markerAt: async () => { await sleep(3_000); return { exists: false, slot: 10 }; },
      // the first call the grant itself makes after the sweep
      markerRent: async () => { sweepEnded ??= performance.now(); return rig.chain.markerRent(); },
    };
    const requester = await addUser(db, newWallet());
    const started = performance.now();
    await grantSignup({ ...rig.deps(), chain: slow }, requester);
    expect(sweepEnded).not.toBeNull();
    expect((sweepEnded as unknown as number) - started).toBeLessThanOrEqual(8_000 + 500);
  }, 40_000);
});
