// Adversary round 10 against test dollars. Each test states the rule it holds the code to.
// Rewritten for the once-only marker design (r2): the rule (a node that is behind, or answers from a replica that is
// behind, never makes a landed transaction look absent) now concerns the marker read, not signature statuses.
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

describe("a grant that may have minted is never paid twice, whatever the network does", () => {
  it("a marker read answered by a replica that is behind the one that reported the block height does not make a landed transaction look absent", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const owner = new PublicKey(wallet);

    // The first request's transaction really landed but its confirm never reached the database.
    const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
    const first = buildMintTransaction(rig.authority, owner, BigInt(50_000_000), rig.svm.latestBlockhash(), marker, await rig.chain.markerRent());
    rig.svm.sendTransaction(getTransactionDecoder().decode(first.tx.serialize()));
    rig.svm.expireBlockhash();
    const claim = await rig.deps().store.claimSignup(user, wallet, BigInt(50_000_000), first.signature, marker.address.toBase58(), crypto.randomUUID(), 1000);
    expect(claim.outcome).toBe("ok");
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    expect(rig.supply()).toBe(BigInt(50_000_000));

    // A pool of nodes behind one address. The node that answers the block height is current (slot 5150, height 5000, past
    // the first blockhash's last valid height of 1000). The marker read is answered by a replica stuck at slot 120 that
    // has not seen the marker yet, and says so in the context of its own answer.
    let replicaBehind = true;
    stubNode(rig, { height: () => 5000, slot: () => 5150, readSlot: () => (replicaBehind ? 120 : null), finalized: () => !replicaBehind });

    // The person asks again. Their first 50 is on chain, so nothing more may be minted, and the row must not be given back.
    await grantSignup({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user);
    expect(rig.supply(), "a second 50 was minted after the first one landed").toBe(BigInt(50_000_000));
    expect((await db.query("select status from public.test_dollar_grants")).rows).toEqual([{ status: "claimed" }]);

    // Once the replica has caught up, the marker is seen and the grant is confirmed (never given back).
    replicaBehind = false;
    await db.query("update public.test_dollar_grants set checked_at = now() - interval '1 hour'");
    await grantSignup({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user);
    expect((await db.query("select status from public.test_dollar_grants")).rows).toEqual([{ status: "confirmed" }]);
    expect(rig.supply()).toBe(BigInt(50_000_000));
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  }, 60_000);
});
