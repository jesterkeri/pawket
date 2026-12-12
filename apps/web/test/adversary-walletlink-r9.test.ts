// Adversary, wallet link and test dollars round 9 (commit b613953). Same rig as testdollars-env.ts: PGlite with the project's
// migrations, LiteSVM for the transactions, and Pawket's own rpcChain over a stub JSON-RPC node. Spec:
// src/lib/testdollars/AGENTS.md ("Every answer is plain words that are true for the person's real situation") and
// src/lib/walletlink/AGENTS.md ("Every refusal is plain English that is true for the person's situation ... (whatever a node
// answers, lagging nodes included)"). The wallet link already treats an account the node does not show as a busy answer
// (adversary-walletlink-r8); the sign-up grant's own read of the same wallet account does not.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcChain } from "../src/lib/testdollars/chain";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addUser, clearDb, freshDb, newWallet, stubNode, grantSignupFor, walletAccountOf } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => {
  db = await freshDb();
}, 60_000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await clearDb(db);
  rig = new Rig(db);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const grants = async () => (await db.query("select * from public.test_dollar_grants")).rows;

describe("a sign-up grant for a linked wallet whose account the node does not show yet", () => {
  it("is not told its wallet is no Pawket passkey wallet (the link proved it on chain; waiting fixes it), nothing is reserved", async () => {
    const wallet = newWallet();
    const account = walletAccountOf(wallet)!;
    const user = await addUser(db, wallet); // linked, as the server's link writes it after the on-chain proof
    stubNode(rig);
    const healthy = globalThis.fetch;
    let lagging = true;
    // a replica a slot behind the one that proved the wallet: it answers "no such account" for the wallet account only
    vi.stubGlobal("fetch", async (u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      if (lagging && req.method === "getAccountInfo" && req.params[0] === account) {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { context: { slot: 1 }, value: null } }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return healthy(u as never, init as never);
    });
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    const first = await grantSignupFor(deps, user);
    const reservedAfterFirst = (await grants()).length;
    // control: the same node, once it has caught up, grants to the same linked wallet (so nothing was wrong with the wallet)
    lagging = false;
    const again = await grantSignupFor({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user);
    expect(again).toMatchObject({ ok: true });
    // the first answer: nothing about the wallet is known to be wrong, so it must not say it is not a passkey wallet
    expect(first.ok).toBe(false);
    expect(first).not.toMatchObject({ message: MESSAGES.notPasskeyWallet });
    expect(reservedAfterFirst).toBe(0);
  });
});
