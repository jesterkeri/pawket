// Adversary round 4 against test dollars. Each test states the rule it holds the code to.
// The chain here is the real rpcChain (web3.js confirmation logic) talking to an offline JSON-RPC
// stand-in backed by LiteSVM, with the websocket pointed at a closed local port (no network).
import type { PGlite } from "@electric-sql/pglite";
import { getTransactionDecoder } from "@solana/kit";
import { Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";
import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); });

/** Offline JSON-RPC node: lands sent transactions in the rig's SVM. A null block height means the node does not answer. */
function stubNode(blockHeight: () => number | null) {
  const lastValid = 1000;
  const answer = (method: string, params: unknown[]): unknown => {
    if (method === "getGenesisHash") return DEVNET_GENESIS_HASH;
    if (method === "getLatestBlockhash") return { context: { slot: 1 }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: lastValid } };
    if (method === "sendTransaction") {
      const raw = new Uint8Array(Buffer.from(params[0] as string, "base64"));
      rig.svm.sendTransaction(getTransactionDecoder().decode(raw));
      rig.svm.expireBlockhash();
      return bs58.encode(Transaction.from(raw).signature as Uint8Array);
    }
    // (setup, added with the round-10 fix: the code reads height and slot together; same height, a current node)
    if (method === "getEpochInfo") {
      const h = blockHeight();
      if (h === null) throw new Error("down");
      return { epoch: 0, slotIndex: 1, slotsInEpoch: 432000, absoluteSlot: 1, blockHeight: h, transactionCount: null };
    }
    if (method === "getBlockHeight") {
      const h = blockHeight();
      if (h === null) throw new Error("down");
      return h;
    }
    if (method === "getSignatureStatuses") return { context: { slot: 1 }, value: [{ slot: 1, confirmations: null, err: null, confirmationStatus: "confirmed" }] };
    throw new Error(`unexpected ${method}`);
  };
  vi.stubGlobal("fetch", async (_url: unknown, init?: { body?: unknown }): Promise<Response> => {
    const req = JSON.parse(String(init?.body));
    const one = (r: { id: number; method: string; params?: unknown[] }) => {
      try {
        return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) };
      } catch {
        return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } };
      }
    };
    return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
  });
}

describe("a grant that landed is never given back", () => {
  it("when the confirmation channel is down and the blockhash window has passed, a transaction that landed is not released for a second mint", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    stubNode(() => 5000);
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    await grantSignup(deps, user);
    await grantSignup(deps, user);
    // the first request minted 50; a second request must never mint another 50
    expect(rig.balance(wallet) ?? BigInt(0)).toBeLessThanOrEqual(BigInt(50_000_000));
  }, 30_000);
});

describe("requests end in bounded time", () => {
  it("when the node stops answering after the send, the request still ends", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    let open = false;
    stubNode(() => (open ? 5000 : null));
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    const started = Date.now();
    const done = grantSignup(deps, user).then(() => true);
    const finished = await Promise.race([done, new Promise<boolean>((r) => setTimeout(() => r(false), 8_000))]);
    open = true; // lets the background poll end
    expect(finished, `still waiting after ${Date.now() - started} ms`).toBe(true);
  }, 30_000);
});
