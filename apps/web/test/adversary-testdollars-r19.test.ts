// Adversary round 19 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addUser, clearDb, freshDb, newWallet, grantSignupFor } from "./testdollars-env";

const session = vi.fn();
vi.mock("@/lib/data/shared", () => ({ session: () => session(), UNREACHABLE: "Pawket can't reach its data service right now. Try again in a moment." }));
let injected: unknown = null;
vi.mock("@/lib/testdollars/deps", () => ({ defaultDeps: () => injected }));

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });

describe("the sign-up route answers 'unavailable' whenever test dollars are not configured for devnet", () => {
  // Spec (brief): "It works only on devnet with full configuration; otherwise it answers unavailable." The route asks the
  // auth service who is signed in before it looks at the configuration, so on a deployment that is not configured
  // (mainnet, no authority key) a signed-out visitor is told "You're signed out. Sign in again to get your test
  // dollars" (and an unreachable auth service is blamed), when no sign-in could ever get test dollars there.
  it("a signed-out request on an unconfigured deployment gets 'unavailable', not 'sign in again'", async () => {
    session.mockResolvedValue({ ok: false, reason: "You're signed out. Sign in again to continue." });
    injected = null; // defaultDeps() is null: not devnet, or a key is missing
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const res = await POST(new Request("http://localhost/api/test-dollars/signup", { method: "POST" }));
    expect(await res.json()).toEqual({ ok: false, message: MESSAGES.unavailable });
    expect(res.status).toBe(503);
  });
});

describe("a refusal that happens before anything is sent does not talk about sending", () => {
  // Spec (brief): "Every answer is plain words that tell the truth about the person's real situation ... Never
  // 'already received' or 'sent' when nothing was." The wallet-changed refusal comes from the reservation step,
  // before any transaction is built-and-sent, yet it says the wallet changed "while we were sending".
  it("a wallet changed between lookup and reservation is not described as changing 'while we were sending'", async () => {
    const user = await addUser(db, newWallet());
    const deps = rig.deps();
    const real = deps.store.walletOf.bind(deps.store);
    // the account's wallet is replaced right after the server read it
    deps.store.walletOf = async (id: string) => {
      const seen = await real(id);
      await db.query("update public.wallets set address = $1 where user_id = $2", [newWallet(), id]);
      return seen;
    };
    const r = await grantSignupFor(deps, user);
    expect(rig.sends).toBe(0); // nothing was sent
    expect(r.ok).toBe(false);
    expect((r as { message: string }).message).not.toMatch(/sending|sent/i);
  });
});
