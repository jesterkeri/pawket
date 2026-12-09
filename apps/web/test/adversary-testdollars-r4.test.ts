// Adversary round 4 against test dollars. Each test states the rule it holds the code to.
// The chain here is the real rpcChain talking to an offline JSON-RPC stand-in backed by LiteSVM (stubNode).
// setup change (r2 marker): the stand-in node now lives in testdollars-env.ts and answers the marker design's
// calls (finalized epoch info and finalized account reads) instead of signature statuses.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcChain } from "../src/lib/testdollars/chain";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet, stubNode } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a grant that landed is never given back", () => {
  it("when the confirmation channel is down and the blockhash window has passed, a transaction that landed is not released for a second mint", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    stubNode(rig, { height: () => 5000 });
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
    stubNode(rig, { height: () => (open ? 5000 : null) });
    // setup change (r2 marker): the grant is final only once the node says so, and this node says nothing, so the request
    // runs until its chain budget ends; the budget is 4 s here instead of the real 40 s
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1", performance.now() + 4_000) };
    const started = Date.now();
    const done = grantSignup(deps, user);
    const finished = await Promise.race([done.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 8_000))]);
    open = true; // lets the background poll end
    expect(finished, `still waiting after ${Date.now() - started} ms`).toBe(true);
    // and it says the truth: not confirmed yet, never "sent"
    expect(await done).toEqual({ ok: false, status: 502, message: MESSAGES.unconfirmed });
  }, 30_000);
});
