// Adversary round 3 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Chain } from "../src/lib/testdollars/chain";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { storeOver } from "../src/lib/testdollars/store";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, pgRpc, grantSignupFor } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });

/** A send that waits at the gate after the reservation, before it lands. */
function gated(rig: Rig) {
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  let entered!: () => void;
  const inFlight = new Promise<void>((r) => { entered = r; });
  const chain: Chain = { ...rig.chain, sendAndConfirm: async (tx, bh, marker) => { entered(); await gate; return rig.chain.sendAndConfirm(tx, bh, marker); } }; // setup change (r2 marker): sendAndConfirm also takes the marker address
  return { chain, open, inFlight };
}

describe("one request can never cancel another's grant", () => {
  it("a second sign-up request for the same account whose reservation call fails does not delete the first request's reservation", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const g = gated(rig);
    const first = grantSignupFor({ ...rig.deps(), chain: g.chain }, user);
    await g.inFlight;
    // same account, same blockhash, same wallet: the same transaction signature; the database is briefly unreachable
    const real = pgRpc(db);
    const down = storeOver(async (fn, args) => { if (fn === "claim_signup_grant") throw new Error("timeout"); return real(fn, args); });
    await grantSignupFor({ ...rig.deps(), store: down }, user);
    g.open();
    expect((await first).ok).toBe(true);
    const again = await grantSignupFor(rig.deps(), user);
    expect(again.ok).toBe(false);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  });

  it("a second pay-page request for the same invoice and wallet whose reservation call fails does not delete the first request's reservation", async () => {
    const wallet = newWallet();
    const invoice = await addInvoice(db, { total: "70" });
    const g = gated(rig);
    const first = grantForInvoice({ ...rig.deps(), chain: g.chain }, invoice, wallet);
    await g.inFlight;
    const real = pgRpc(db);
    const down = storeOver(async (fn, args) => { if (fn === "claim_pay_grant") throw new Error("timeout"); return real(fn, args); });
    await grantForInvoice({ ...rig.deps(), store: down }, invoice, wallet);
    g.open();
    expect((await first).ok).toBe(true);
    const again = await grantForInvoice(rig.deps(), invoice, wallet);
    expect(again.ok).toBe(false);
    expect(rig.balance(wallet)).toBe(BigInt(70_000_000));
  });
});
