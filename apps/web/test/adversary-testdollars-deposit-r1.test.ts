// Adversary round 1 against the sign-up SOL deposit (commit 9e6da03). Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { type Address, address } from "@solana/kit";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SIGNUP_DEPOSIT_LAMPORTS } from "../src/lib/testdollars/config";
import { markerFor } from "../src/lib/testdollars/chain";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, grantSignupFor, linkWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });

const lamportsOf = (a: string) => {
  const x = rig.svm.getAccount(address(a) as Address);
  return x.exists ? Number(x.lamports) : 0;
};
const DEP = SIGNUP_DEPOSIT_LAMPORTS;

describe("the deposit never leaves the authority more than once per account, wallet or inbox", () => {
  // Spec: "once per account"; the 50 test dollars and the SOL go together or not at all.
  it("five concurrent sign-up requests for one account send one deposit and mint 50 once", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const before = lamportsOf(wallet);
    await Promise.all([1, 2, 3, 4, 5].map(() => grantSignupFor(rig.deps(), user)));
    expect(lamportsOf(wallet) - before).toBe(DEP);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    expect(rig.supply()).toBe(BigInt(50_000_000));
  });

  it("two accounts naming one wallet, concurrently: one deposit, one 50", async () => {
    const wallet = newWallet();
    // CHANGED (wallet link): the database refuses a second account's link to a vault another account holds
    const [a, b] = [await addUser(db, wallet), await addUser(db)];
    await expect(linkWallet(db, b, wallet)).rejects.toThrow(/wallets_address_key/);
    await Promise.all([grantSignupFor(rig.deps(), a), grantSignupFor(rig.deps(), b)]);
    expect(lamportsOf(wallet)).toBe(DEP);
    expect(rig.supply()).toBe(BigInt(50_000_000));
  });

  it("a confirmation lost after the transaction landed, then retries: the SOL and the dollars arrive once", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const real = rig.chain.sendAndConfirm;
    let first = true;
    rig.chain.sendAndConfirm = async (tx, lv, m) => {
      await real(tx, lv, m);
      if (first) { first = false; throw new Error("answer lost"); }
    };
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(false);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(false);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(false);
    expect(lamportsOf(wallet)).toBe(DEP);
    expect(rig.supply()).toBe(BigInt(50_000_000));
  });
});

describe("the SOL only goes to the account's recorded wallet, and only with the dollars", () => {
  it("a wallet that cannot take SOL (an executable program address) gets nothing, and no SOL leaves for it", async () => {
    // the token program's own address as the recorded wallet: crediting an executable account fails, so the whole
    // transaction must fail and nothing (no dollars, no marker) may remain
    const wallet = TOKEN_PROGRAM_ID.toBase58();
    const user = await addUser(db, wallet);
    const r = await grantSignupFor(rig.deps(), user);
    expect(r.ok).toBe(false);
    expect(rig.supply()).toBe(BigInt(0));
    expect(rig.markerExists(await rig.markerOf({ kind: "signup", id: user }))).toBe(false);
    // and the account is not left reserved: a later fix of the wallet works
    await linkWallet(db, user, newWallet());
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
  });

  it("the authority short of SOL for the deposit mints nothing, and the retry after funding sends exactly one", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const auth = address(rig.authority.publicKey.toBase58()) as Address;
    const have = lamportsOf(rig.authority.publicKey.toBase58());
    const set = (n: number) =>
      rig.svm.setAccount({ address: auth, data: new Uint8Array(), executable: false, lamports: BigInt(n) as never, programAddress: address("11111111111111111111111111111111"), space: BigInt(0) });
    // leave enough for marker rent, token account rent and fees, but not the deposit
    set(6_000_000);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(false);
    expect(rig.supply()).toBe(BigInt(0));
    expect(lamportsOf(wallet)).toBe(0);
    set(have);
    rig.svm.expireBlockhash(); // LiteSVM refuses a byte-identical retry as already processed; a live node gives a fresh blockhash
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    expect(lamportsOf(wallet)).toBe(DEP);
  });

  it("a pay-page grant to a wallet that already took its sign-up deposit sends no SOL", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    const after = lamportsOf(wallet);
    expect((await grantForInvoice(rig.deps(), await addInvoice(db, { total: "5" }), wallet)).ok).toBe(true);
    expect(lamportsOf(wallet)).toBe(after);
  });

  it("a pay-page grant naming the authority as wallet sends no deposit", async () => {
    const before = lamportsOf(rig.authority.publicKey.toBase58());
    const r = await grantForInvoice(rig.deps(), await addInvoice(db, { total: "5" }), rig.authority.publicKey.toBase58());
    expect(r.ok).toBe(true);
    // the authority paid only fees and rents: well under one deposit
    expect(before - lamportsOf(rig.authority.publicKey.toBase58())).toBeLessThan(DEP);
  });
});

describe("the authority's SOL outflow stays within what the sign-up cap implies", () => {
  it("the 301st sign-up in a day is refused and sends no SOL", async () => {
    let total = 0;
    let ok = 0;
    for (let i = 0; i < 301; i++) {
      const wallet = newWallet();
      const user = await addUser(db, wallet);
      const r = await grantSignupFor(rig.deps(), user);
      if (r.ok) { ok++; total += lamportsOf(wallet); } else expect(lamportsOf(wallet)).toBe(0);
    }
    expect(ok).toBe(300);
    expect(total).toBe(300 * DEP);
  }, 120_000);
});

// CHANGED (Codex deposit r1 P1): this test pinned the defect Codex found. A wallet that is its own once-only marker is
// no wallet anyone can spend from, so it is now refused before anything is reserved, and nothing is sent.
describe("a wallet naming a marker address", () => {
  it("a wallet equal to its own once-only marker is refused, with nothing reserved or sent", async () => {
    const user = await addUser(db);
    const m = (await markerFor(rig.authority.publicKey, { kind: "signup", id: user })).address.toBase58();
    await linkWallet(db, user, m);
    expect(await grantSignupFor(rig.deps(), user)).toEqual({ ok: false, status: 409, message: MESSAGES.notPasskeyWallet });
    expect(lamportsOf(m)).toBe(0);
    expect(rig.supply()).toBe(BigInt(0));
    expect((await db.query("select 1 from public.test_dollar_grants")).rows).toHaveLength(0);
  });
});
