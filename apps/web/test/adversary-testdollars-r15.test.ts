// Adversary round 15 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });

describe("once per inbox: Yandex delivers its alias domains and its dot/hyphen spellings to one inbox", () => {
  // Spec (brief): "The sign-up grant is once per account, once per wallet, and once per inbox, however the
  // inbox address is written." Yandex Mail documents that @yandex.ru, @yandex.com, @yandex.by, @yandex.kz,
  // @yandex.ua and @ya.ru are one mailbox, and that a dot and a hyphen in the login are the same login. The email
  // link is enabled (signInWithOtp), so each spelling signs in as its own account. test_dollar_inbox folds Gmail,
  // Apple and Proton only, so each spelling earns its own 50.
  it.each([
    ["alias domains", ["tester@yandex.ru", "tester@ya.ru", "tester@yandex.com"]],
    ["dot versus hyphen", ["first.last@yandex.ru", "first-last@yandex.ru"]],
  ])("Yandex %s for one inbox earn one sign-up grant, not one each", async (_name, addresses) => {
    for (const email of addresses) {
      const user = await addUser(db, newWallet(), email);
      await grantSignup(rig.deps(), user);
    }
    expect(rig.supply()).toBeLessThanOrEqual(BigInt(50_000_000));
  });
});
