// Adversary round 8 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";

import { Rig, addUser, clearDb, freshDb, newWallet, grantSignupFor, walletAccountRead } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a grant that may have minted is never paid twice, whatever the node does", () => {
  it("a node that says a transaction was already processed (it is in a block) does not get the reservation given back", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const landed: Uint8Array[] = [];
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body));
      const one = (r: { id: number; method: string; params?: unknown[] }) => {
        const p = r.params ?? [];
        if (walletAccountRead(r.method, r.params ?? [])) return { jsonrpc: "2.0", id: r.id, result: walletAccountRead(r.method, r.params ?? []) }; // CHANGED (Codex deposit r1 P1)
        if (r.method === "getMinimumBalanceForRentExemption") return { jsonrpc: "2.0", id: r.id, result: Number(rig.svm.minimumBalanceForRentExemption(BigInt(1))) }; // CHANGED (Codex deposit r1 P2)
        if (r.method === "getGenesisHash") return { jsonrpc: "2.0", id: r.id, result: DEVNET_GENESIS_HASH };
        if (r.method === "getLatestBlockhash") {
          const blockhash = rig.svm.latestBlockhash();
          rig.svm.expireBlockhash();
          return { jsonrpc: "2.0", id: r.id, result: { context: { slot: 1 }, value: { blockhash, lastValidBlockHeight: 1000 } } };
        }
        if (r.method === "sendTransaction") {
          // the transaction is in a block (an earlier send of these same bytes got through), so the
          // node's preflight answers the way a real validator does for a signature it already has
          landed.push(new Uint8Array(Buffer.from(p[0] as string, "base64")));
          return { jsonrpc: "2.0", id: r.id, error: { code: -32002, message: "Transaction simulation failed: This transaction has already been processed", data: { err: "AlreadyProcessed", logs: [] } } };
        }
        // (setup, added with the round-10 fix: the code reads height and slot together; same height, a current node)
        if (r.method === "getEpochInfo") return { jsonrpc: "2.0", id: r.id, result: { epoch: 0, slotIndex: 1, slotsInEpoch: 432000, absoluteSlot: 1, blockHeight: 5000, transactionCount: null } };
        if (r.method === "getBlockHeight") return { jsonrpc: "2.0", id: r.id, result: 5000 }; // past the last valid height
        if (r.method === "getSignatureStatuses") {
          // the history lookup has not caught up yet
          return { jsonrpc: "2.0", id: r.id, result: { context: { slot: 1 }, value: (p[0] as string[]).map(() => null) } };
        }
        return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } };
      };
      return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
    });
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    const first = await grantSignupFor(deps, user);
    expect(first.ok).toBe(false);
    expect(landed.length).toBe(1);
    const sig = bs58.encode(Transaction.from(landed[0]).signature as Uint8Array);
    // the first transaction is in a block, so its reservation must still stand and a second request must mint nothing
    const { rows } = await db.query("select signature from public.test_dollar_grants");
    expect(rows.map((r) => (r as { signature: string }).signature)).toEqual([sig]);
    const second = await grantSignupFor(deps, user);
    expect(second.ok).toBe(false);
    expect(landed.length).toBe(1);
  });
});

describe("a grant whose transaction certainly minted nothing can be asked for again", () => {
  it("a send the node's preflight rejected (nothing submitted) gives the reservation back at once, as chain.ts says it does", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    let sends = 0;
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body));
      const one = (r: { id: number; method: string; params?: unknown[] }) => {
        if (walletAccountRead(r.method, r.params ?? [])) return { jsonrpc: "2.0", id: r.id, result: walletAccountRead(r.method, r.params ?? []) }; // CHANGED (Codex deposit r1 P1)
        if (r.method === "getMinimumBalanceForRentExemption") return { jsonrpc: "2.0", id: r.id, result: Number(rig.svm.minimumBalanceForRentExemption(BigInt(1))) }; // CHANGED (Codex deposit r1 P2)
        if (r.method === "getGenesisHash") return { jsonrpc: "2.0", id: r.id, result: DEVNET_GENESIS_HASH };
        if (r.method === "getLatestBlockhash") {
          const blockhash = rig.svm.latestBlockhash();
          rig.svm.expireBlockhash();
          return { jsonrpc: "2.0", id: r.id, result: { context: { slot: 1 }, value: { blockhash, lastValidBlockHeight: 1000 } } };
        }
        if (r.method === "sendTransaction") {
          sends++;
          // what a validator answers when the simulation before sending fails: the transaction is not submitted
          return { jsonrpc: "2.0", id: r.id, error: { code: -32002, message: "Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.", data: { err: "AccountNotFound", logs: [] } } };
        }
        return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } };
      };
      return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
    });
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    const first = await grantSignupFor(deps, user);
    expect(first.ok).toBe(false);
    expect(sends).toBe(1);
    // nothing was sent, so nothing may stay reserved and the person must not be told to wait
    const { rows } = await db.query("select count(*)::int as n from public.test_dollar_grants");
    expect((rows[0] as { n: number }).n).toBe(0);
    expect(first.ok ? "" : first.message).not.toMatch(/We sent your test dollars/);
  });
});
