// Adversary round 3 against test dollars (commit de818e3). Each test states the rule it holds the code to.
// Real Postgres (PGlite), a real chain (LiteSVM) behind the real rpcChain through an offline JSON-RPC node.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAIN_BUDGET_MS, rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";
import { STORE_BUDGET_MS, storeOver } from "../src/lib/testdollars/store";
import { Rig, addUser, clearDb, freshDb, newWallet, pgRpc, walletAccountOf, walletAccountRead } from "./testdollars-env";

const session = vi.fn();
vi.mock("@/lib/data/shared", () => ({ session: () => session(), UNREACHABLE: "Pawket can't reach its data service right now. Try again in a moment." }));
let makeDeps: (start: number) => unknown = () => null;
vi.mock("@/lib/testdollars/deps", () => ({ defaultDeps: (start: number) => makeDeps(start) }));

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// Spec: "Every request ends within 60 seconds (Vercel's limit) and never throws. The session proxy does not run before
// the test-dollar routes, so their budget starts with the request; the sign-up route checks (and refreshes) the session
// itself, inside that budget."
describe("the sign-up route, with every wait at its worst, still ends inside 60 seconds", () => {
  const slowNode = (ms: number) =>
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      await new Promise((r) => setTimeout(r, ms));
      const req = JSON.parse(String(init?.body));
      const answer = (m: string, p: unknown[]): unknown => {
        if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
        if (m === "getMinimumBalanceForRentExemption") return 897_840;
        if (m === "getLatestBlockhash") return { context: { slot: 100 }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: 250 } };
        if (m === "sendTransaction") return "1".repeat(64);
        if (m === "getEpochInfo") return { epoch: 1, slotIndex: 100, slotsInEpoch: 432000, absoluteSlot: 100, blockHeight: 100, transactionCount: 1 };
        if (m === "getAccountInfo") return walletAccountRead(m, p, 100) ?? { context: { slot: 100 }, value: null };
        throw new Error(`unexpected ${m}`);
      };
      const one = (r: { id: number; method: string; params?: unknown[] }) => {
        try { return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) }; }
        catch { return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } }; }
      };
      return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
    });

  const elapsed = async (run: () => Promise<unknown>): Promise<number> => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const t0 = performance.now();
    let done = false;
    const p = run().finally(() => { done = true; });
    for (let i = 0; i < 800 && !done; i++) await vi.advanceTimersByTimeAsync(250);
    await p;
    return performance.now() - t0;
  };

  it.each([[14_900, 9_900, 7_900], [3_000, 9_900, 7_900], [14_900, 1_000, 0], [8_000, 5_000, 7_900], [14_900, 9_900, 0]])("slow node (%i ms a call), slow database (%i ms), slow sign-in check (%i ms): answered within 60 s", async (nodeMs, dbMs, sessionMs) => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    session.mockImplementation(() => new Promise((r) => setTimeout(() => r({ ok: true, data: { userId: user } }), sessionMs)));
    slowNode(nodeMs);
    makeDeps = (start) => ({
      chain: rpcChain("http://127.0.0.1:1", start + CHAIN_BUDGET_MS),
      // a database that takes 9 s to answer every call, inside its own per-call limit
      store: storeOver(async (fn, args) => {
        // as fetchWithin does for the real store: each call gets at most 10 s, and all end by start + STORE_BUDGET_MS
        const left = Math.min(10_000, start + STORE_BUDGET_MS - performance.now());
        if (left <= 0) throw new Error("out of time");
        await new Promise<void>((resolve, reject) => { setTimeout(resolve, dbMs); setTimeout(() => reject(new Error("timeout")), left); });
        return pgRpc(db)(fn, args);
      }),
      authority: rig.authority,
    });
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const body = JSON.stringify({ wallet: walletAccountOf(wallet) });
    const ms = await elapsed(() => POST(new Request("http://x/api/test-dollars/signup", { method: "POST", body })));
    expect(ms, "the request ran this many milliseconds").toBeLessThanOrEqual(60_000);
  }, 120_000);
});
