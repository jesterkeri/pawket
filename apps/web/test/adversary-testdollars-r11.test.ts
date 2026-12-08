// Adversary round 11 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { getTransactionDecoder } from "@solana/kit";
import { PublicKey, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMintTransaction, rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";
import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a grant that may have minted is never paid twice, whatever the node's history does", () => {
  it("a node that keeps no transaction history (only the recent status cache, about 300 slots) saying 'no trace' for a transaction that landed 5 minutes ago does not get it given back", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const owner = new PublicKey(wallet);

    // The first request's transaction really landed (slot 100); its confirm never reached the database.
    const first = buildMintTransaction(rig.authority, owner, BigInt(50_000_000), rig.svm.latestBlockhash());
    rig.svm.sendTransaction(getTransactionDecoder().decode(first.tx.serialize()));
    rig.svm.expireBlockhash();
    const claim = await rig.deps().store.claimSignup(user, wallet, BigInt(50_000_000), first.signature, crypto.randomUUID(), 1000);
    expect(claim.outcome).toBe("ok");
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    expect(rig.supply()).toBe(BigInt(50_000_000));

    // Five minutes on the cluster is far past 1000 blocks. The RPC node is current (slot 5150, height 5000) and
    // honest, but it runs without transaction history: getSignatureStatuses knows only the last 300 slots,
    // even when searchTransactionHistory is true. Its answer for a signature from slot 100 is a plain null.
    const landedAt = new Map<string, number>([[first.signature, 100]]);
    const NOW = 5150;
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body));
      const answer = (m: string, p: unknown[]): unknown => {
        if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
        if (m === "getLatestBlockhash") return { context: { slot: NOW }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: 5150 } };
        if (m === "getBlockHeight") return 5000;
        if (m === "getSlot") return NOW;
        if (m === "getEpochInfo") return { epoch: 12, slotIndex: NOW, slotsInEpoch: 432000, absoluteSlot: NOW, blockHeight: 5000, transactionCount: 1 };
        if (m === "sendTransaction") {
          const raw = new Uint8Array(Buffer.from(p[0] as string, "base64"));
          const t = Transaction.from(raw);
          rig.svm.sendTransaction(getTransactionDecoder().decode(raw));
          rig.svm.expireBlockhash();
          const sig = bs58.encode(t.signature as Uint8Array);
          landedAt.set(sig, NOW);
          return sig;
        }
        if (m === "getSignatureStatuses") {
          return {
            context: { slot: NOW },
            value: (p[0] as string[]).map((s) => {
              const at = landedAt.get(s);
              return at !== undefined && NOW - at <= 300 ? { slot: at, confirmations: null, err: null, confirmationStatus: "confirmed" } : null;
            }),
          };
        }
        throw new Error(`unexpected ${m}`);
      };
      const one = (r: { id: number; method: string; params?: unknown[] }) => {
        try { return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) }; }
        catch { return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } }; }
      };
      return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
    });

    // The person asks again. The first 50 is on chain, so nothing may be sent for a second one.
    await grantSignup({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user);
    expect(rig.supply(), "a second 50 was minted after the first one landed").toBe(BigInt(50_000_000));
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  }, 60_000);
});
