// Adversary round 6 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { getTransactionDecoder } from "@solana/kit";
import { Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NotSentError, rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";
import { grantForInvoice, grantSignup } from "../src/lib/testdollars/grant";
import { storeOver } from "../src/lib/testdollars/store";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, pgRpc } from "./testdollars-env";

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
    let latestCalls = 0;
    let pending: Uint8Array | null = null;
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body));
      const answer = (m: string, p: unknown[]): unknown => {
        if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
        if (m === "getLatestBlockhash") {
          latestCalls++;
          // the transaction is signed over the first answer (valid until height 1000);
          // a lagging replica then answers the second with an older blockhash that expires at 400
          return latestCalls === 1
            ? { context: { slot: 1 }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: 1000 } }
            : { context: { slot: 1 }, value: { blockhash: bs58.encode(new Uint8Array(32).fill(9)), lastValidBlockHeight: 400 } };
        }
        if (m === "sendTransaction") {
          pending = new Uint8Array(Buffer.from(p[0] as string, "base64")); // accepted, queued for the leader, not yet in a block
          return bs58.encode(Transaction.from(pending).signature as Uint8Array);
        }
        // (setup, added with the round-10 fix: the code reads height and slot together; same height, a current node)
        if (m === "getEpochInfo") return { epoch: 0, slotIndex: 1, slotsInEpoch: 432000, absoluteSlot: 1, blockHeight: 600, transactionCount: null };
        if (m === "getBlockHeight") return 600; // well before 1000: the signed blockhash is still valid
        if (m === "getSignatureStatuses") return { context: { slot: 1 }, value: (p[0] as string[]).map(() => null) };
        throw new Error(`unexpected ${m}`);
      };
      const one = (r: { id: number; method: string; params?: unknown[] }) => {
        try { return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) }; }
        catch { return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } }; }
      };
      return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
    });
    await grantSignup({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user);
    vi.unstubAllGlobals();
    // the queued transaction was still valid, so the leader lands it a moment later
    rig.svm.sendTransaction(getTransactionDecoder().decode(pending as unknown as Uint8Array));
    rig.svm.expireBlockhash();
    // the person asks again
    await grantSignup(rig.deps(), user);
    expect(rig.balance(wallet) ?? BigInt(0)).toBeLessThanOrEqual(BigInt(50_000_000));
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
    await grantSignup({ ...rig.deps(), store: flaky }, user);
    // (setup, added with the fix) the person comes back after the sweep's 5 minutes: before then nobody can
    // tell from outside that the first request sent nothing
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    // nothing was ever minted, so the person must be able to get their 50 once the database is back
    const again = await grantSignup(rig.deps(), user);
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
      await grantSignup(rig.deps(), user);
    }
    expect(rig.supply()).toBeLessThanOrEqual(BigInt(50_000_000));
  });
});

describe("once per person: whitespace, quotes and invisible characters do not make a new inbox", () => {
  it("(added with the round-8 fix) tabs, a no-break space, quotes and a zero-width space all name the same inbox", async () => {
    const aliases = ["tester@gmail.com", "\ttester@gmail.com", "tester@gmail.com ", "\"tester\"@gmail.com", "tes​ter@gmail.com"];
    for (const email of aliases) {
      const user = await addUser(db, newWallet(), email);
      await grantSignup(rig.deps(), user);
    }
    expect(rig.supply()).toBeLessThanOrEqual(BigInt(50_000_000));
  });
});
