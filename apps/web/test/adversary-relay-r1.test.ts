// Adversary round 1 against the relayer (commit 1084824). Real LazorKit Paymaster client (SDK 4.0.0-next.1) talking to
// the real route over a stubbed network: no real RPC, no real database.
import { readFileSync } from "node:fs";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const takes: [number, [string, number][]][] = [];
let signedIn: "ok" | "out" | "unreachable" = "ok";
let currentUser = "user-1";
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  return {
    ...real,
    session: async () => (signedIn === "ok" ? { ok: true, data: { userId: currentUser, db: {} } } : { ok: false, reason: signedIn === "out" ? real.SIGNED_OUT : real.UNREACHABLE }),
  };
});
vi.mock("../src/lib/pay/limits", () => ({
// CHANGED (harness, Codex relay r1): the relay counts requests through its own counter (hit) and asks whether a resend already landed
  defaultLimits: { sponsor: vi.fn(async (max: number, _w: number, keys: [string, number][]) => (takes.push([max, keys]), { ok: true as const })), attempt: async () => ({ ok: true }), hit: async () => ({ ok: true }) },
}));

import { POST } from "../src/app/api/relay/route";
import { defaultLimits } from "../src/lib/pay/limits";
import { Paymaster } from "@lazorkit/wallet/core";

const fx = JSON.parse(readFileSync(new URL("./fixtures/relay/create-execute.json", import.meta.url), "utf8")) as { tx: string };
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

type Rpc = Record<string, (params: unknown[]) => unknown>;
const ok = (value: unknown) => ({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value } });
let rpcCalls: string[] = [];
function stubNetwork(rpc: Rpc, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) {
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  rpcCalls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://rpc.test")) {
      const body = JSON.parse(String(init?.body)) as { method: string; params: unknown[]; id: number };
      rpcCalls.push(body.method);
      const h = rpc[body.method];
      if (!h) return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: `no stub ${body.method}` } }), { status: 200 });
      const out = h(body.params);
      if (out instanceof Response) return out;
      return new Response(JSON.stringify({ ...(out as object), id: body.id }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.endsWith("/api/relay")) return POST(new Request(url, { method: "POST", headers, body: String(init?.body) }));
    throw new Error(`unexpected fetch ${url}`);
  });
}
afterEach(() => { vi.mocked(defaultLimits.sponsor).mockImplementation(async (max, _w, keys) => (takes.push([max, keys]), { ok: true as const })); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); takes.length = 0; signedIn = "ok"; });

// CHANGED (harness, adversary r3): a node answers its own pre- and post-transaction balances, as devnet's does
const goodSim = { err: null, logs: [], preBalances: [2_000_000_000], postBalances: [2_000_000_000 - 978_200], accounts: [{ lamports: 2_000_000_000 - 978_200, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] };
const baseRpc = (over: Rpc = {}): Rpc => ({
  getGenesisHash: () => ({ jsonrpc: "2.0", result: DEVNET }),
  getBalance: () => ok(2_000_000_000),
  getLatestBlockhash: () => ok({ blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 100 }),
  simulateTransaction: () => ok(goodSim),
  sendTransaction: () => ({ jsonrpc: "2.0", result: "ignored" }),
  getSignatureStatuses: () => ({ jsonrpc: "2.0", result: { context: { slot: 1 }, value: [null] } }), // CHANGED (harness, Codex relay r1): the relay counts requests through its own counter (hit) and asks whether a resend already landed
  ...over,
});
const call = (method: string, params: unknown) => POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));

describe("controls", () => {
  it("the real SDK paymaster signs and sends one transaction through the route, counted once", async () => {
    stubNetwork(baseRpc());
    const pm = new Paymaster({ paymasterUrl: "https://pawket.test/api/relay" });
    const sig = await pm.signAndSendVersionedTransaction(VersionedTransaction.deserialize(Buffer.from(fx.tx, "base64")), 3, 1);
    expect(sig).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
    expect(takes).toHaveLength(1);
  });
});

