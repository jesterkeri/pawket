// A grant that blocks a new one but is not confirmed on chain yet is not "already received": it may still land,
// or be given back if it never can.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { MESSAGES } from "../src/lib/testdollars/messages";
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
const unconfirm = () => db.query("update public.test_dollar_grants set status = 'claimed'");

it("sign-up: an unconfirmed earlier grant answers pending, a confirmed one already received", async () => {
  const user = await addUser(db, newWallet());
  expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
  await unconfirm();
  expect(await grantSignupFor(rig.deps(), user)).toMatchObject({ ok: false, status: 409, message: MESSAGES.pending });
  await db.query("update public.test_dollar_grants set status = 'confirmed'");
  expect(await grantSignupFor(rig.deps(), user)).toMatchObject({ ok: false, message: MESSAGES.alreadySignup });
  expect(rig.sends).toBe(1);
});

// CHANGED (test dollars r3, adversary r3-r1): another wallet is no longer told about "your earlier test dollars"
it("pay page: an unconfirmed earlier grant for the invoice answers pending to its wallet, invoice_held to others, and mints nothing", async () => {
  const inv = await addInvoice(db, { total: "40" });
  const first = newWallet();
  expect((await grantForInvoice(rig.deps(), inv, first)).ok).toBe(true);
  await unconfirm();
  expect(await grantForInvoice(rig.deps(), inv, first)).toMatchObject({ ok: false, message: MESSAGES.pending });
  expect(await grantForInvoice(rig.deps(), inv, newWallet())).toMatchObject({ ok: false, message: MESSAGES.invoiceHeld });
  expect(rig.supply()).toBe(BigInt(40_000_000));
});

it("pay page: limits held only by unconfirmed sends say so, and sent ones say sent", async () => {
  const wallet = newWallet();
  expect((await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1" }), wallet)).ok).toBe(true);
  await unconfirm();
  expect(await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1" }), wallet)).toMatchObject({ ok: false, message: MESSAGES.pending });
  await db.query("update public.test_dollar_grants set status = 'confirmed'");
  expect(await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1" }), wallet)).toMatchObject({ ok: false, message: MESSAGES.walletLimit });
  await db.query(
    // setup: every grant has a marker since round 3
    `insert into public.test_dollar_grants (kind, invoice_id, wallet, amount, signature, marker, request_id, last_valid_height)
     select 'pay', gen_random_uuid(), 'w' || lpad(i::text, 40, '0'), 1, 's' || lpad(i::text, 70, '0'), 'm' || lpad(i::text, 40, '0'), gen_random_uuid(), 1
     from generate_series(1, 500) i`,
  );
  expect(await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1" }), newWallet())).toMatchObject({ ok: false, message: MESSAGES.capPending });
  expect(rig.supply()).toBe(BigInt(1_000_000));
});
