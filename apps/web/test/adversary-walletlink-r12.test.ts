// Adversary round 12 against the wallet link and test dollars (commit 0af1d57). Same rig as testdollars-env.ts: PGlite with
// the project's real migrations, LiteSVM for the transactions.
// Spec: src/lib/testdollars/AGENTS.md, "Sign-up: ... per inbox (one inbox written several ways counts once for Gmail,
// iCloud, Proton and Yandex; other providers' aliases are a documented residual; two different inboxes never count as one:
// elsewhere only invisible characters, spaces and quotes are dropped)", and "Every answer is plain words that are true for
// the person's real situation ... never 'already received' or 'sent' when nothing was". Also "Code and migration comments
// describe the code as it is" (migration 20261212150000: "any other domain keeps every character of the address except
// whitespace, control and invisible characters and quotes").
// test_dollar_inbox still cuts a "+tag" off the local part of every domain, not only the four folded providers, so two
// addresses at another provider that differ only by a "+suffix" are read as one inbox: the second person is told test
// dollars "were already sent to this account, its wallet or its email".
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addUser, clearDb, freshDb, grantSignupFor, newWallet } from "./testdollars-env";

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
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const key = async (email: string) => (await db.query<{ k: string | null }>("select public.test_dollar_inbox($1) as k", [email])).rows[0]!.k;

// CHANGED (Joshua's rule as decided 12 Dec): a +tag names the same inbox at every provider (most deliver it there, and
// keeping it would let pat+1@, pat+2@ each earn a grant), so the spec and the migration comment were corrected, and these
// two tests assert that rule instead of the literal old wording.
describe("a +tag is read as the same inbox at every provider; elsewhere only invisible characters, spaces and quotes are dropped", () => {
  it("the inbox key drops a +suffix at another provider too", async () => {
    expect(await key("pat+ops@corp.example")).toBe(await key("pat@corp.example"));
  });

  it("an address that differs only by a +suffix is the same inbox, so its second grant is refused as already sent", async () => {
    const first = await addUser(db, newWallet(), "pat@corp.example");
    const second = await addUser(db, newWallet(), "pat+ops@corp.example");
    // control: the first person gets theirs
    expect(await grantSignupFor(rig.deps(), first)).toMatchObject({ ok: true });
    const r = await grantSignupFor(rig.deps(), second);
    expect(r, "the second answer").toMatchObject({ ok: false, message: MESSAGES.alreadySignup });
  });

  it("control: the four folded providers still read a +suffix as the same inbox", async () => {
    expect(await key("pat+ops@gmail.com")).toBe(await key("pat@gmail.com"));
    expect(await key("pat+ops@icloud.com")).toBe(await key("pat@me.com"));
    expect(await key("pat+ops@proton.me")).toBe(await key("pat@pm.me"));
    expect(await key("pat+ops@yandex.ru")).toBe(await key("pat@ya.ru"));
  });
});
