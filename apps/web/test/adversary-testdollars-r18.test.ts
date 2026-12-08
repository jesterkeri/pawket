// Adversary round 18 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addInvoice, clearDb, freshDb, newWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });

describe("a pay-page refusal never says test dollars were received when none were", () => {
  // Spec (brief): "Every answer is plain words that tell the truth ... Never 'already received' when nothing was
  // received." Commit f58ca2c made an unconfirmed earlier grant answer "pending" instead of "already received" for
  // an invoice and for a sign-up; the per-wallet day limit still counts unconfirmed reservations as received.
  it("a wallet whose only earlier request is unconfirmed (nothing minted) is not told it 'already got test dollars today'", async () => {
    const wallet = newWallet();
    const [i1, i2] = [await addInvoice(db), await addInvoice(db)];
    rig.failNextSend = new Error("confirmation timed out; the outcome is unknown");
    const first = await grantForInvoice(rig.deps(), i1, wallet);
    expect(first).toMatchObject({ ok: false, status: 502, message: MESSAGES.unconfirmed });
    expect(rig.balance(wallet)).toBeNull();
    const second = await grantForInvoice(rig.deps(), i2, wallet);
    expect(rig.balance(wallet)).toBeNull(); // still nothing received
    expect(second.ok).toBe(false);
    expect((second as { message: string }).message).not.toBe(MESSAGES.walletLimit);
  });

  it("the global cap is not announced as 'sent out all the test dollars' while the reservations behind it minted nothing", async () => {
    for (let i = 0; i < 20; i++) {
      rig.failNextSend = new Error("confirmation timed out; the outcome is unknown");
      await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1000" }), newWallet());
    }
    expect(rig.supply()).toBe(BigInt(0));
    const wallet = newWallet();
    const r = await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1" }), wallet);
    expect(rig.supply()).toBe(BigInt(0)); // nothing was sent out today
    expect(r.ok).toBe(false);
    expect((r as { message: string }).message).not.toBe(MESSAGES.globalCap);
  });
});
