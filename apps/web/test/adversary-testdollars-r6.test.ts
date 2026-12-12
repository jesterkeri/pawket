// Adversary round 6 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { getTransactionDecoder } from "@solana/kit";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NotSentError, rpcChain } from "../src/lib/testdollars/chain";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { storeOver } from "../src/lib/testdollars/store";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, pgRpc, stubNode, grantSignupFor } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a grant that may have minted is never paid twice, whatever the node does", () => {
  it("a node that answers the second blockhash request from a lagging replica does not make a live transaction look expired", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    // The transaction is signed over the first blockhash answer (valid until height 1000); a lagging replica then answers a
    // second blockhash request with an older one that expires at 400. The finalized height is 600: the signed one is still valid.
    // setup change (r2 marker): the transaction is accepted but queued (not final), and the request's chain budget is 3 s
    let latest = 0;
    const node = stubNode(rig, { height: () => 600, hold: true, lastValid: () => (++latest === 1 ? 1000 : 400) });
    await grantSignupFor({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1", performance.now() + 3_000) }, user);
    vi.unstubAllGlobals();
    // the queued transaction was still valid, so the leader lands it a moment later
    rig.svm.sendTransaction(getTransactionDecoder().decode(node.queued[0]));
    rig.svm.expireBlockhash();
    // the person asks again
    await grantSignupFor(rig.deps(), user);
    expect(rig.balance(wallet) ?? BigInt(0)).toBeLessThanOrEqual(BigInt(50_000_000));
    expect(await db.query("select 1 from public.test_dollar_grants")).toMatchObject({ rows: [expect.anything()] });
  }, 30_000);
});

describe("a grant whose transaction certainly minted nothing can be asked for again", () => {
  it("a database blip while giving the reservation back does not lock the account out forever", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const real = pgRpc(db);
    const flaky = storeOver(async (fn, args) => {
      if (fn === "release_grant") throw new Error("connection reset");
      return real(fn, args);
    });
    rig.failNextSend = new NotSentError("rejected");
    await grantSignupFor({ ...rig.deps(), store: flaky }, user);
    // (setup, added with the fix) the person comes back after the sweep's 5 minutes: before then nobody can
    // tell from outside that the first request sent nothing
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    // nothing was ever minted, so the person must be able to get their 50 once the database is back
    const again = await grantSignupFor(rig.deps(), user);
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  });

  it("the same for a pay-page grant: the invoice and the wallet are not used up", async () => {
    const wallet = newWallet();
    const invoice = await addInvoice(db, { total: "40" });
    const real = pgRpc(db);
    const flaky = storeOver(async (fn, args) => {
      if (fn === "release_grant") throw new Error("connection reset");
      return real(fn, args);
    });
    rig.failNextSend = new NotSentError("rejected");
    await grantForInvoice({ ...rig.deps(), store: flaky }, invoice, wallet);
    // (setup, added with the fix) asked again after the sweep's 5 minutes, as above
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    const again = await grantForInvoice(rig.deps(), invoice, wallet);
    expect(again.ok, JSON.stringify(again)).toBe(true);
  });
});

describe("once per person: one per inbox, however it is written", () => {
  it("a trailing-dot domain, which mail systems treat as the same domain, is the same inbox", async () => {
    const aliases = ["tester@gmail.com", "tester@gmail.com.", "Tester@GMAIL.COM"];
    for (const email of aliases) {
      const user = await addUser(db, newWallet(), email);
      await grantSignupFor(rig.deps(), user);
    }
    expect(rig.supply()).toBeLessThanOrEqual(BigInt(50_000_000));
  });
});

describe("once per person: whitespace, quotes and invisible characters do not make a new inbox", () => {
  it("(added with the round-8 fix) tabs, a no-break space, quotes and a zero-width space all name the same inbox", async () => {
    const aliases = ["tester@gmail.com", "\ttester@gmail.com", "tester@gmail.com ", "\"tester\"@gmail.com", "tes​ter@gmail.com"];
    for (const email of aliases) {
      const user = await addUser(db, newWallet(), email);
      await grantSignupFor(rig.deps(), user);
    }
    expect(rig.supply()).toBeLessThanOrEqual(BigInt(50_000_000));
  });
});
