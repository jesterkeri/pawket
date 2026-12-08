// The sweep gives a stale reservation back only on proof: a current node, that keeps history, with no trace of it.
import type { PGlite } from "@electric-sql/pglite";
import { getTransactionDecoder } from "@solana/kit";
import { PublicKey, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMintTransaction, rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH, HISTORY_CANARY } from "../src/lib/testdollars/config";
import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("sweep with a node that keeps history", () => {
  for (const keeps of [true, false]) {
    it(keeps ? "gives back a reservation whose transaction never landed, then grants again" : "keeps it when the node cannot show it keeps history", async () => {
      const wallet = newWallet();
      const user = await addUser(db, wallet);
      const owner = new PublicKey(wallet);
      // Built and reserved, never sent: it can never land once its blockhash is past.
      const lost = buildMintTransaction(rig.authority, owner, BigInt(50_000_000), rig.svm.latestBlockhash());
      const claim = await rig.deps().store.claimSignup(user, wallet, BigInt(50_000_000), lost.signature, crypto.randomUUID(), 1000);
      expect(claim.outcome).toBe("ok");
      await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
      const NOW = 5150;
      const landed = new Set<string>();
      vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
        const req = JSON.parse(String(init?.body));
        const answer = (m: string, p: unknown[]): unknown => {
          if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
          if (m === "getLatestBlockhash") return { context: { slot: NOW }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: 5150 } };
          if (m === "getEpochInfo") return { epoch: 12, slotIndex: NOW, slotsInEpoch: 432000, absoluteSlot: NOW, blockHeight: 5000, transactionCount: 1 };
          if (m === "sendTransaction") {
            const raw = new Uint8Array(Buffer.from(p[0] as string, "base64"));
            rig.svm.sendTransaction(getTransactionDecoder().decode(raw));
            rig.svm.expireBlockhash();
            const sig = bs58.encode(Transaction.from(raw).signature as Uint8Array);
            landed.add(sig);
            return sig;
          }
          if (m === "getSignatureStatuses") {
            return {
              context: { slot: NOW },
              value: (p[0] as string[]).map((s) =>
                landed.has(s) || (keeps && s === HISTORY_CANARY) ? { slot: 1, confirmations: null, err: null, confirmationStatus: "finalized" } : null,
              ),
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
      await grantSignup({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user);
      expect(rig.supply()).toBe(keeps ? BigInt(50_000_000) : BigInt(0));
    }, 60_000);
  }
});
