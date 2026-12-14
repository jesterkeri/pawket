// Adversary round 11 against the wallet link and test dollars (commit 5292ccd). Same rig as testdollars-env.ts: PGlite with
// the project's real migrations, LiteSVM for the transactions.
// Spec: src/lib/testdollars/AGENTS.md ("Sign-up: exactly 50, once per account, per wallet and per inbox" and "Every answer
// is plain words that are true for the person's real situation ... never 'already received' or 'sent' when nothing was").
// The email link is enabled (session.ts signInWithOtp), so any address a person can read mail at can sign in. test_dollar_inbox
// strips every character outside [a-z0-9@._+-] before comparing, so two different inboxes whose local parts differ only in
// such a character (an apostrophe is legal in an address and in a Google Workspace user name: o'brien and obrien) are read as
// one. The second person is told test dollars "were already sent to this account, its wallet or its email": nothing was
// sent to their account, their wallet or their inbox.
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

describe("two different inboxes are two inboxes", () => {
  it("o'brien@ and obrien@ at one domain are different mailboxes: the second person's own sign-up grant is not refused as 'already sent'", async () => {
    const first = await addUser(db, newWallet(), "o'brien@acme.example");
    const second = await addUser(db, newWallet(), "obrien@acme.example");
    // control: the first person gets theirs
    expect(await grantSignupFor(rig.deps(), first)).toMatchObject({ ok: true });
    // the second person has a different inbox, a different account and a different wallet: nothing was sent to any of them
    const r = await grantSignupFor(rig.deps(), second);
    expect(r, "the second person's answer").toMatchObject({ ok: true });
    expect(r).not.toMatchObject({ message: MESSAGES.alreadySignup });
  });

  it("the inbox key is the same for the two addresses (the cause)", async () => {
    const key = async (email: string) => (await db.query<{ k: string | null }>("select public.test_dollar_inbox($1) as k", [email])).rows[0]!.k;
    expect(await key("o'brien@acme.example")).not.toBe(await key("obrien@acme.example"));
  });
});
