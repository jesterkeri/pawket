// Adversary round 1 against test dollars r3 (47ad2da). Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { markerFor } from "../src/lib/testdollars/chain";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addInvoice, clearDb, freshDb, newWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); vi.spyOn(console, "error").mockImplementation(() => {}); });

const sig = () => (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").padEnd(88, "z").slice(0, 88);

describe("answers true for the person's real situation (pay page)", () => {
  // AGENTS.md: "Every answer is plain words that are true for the person's real situation". messages.ts says of `pending`:
  // "Your earlier test dollars aren't confirmed yet. Check your balance in a minute."
  // Wallet A has an unconfirmed grant for the invoice. Wallet B, which has never been sent anything, opens the same
  // invoice's pay page and is told about ITS "earlier test dollars" (the sign-up path got a separate `held` answer for
  // exactly this; the pay page has none).
  it("a wallet with no earlier grant, refused only because another wallet's unconfirmed grant holds the invoice, is not told about 'your earlier test dollars'", async () => {
    const invoice = await addInvoice(db, { total: "40" });
    const walletA = newWallet();
    const marker = await markerFor(rig.authority.publicKey, { kind: "invoice", id: invoice });
    const c = await rig.deps().store.claimPay(invoice, walletA, BigInt(40_000_000), sig(), marker.address.toBase58(), BigInt(1_000_000_000), BigInt(20_000_000_000), crypto.randomUUID(), 1_000_000);
    expect(c.outcome).toBe("ok");

    const walletB = newWallet();
    const r = await grantForInvoice(rig.deps(), invoice, walletB);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(rig.supply()).toBe(BigInt(0));
    expect(r.message).not.toBe(MESSAGES.pending);
    expect(r.message).not.toMatch(/your earlier test dollars/i);
  });
  // Control: the wallet that holds the unconfirmed grant is the one that has "earlier test dollars", so it hears `pending`.
  it("control: the wallet that holds the invoice's unconfirmed grant hears 'your earlier test dollars aren't confirmed yet'", async () => {
    const invoice = await addInvoice(db, { total: "40" });
    const walletA = newWallet();
    const marker = await markerFor(rig.authority.publicKey, { kind: "invoice", id: invoice });
    const c = await rig.deps().store.claimPay(invoice, walletA, BigInt(40_000_000), sig(), marker.address.toBase58(), BigInt(1_000_000_000), BigInt(20_000_000_000), crypto.randomUUID(), 1_000_000);
    expect(c.outcome).toBe("ok");
    expect(await grantForInvoice(rig.deps(), invoice, walletA)).toMatchObject({ ok: false, message: MESSAGES.pending });
  });
});
