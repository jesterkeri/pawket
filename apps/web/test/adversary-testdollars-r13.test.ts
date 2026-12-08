// Adversary round 13 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });

describe("once per inbox: one inbox, however many addresses reach it", () => {
  // Spec (brief): "every signed-in person gets 50 test dollars ... once per account and once per inbox."
  // Win condition: "twice for one account or inbox". The email link is enabled (session.ts signInWithOtp), so any
  // address that lands in the person's one inbox can sign in. Apple delivers every @icloud.com, @me.com and
  // @mac.com address of one account to the same inbox; Proton does the same for @proton.me and @protonmail.com. test_dollar_inbox only folds Gmail's aliases, so each of these earns its own 50.
  it.each([
    ["Apple", ["tester@icloud.com", "tester@me.com", "tester@mac.com"]],
    ["Proton", ["tester@proton.me", "tester@protonmail.com"]],
  ])("%s's alias domains for one inbox earn one sign-up grant, not one each", async (_name, aliases) => {
    for (const email of aliases) {
      const user = await addUser(db, newWallet(), email);
      await grantSignup(rig.deps(), user);
    }
    expect(rig.supply()).toBeLessThanOrEqual(BigInt(50_000_000));
  });
});
