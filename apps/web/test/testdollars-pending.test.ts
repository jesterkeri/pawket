// A grant that blocks a new one but is not confirmed on chain yet is not "already received": it may still land,
// or be given back if it never can.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { grantForInvoice, grantSignup } from "../src/lib/testdollars/grant";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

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
  expect((await grantSignup(rig.deps(), user)).ok).toBe(true);
  await unconfirm();
  expect(await grantSignup(rig.deps(), user)).toMatchObject({ ok: false, status: 409, message: MESSAGES.pending });
  await db.query("update public.test_dollar_grants set status = 'confirmed'");
  expect(await grantSignup(rig.deps(), user)).toMatchObject({ ok: false, message: MESSAGES.alreadySignup });
  expect(rig.sends).toBe(1);
});

it("pay page: an unconfirmed earlier grant for the invoice answers pending, and mints nothing", async () => {
  const inv = await addInvoice(db, { total: "40" });
  expect((await grantForInvoice(rig.deps(), inv, newWallet())).ok).toBe(true);
  await unconfirm();
  expect(await grantForInvoice(rig.deps(), inv, newWallet())).toMatchObject({ ok: false, message: MESSAGES.pending });
  expect(rig.supply()).toBe(BigInt(40_000_000));
});
