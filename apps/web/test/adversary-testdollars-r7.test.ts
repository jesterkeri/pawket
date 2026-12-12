// Adversary round 7 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { getTransactionDecoder } from "@solana/kit";
import { Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NotSentError, rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";

import { storeOver } from "../src/lib/testdollars/store";
import { Rig, addUser, clearDb, freshDb, newWallet, pgRpc, grantSignupFor, walletAccountRead } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a grant that may have minted is never paid twice, whatever the network does", () => {
  it("a cluster that stalls (no new blocks) keeps a queued transaction valid past 5 minutes, so the sweep must not give its reservation back", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const pending: Uint8Array[] = [];
    // The cluster has stopped producing blocks: the height stays at 100, far below the last valid height,
    // so every transaction it accepted is still valid and will land when blocks resume.
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body));
      const answer = (m: string, p: unknown[]): unknown => {
        if (walletAccountRead(m, p)) return walletAccountRead(m, p); // CHANGED (Codex deposit r1 P1): the wallet account exists
        if (m === "getMinimumBalanceForRentExemption") return Number(rig.svm.minimumBalanceForRentExemption(BigInt(1))); // CHANGED (Codex deposit r1 P2): a node gives the rent; an error is no quote
        if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
        if (m === "getLatestBlockhash") {
          const blockhash = rig.svm.latestBlockhash();
          rig.svm.expireBlockhash(); // the next answer carries a newer blockhash, as on a live network
          return { context: { slot: 1 }, value: { blockhash, lastValidBlockHeight: 1000 } };
        }
        if (m === "sendTransaction") {
          const raw = new Uint8Array(Buffer.from(p[0] as string, "base64"));
          pending.push(raw);
          return bs58.encode(Transaction.from(raw).signature as Uint8Array);
        }
        // (setup, added with the round-10 fix: the code reads height and slot together; same height, a current node)
        if (m === "getEpochInfo") return { epoch: 0, slotIndex: 1, slotsInEpoch: 432000, absoluteSlot: 1, blockHeight: 100, transactionCount: null };
        if (m === "getBlockHeight") return 100;
        if (m === "getSignatureStatuses") return { context: { slot: 1 }, value: (p[0] as string[]).map(() => null) };
        throw new Error(`unexpected ${m}`);
      };
      const one = (r: { id: number; method: string; params?: unknown[] }) => {
        try { return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) }; }
        catch { return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } }; }
      };
      return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
    });
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    await grantSignupFor(deps, user); // accepted by the node, not in a block: outcome unknown, reservation kept
    // the person comes back 6 minutes later; the cluster is still stalled at the same height
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    await grantSignupFor(deps, user);
    // blocks resume: every queued transaction lands (both blockhashes are still inside their validity window)
    rig.svm.withBlockhashCheck(false);
    for (const raw of pending) rig.svm.sendTransaction(getTransactionDecoder().decode(raw));
    expect(pending.length).toBeGreaterThan(0);
    expect(rig.supply()).toBeLessThanOrEqual(BigInt(50_000_000));
  }, 90_000);
});

describe("a grant whose transaction certainly minted nothing can be asked for again", () => {
  it("a release lost to a database outage is not lost forever: the person who comes back after a day still gets their 50", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const real = pgRpc(db);
    const flaky = storeOver(async (fn, args) => {
      if (fn === "release_grant") throw new Error("connection reset");
      return real(fn, args);
    });
    rig.failNextSend = new NotSentError("rejected");
    await grantSignupFor({ ...rig.deps(), store: flaky }, user);
    await db.query("update public.test_dollar_grants set created_at = now() - interval '25 hours'");
    const again = await grantSignupFor(rig.deps(), user);
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  });
});
