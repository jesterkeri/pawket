// One inbox, however its provider lets it be written: Proton's spellings fold together, and different
// people on one provider stay different.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });

describe("sign-up grants per inbox", () => {
  it("Proton's dots, hyphens, underscores and domains are one inbox", async () => {
    for (const email of ["jane.doe@proton.me", "janedoe@pm.me", "jane-doe@protonmail.ch", "jane_doe@protonmail.com"]) {
      await grantSignup(rig.deps(), await addUser(db, newWallet(), email));
    }
    expect(rig.supply()).toBe(BigInt(50_000_000));
  });

  it("two people on Apple's domains each get theirs", async () => {
    await grantSignup(rig.deps(), await addUser(db, newWallet(), "alice@icloud.com"));
    await grantSignup(rig.deps(), await addUser(db, newWallet(), "bob@me.com"));
    expect(rig.supply()).toBe(BigInt(100_000_000));
  });
});
