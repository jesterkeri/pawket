// Adversary round 10 against test dollars. Each test states the rule it holds the code to.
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

describe("a grant that may have minted is never paid twice, whatever the network does", () => {
  it("a status answer from a replica that is behind the one that reported the block height does not make a landed transaction look untraced", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const owner = new PublicKey(wallet);

    // The first request's transaction really landed (slot 130) but its confirm never reached the database.
    const first = buildMintTransaction(rig.authority, owner, BigInt(50_000_000), rig.svm.latestBlockhash());
    rig.svm.sendTransaction(getTransactionDecoder().decode(first.tx.serialize()));
    rig.svm.expireBlockhash();
    const landedAt = new Map<string, number>([[first.signature, 130]]);
    const claim = await rig.deps().store.claimSignup(user, wallet, BigInt(50_000_000), first.signature, crypto.randomUUID(), 1000);
    expect(claim.outcome).toBe("ok");
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    expect(rig.supply()).toBe(BigInt(50_000_000));

    // A pool of nodes behind one address. The node that answers for the block height and the slot is current
    // (slot 5150, height 5000, past the first blockhash's last valid height of 1000). The first status lookup
    // is answered by a replica stuck at slot 120, which was behind when the transaction landed at slot 130,
    // so it honestly has no trace of it and says so in the context of its own answer.
    let statusCalls = 0;
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body));
      const answer = (m: string, p: unknown[]): unknown => {
        if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
        if (m === "getLatestBlockhash") return { context: { slot: 5150 }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: 5150 } };
        if (m === "getBlockHeight") return 5000;
        if (m === "getSlot") return 5150;
        if (m === "getEpochInfo") return { epoch: 12, slotIndex: 5150, slotsInEpoch: 432000, absoluteSlot: 5150, blockHeight: 5000, transactionCount: 1 };
        if (m === "sendTransaction") {
          const raw = new Uint8Array(Buffer.from(p[0] as string, "base64"));
          const sig = bs58.encode(Transaction.from(raw).signature as Uint8Array);
          rig.svm.sendTransaction(getTransactionDecoder().decode(raw));
          rig.svm.expireBlockhash();
          landedAt.set(sig, 5100);
          return sig;
        }
        if (m === "getSignatureStatuses") {
          const sigs = p[0] as string[];
          const slot = ++statusCalls === 1 ? 120 : 5150;
          return {
            context: { slot },
            value: sigs.map((s) => {
              const at = landedAt.get(s);
              return at !== undefined && at <= slot ? { slot: at, confirmations: null, err: null, confirmationStatus: "confirmed" } : null;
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

    // The person asks again. Their first 50 is on chain, so nothing more may be minted.
    await grantSignup({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user);
    expect(rig.supply(), "a second 50 was minted after the first one landed").toBe(BigInt(50_000_000));
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  }, 60_000);
});
