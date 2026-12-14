// Adversary round 9 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { getTransactionDecoder } from "@solana/kit";
import { Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";

import { Rig, addUser, clearDb, freshDb, newWallet, grantSignupFor, walletAccountRead } from "./testdollars-env";

vi.mock("@/lib/data/shared", () => ({ session: async () => ({ ok: false, reason: "x" }) }));
let injected: unknown = null;
vi.mock("@/lib/testdollars/deps", () => ({ defaultDeps: () => injected }));

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); injected = rig.deps(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("requests end in bounded time and answer in words", () => {
  it("a client that sends the headers of a pay-page request and then stalls the body does not hold the request open forever", async () => {
    const { POST } = await import("../src/app/api/test-dollars/pay/route");
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new TextEncoder().encode('{"invoiceId":')); } }); // never closes
    const req = new Request("http://x/api/test-dollars/pay", { method: "POST", body, duplex: "half" } as RequestInit);
    const done = POST(req).then(() => true);
    const finished = await Promise.race([done, new Promise<boolean>((r) => setTimeout(() => r(false), 5_000))]);
    expect(finished, "still waiting for the body after 5 s").toBe(true);
  }, 20_000);
});

describe("a grant that may have minted is never paid twice, whatever the node answers", () => {
  it("a node that answers the status lookup with an empty list (success, wrong body) does not make a landed transaction look untraced", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const raws: Uint8Array[] = [];
    let honest = true;
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body));
      const answer = (m: string, p: unknown[]): unknown => {
        if (walletAccountRead(m, p)) return walletAccountRead(m, p); // CHANGED (Codex deposit r1 P1): the wallet account exists
        if (m === "getMinimumBalanceForRentExemption") return Number(rig.svm.minimumBalanceForRentExemption(BigInt(1))); // CHANGED (Codex deposit r1 P2): a node gives the rent; an error is no quote
        if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
        if (m === "getLatestBlockhash") {
          const blockhash = rig.svm.latestBlockhash();
          return { context: { slot: 1 }, value: { blockhash, lastValidBlockHeight: 1000 } };
        }
        if (m === "sendTransaction") {
          const raw = new Uint8Array(Buffer.from(p[0] as string, "base64"));
          raws.push(raw);
          rig.svm.sendTransaction(getTransactionDecoder().decode(raw)); // it really lands
          rig.svm.expireBlockhash();
          return bs58.encode(Transaction.from(raw).signature as Uint8Array);
        }
        // (setup, added with the round-10 fix: the code reads height and slot together; same height, a current node)
        if (m === "getEpochInfo") return { epoch: 0, slotIndex: 1, slotsInEpoch: 432000, absoluteSlot: 1, blockHeight: honest ? 100 : 5000, transactionCount: null };
        if (m === "getBlockHeight") return honest ? 100 : 5000; // past the last valid height after the first request
        if (m === "getSignatureStatuses") {
          // first request: the node has no status yet (lag). Later: success with an empty list.
          if (honest) return { context: { slot: 1 }, value: (p[0] as string[]).map(() => null) };
          return { context: { slot: 1 }, value: [] };
        }
        throw new Error(`unexpected ${m}`);
      };
      const one = (r: { id: number; method: string; params?: unknown[] }) => {
        try { return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) }; }
        catch { return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } }; }
      };
      return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
    });
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    expect((await grantSignupFor(deps, user)).ok).toBe(false); // sent and landed, but could not be confirmed
    expect(raws.length).toBe(1);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    honest = false;
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    await grantSignupFor(deps, user);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    expect(raws.length).toBe(1);
  }, 90_000);
});