const txOf = () => VersionedTransaction.deserialize(Buffer.from(fx.tx, "base64"));

/** A limit store with the database function's behaviour (supabase/migrations/20261209110000_pay_limits_r2.sql
 *  pay_take_sponsor): all keys must have room, then all are counted together; a window lasts 10 minutes. */
function realLimits() {
  const hits = new Map<string, number>();
  return async (max: number, _w: number, keys: [string, number][]) => {
    const all: [string, number][] = [["sponsor", max], ...keys];
    if (all.some(([k, m]) => (hits.get(k) ?? 0) >= m)) return { ok: false as const, retryAfterSec: 600 };
    for (const [k] of all) hits.set(k, (hits.get(k) ?? 0) + 1);
    return { ok: true as const };
  };
}

/** Runs the SDK's own waits (it sleeps between retries) on fake time until the send is decided. */
async function settle(send: Promise<string>): Promise<string> {
  let done: string | undefined;
  void send.then(() => (done = "sent"), (e: Error) => (done = `failed: ${e.message}`));
  for (let i = 0; i < 200 && !done; i++) await vi.advanceTimersByTimeAsync(1000);
  return done ?? "failed: never settled";
}

describe("a node that does not answer must not eat the relay's allowance", () => {
  // lib/relay/relay.ts: "Each signature counts against the sponsor budget plus a per-user and an overall relay limit";
  // RELAY_ALL_MAX: everyone's signatures in one sponsor window (10 minutes). A request answered "network busy" released
  // and sent nothing, yet it was counted; LazorKit's SDK retries a 429 with no Retry-After about every 10 s for 60 s.
  it("a few minutes of a rate-limiting node, one wallet setup each for 23 people, must not lock a 24th person out", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const limit = realLimits();
      vi.mocked(defaultLimits.sponsor).mockImplementation(async (...a) => limit(...a));
      let down = true;
      stubNetwork(baseRpc({ simulateTransaction: () => (down ? new Response("rate limited", { status: 429 }) : ok(goodSim)) }));
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "info").mockImplementation(() => {});
      const pm = new Paymaster({ paymasterUrl: "https://pawket.test/api/relay" });
      for (let u = 0; u < 23; u++) {
        currentUser = `user-${u}`;
        expect(await settle(pm.signAndSendVersionedTransaction(txOf()))).toMatch(/^failed/);
      }
      // the node answers again; nobody got a signature so far
      down = false;
      currentUser = "user-late";
      expect(await settle(pm.signAndSendVersionedTransaction(txOf()))).toBe("sent");
    } finally {
      vi.useRealTimers();
    }
  }, 60000);
});

describe("the relayer answers only Pawket's own pages", () => {
  // Task spec: "answers only Pawket's own pages (same-origin)". The repo's own rule for a browser-facing route that
  // spends money (api/demo-account/route.ts fromOwnPage): Sec-Fetch-Site must be "same-origin", and a browser that does
  // not send it must send an Origin equal to the request's own origin; no sign of where it came from is refused.
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "signAndSendTransaction", params: { transaction: fx.tx } });
  const post = (headers: Record<string, string>) => POST(new Request("https://pawket.test/api/relay", { method: "POST", headers, body }));

  it("control: a request from another site that sends Sec-Fetch-Site is refused", async () => {
    stubNetwork(baseRpc());
    expect((await post({ "sec-fetch-site": "cross-site", origin: "https://evil.example" })).status).toBe(403);
  });

  it("a browser too old to send Sec-Fetch-Site, on another site's page (foreign Origin), is refused", async () => {
    stubNetwork(baseRpc());
    const r = await post({ origin: "https://evil.example" });
    expect({ status: r.status, signed: takes.length, rpc: rpcCalls.filter((m) => m !== "getGenesisHash") }).toEqual({ status: 403, signed: 0, rpc: [] });
  });
});
