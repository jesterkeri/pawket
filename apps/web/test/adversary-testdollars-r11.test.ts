// Adversary round 11 against test dollars. Each test states the rule it holds the code to.
// Rewritten for the once-only marker design (r2): a node's transaction history (or lack of it) says nothing any more;
// what a node that keeps no history can still show is the marker account, which lives in the account state.
import type { PGlite } from "@electric-sql/pglite";
import { getTransactionDecoder } from "@solana/kit";
import { PublicKey } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMintTransaction, markerFor, rpcChain } from "../src/lib/testdollars/chain";
import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet, stubNode } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a grant that may have minted is never paid twice, whatever the node's history does", () => {
  it("a node that keeps no transaction history (it would answer 'no trace' for anything older than about 300 slots) does not get a landed transaction given back, and it is confirmed from its marker", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const owner = new PublicKey(wallet);

    // The first request's transaction really landed; its confirm never reached the database.
    const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
    const first = buildMintTransaction(rig.authority, owner, BigInt(50_000_000), rig.svm.latestBlockhash(), marker, await rig.chain.markerRent());
    rig.svm.sendTransaction(getTransactionDecoder().decode(first.tx.serialize()));
    rig.svm.expireBlockhash();
    const claim = await rig.deps().store.claimSignup(user, wallet, BigInt(50_000_000), first.signature, marker.address.toBase58(), crypto.randomUUID(), 1000);
    expect(claim.outcome).toBe("ok");
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    expect(rig.supply()).toBe(BigInt(50_000_000));

    // Five minutes on the cluster is far past 1000 blocks. The node is current and honest, and has no history at all:
    // the stand-in refuses every signature-status call (it answers nothing but what the marker design asks).
    const node = stubNode(rig, { height: () => 5000 });

    // The person asks again. The first 50 is on chain, so nothing may be sent for a second one.
    const again = await grantSignup({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user);
    expect(again.ok).toBe(false);
    expect(rig.supply(), "a second 50 was minted after the first one landed").toBe(BigInt(50_000_000));
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    expect((await db.query("select status from public.test_dollar_grants")).rows).toEqual([{ status: "confirmed" }]);
    expect(node.calls.some((c) => /Signature/.test(c.method))).toBe(false);
  }, 60_000);
});
