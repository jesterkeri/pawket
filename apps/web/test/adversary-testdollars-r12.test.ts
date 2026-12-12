// Adversary round 12 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, grantSignupFor } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("requests end in bounded time", () => {
  // Spec (brief, "What a win looks like"): "A route that throws, hangs past 60 seconds, or makes unbounded calls."
  // The node here is slow but answers every request inside the 15 s per-request deadline (14 s each) and never
  // confirms the transaction. Nothing in the grant puts one budget over the whole request, so the waits add up.
  const SLOW_MS = 14_000;
  const slowNode = () => {
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      await new Promise((r) => setTimeout(r, SLOW_MS));
      const req = JSON.parse(String(init?.body));
      const answer = (m: string, p: unknown[]): unknown => {
        if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
        if (m === "getLatestBlockhash") return { context: { slot: 100 }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: 250 } };
        if (m === "sendTransaction") return "1".repeat(64);
        if (m === "getSignatureStatuses") return { context: { slot: 100 }, value: (p[0] as string[]).map(() => null) };
        if (m === "getEpochInfo") return { epoch: 1, slotIndex: 100, slotsInEpoch: 432000, absoluteSlot: 100, blockHeight: 100, transactionCount: 1 };
        throw new Error(`unexpected ${m}`);
      };
      const one = (r: { id: number; method: string; params?: unknown[] }) => {
        try { return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) }; }
        catch { return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } }; }
      };
      return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
    });
  };

  const elapsed = async (run: () => Promise<unknown>): Promise<number> => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const t0 = Date.now();
    let done = false;
    const p = run().finally(() => { done = true; });
    for (let i = 0; i < 400 && !done; i++) await vi.advanceTimersByTimeAsync(500);
    await p;
    return Date.now() - t0;
  };

  it("the sign-up grant answers within 60 seconds against a slow node", async () => {
    const user = await addUser(db, newWallet());
    slowNode();
    const ms = await elapsed(() => grantSignupFor({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user));
    expect(ms, "the request ran this many milliseconds").toBeLessThanOrEqual(60_000);
  }, 60_000);

  it("the pay-page grant answers within 60 seconds against a slow node", async () => {
    const invoice = await addInvoice(db, { total: "10" });
    slowNode();
    const ms = await elapsed(() => grantForInvoice({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, invoice, newWallet()));
    expect(ms, "the request ran this many milliseconds").toBeLessThanOrEqual(60_000);
  }, 60_000);

  it("a node that answers 429 after 14 seconds does not hold the sign-up grant past 60 seconds (web3.js retries each call 5 times, each attempt with its own 15 s deadline)", async () => {
    const user = await addUser(db, newWallet());
    vi.stubGlobal("fetch", async (): Promise<Response> => {
      await new Promise((r) => setTimeout(r, SLOW_MS));
      return new Response("slow down", { status: 429 });
    });
    const ms = await elapsed(() => grantSignupFor({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user));
    expect(ms, "the request ran this many milliseconds").toBeLessThanOrEqual(60_000);
  }, 60_000);
});
