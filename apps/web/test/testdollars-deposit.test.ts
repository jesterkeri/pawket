// The sign-up grant's deposit of devnet SOL: with the 50 test dollars, in the same transaction, once per account; the
// pay-page grant sends none. Real Postgres (PGlite) and a real chain (LiteSVM), as in testdollars.test.ts.
import type { PGlite } from "@electric-sql/pglite";
import { type Address, address } from "@solana/kit";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SIGNUP_DEPOSIT_LAMPORTS } from "../src/lib/testdollars/config";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, grantSignupFor } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => {
  db = await freshDb();
}, 60_000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await clearDb(db);
  rig = new Rig(db);
});

const lamportsOf = (wallet: string) => {
  const a = rig.svm.getAccount(address(wallet) as Address);
  return a.exists ? Number(a.lamports) : 0;
};

describe("the sign-up deposit", () => {
  it("is 0.02 devnet SOL", () => {
    expect(SIGNUP_DEPOSIT_LAMPORTS).toBe(20_000_000);
  });

  it("arrives with the 50 test dollars, in the same transaction", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const before = lamportsOf(wallet);
    expect(await grantSignupFor(rig.deps(), user)).toMatchObject({ ok: true });
    expect(lamportsOf(wallet) - before).toBe(SIGNUP_DEPOSIT_LAMPORTS);
    expect(rig.sends).toBe(1);
  });

  it("is sent once per account: a repeat request sends no more SOL", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    const after = lamportsOf(wallet);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(false);
    expect(lamportsOf(wallet)).toBe(after);
  });

  it("a refused sign-up (no wallet recorded) sends none", async () => {
    const user = await addUser(db);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(false);
    expect(rig.sends).toBe(0);
  });

  it("the pay-page grant sends no SOL: the sponsor pays a payer's fee", async () => {
    const wallet = newWallet();
    const inv = await addInvoice(db, { total: "10" });
    const before = lamportsOf(wallet);
    expect(await grantForInvoice(rig.deps(), inv, wallet)).toMatchObject({ ok: true });
    expect(lamportsOf(wallet)).toBe(before);
  });
});
