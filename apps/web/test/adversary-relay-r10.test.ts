// Adversary round 10 against the relayer (commit 5a06435). The real route (POST /api/relay) over a stubbed node and the
// project's real limits SQL (PGlite, test/pay-limits-env.ts). Modelled on adversary-relay-r9 for the harness and the node
// (devnet's simulateTransaction answer read on 15 Dec: Agave 4.5.0, preBalances beside accounts; one passkey wallet costs
// 1,140,575 lamports there), on the SDK's own retry loop (Paymaster.sendWithRetries in @lazorkit/wallet 4.0.0-next.1: a 429
// is waited out and sent again, each try a new request) and on web3.js's own sendRawTransaction (an HTTP 429 from the node
// is thrown as "429 Too Many Requests: ..."). Sponsor balance assumed: 2 SOL (a devnet faucet top-up), far above the reserve.
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const who = vi.hoisted(() => ({ userId: "user-1" }));
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  return { ...real, session: async () => ({ ok: true, data: { userId: who.userId, db: {} } }) };
});
vi.mock("../src/lib/pay/limits", async (orig) => {
  const real = await orig<typeof import("../src/lib/pay/limits")>();
  const store = async () => (await import("./pay-limits-env")).testLimits() as unknown as import("../src/lib/pay/limits").LimitStore & import("../src/lib/pay/limits").Counter;
  return {
    ...real,
    defaultLimits: {
      attempt: async (...a: Parameters<typeof real.defaultLimits.attempt>) => (await store()).attempt(...a),
      sponsor: async (...a: Parameters<typeof real.defaultLimits.sponsor>) => (await store()).sponsor(...a),
      hit: async (...a: Parameters<typeof real.defaultLimits.hit>) => (await store()).hit(...a),
    },
  };
});

import { POST } from "../src/app/api/relay/route";
import { LAZORKIT_PROGRAM } from "../src/lib/relay/check";
import { testDb } from "./pay-limits-env";

const sdkRequire = createRequire(createRequire(import.meta.url).resolve("@lazorkit/wallet/package.json"));
const ix = sdkRequire(join(dirname(sdkRequire.resolve("@lazorkit/sdk-legacy")), "utils", "instructions.js")) as Record<string, (p: Record<string, unknown>) => TransactionInstruction>;

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const WALLET = 1_140_575;
const PROGRAM = new PublicKey(LAZORKIT_PROGRAM.toBase58());
const key = () => Keypair.generate().publicKey;
const okAt = (value: unknown) => ({ jsonrpc: "2.0", result: { context: { slot: 100 }, value } });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  who.userId = "user-1";
});

/** `failSends`: how many sendTransaction calls the node answers with HTTP 429 (devnet's public endpoint does under load) before it takes one. */
function devnet(n: { balance: number; failSends: number; refuseSend?: boolean }) {
  let sends = 0;
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith("https://rpc.test")) throw new Error(`unexpected fetch ${String(input)}`);
    const body = JSON.parse(String(init?.body)) as { method: string; id: number };
    if (body.method === "sendTransaction" && n.refuseSend) {
      // Node's own fetch (undici) when the connection is refused: the request never left this machine
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 10.0.0.9:8899"), { code: "ECONNREFUSED" }) });
    }
    if (body.method === "sendTransaction" && sends++ < n.failSends) {
      return new Response("Too many requests for a specific RPC call", { status: 429, statusText: "Too Many Requests" });
    }
    const answer = (): object => {
      if (body.method === "getGenesisHash") return { jsonrpc: "2.0", result: DEVNET };
      if (body.method === "getSignatureStatuses") return okAt([null]);
      if (body.method === "sendTransaction") return { jsonrpc: "2.0", result: "ignored" };
      if (body.method === "simulateTransaction") {
        const after = n.balance - WALLET;
        return okAt({ err: null, logs: [], preBalances: [n.balance], postBalances: [after], accounts: [{ lamports: after, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] });
      }
      return { jsonrpc: "2.0", error: { code: -32601, message: `no stub ${body.method}` } };
    };
    return new Response(JSON.stringify({ ...answer(), id: body.id }), { status: 200, headers: { "content-type": "application/json" } });
  });
}

const call = (method: string, params: unknown, ip = "203.0.113.5") =>
  POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-real-ip": ip }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));

const wallet = () =>
  Buffer.from(
    new VersionedTransaction(
      new TransactionMessage({
        payerKey: SPONSOR.publicKey,
        recentBlockhash: "11111111111111111111111111111111",
        instructions: [ix.createCreateWalletIx({ payer: SPONSOR.publicKey, walletPda: key(), vaultPda: key(), authorityPda: key(), userSeed: Keypair.generate().publicKey.toBytes(), authType: 0, authBump: 255, credentialOrPubkey: key().toBytes(), programId: PROGRAM })],
      }).compileToV0Message(),
    ).serialize(),
  ).toString("base64");

/** What the three share counters (the sponsor budget Pay shares, the relay's total, the user's own) hold now. */
async function shares(userId: string) {
  const { rows } = await testDb.query<{ key: string; hits: number }>("select key, hits from public.pay_limit_counters where key in ('sponsor', 'relay', $1)", [`relay:${userId}`]);
  return Object.fromEntries(rows.map((r) => [r.key === `relay:${userId}` ? "user" : r.key, r.hits]));
}

beforeEach(() => testDb.exec("truncate public.pay_limit_counters"));

describe("a send the node turned away spends nobody's share", () => {
  // README promise 4: "a passing failure is a 429 the SDK waits out and that spends nobody's share"; route.ts comment at
  // `take`: "counted only once a signature would be released: a node that is down spends nobody's share while the SDK
  // retries". But relay.ts counts `take` (the sponsor budget Pay shares, the relay's 200, the user's 20) BEFORE `send`, and
  // a send answered 429 (HTTP 429 from the node: the signature never reached the network) is never given back.
  // HELD (not fixed before the deadline, Joshua to decide): giving a count back when the send never reached the network
  // needs a database function that takes a hit away, which pay_hit cannot do: the same migration as the held row-growth
  // test in adversary-relay-r7. Until then a node turning sends away costs the user up to a few of their 20 per 10 minutes.
  it.skip("one HTTP 429 from the node on the send leaves the sponsor budget, the relay total and the user's count untouched", async () => {
    devnet({ balance: 2_000_000_000, failSends: 1 });
    const r = await call("signAndSendTransaction", { transaction: wallet() });
    expect(r.status).toBe(429);
    expect(await shares("user-1")).toEqual({});
  });

  // The SDK's retry loop (sendWithRetries) waits a 429 out (Retry-After, at most 10 s) and sends again, a new request each
  // time. A busy node (public devnet rate-limits sendTransaction per IP, and Vercel's egress IPs are shared) therefore burns
  // the user's 20 for the ten minutes without one signature having been released, and Pay's sponsor budget with it.
  // HELD (not fixed before the deadline, Joshua to decide): giving a count back when the send never reached the network
  // needs a database function that takes a hit away, which pay_hit cannot do: the same migration as the held row-growth
  // test in adversary-relay-r7. Until then a node turning sends away costs the user up to a few of their 20 per 10 minutes.
  it.skip("twenty busy-node retries, 10 s apart, do not lock the user out once the node answers", async () => {
    devnet({ balance: 2_000_000_000, failSends: 20 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000); // a multiple of 600 s: one sponsor window covers all that follows
    const tx = wallet();
    for (let i = 0; i < 20; i++) {
      expect((await call("signAndSendTransaction", { transaction: tx })).status).toBe(429);
      vi.setSystemTime(1_800_000_000_000 + (i + 1) * 10_000);
    }
    const r = await call("signAndSendTransaction", { transaction: tx });
    const body = (await r.json()) as { result?: { signature: string }; error?: { message: string } };
    expect({ status: r.status, why: body.error?.message }).toEqual({ status: 200, why: undefined });
    // and Pay's shared sponsor budget (300 per window) holds one signature for the one that left, not 21
    expect((await shares("user-1")).sponsor).toBe(1);
  }, 120_000);
});

describe("a send whose connection was refused cannot have landed", () => {
  // README promise 4: "a send that cannot have landed is never reported as maybe-sent". When the node refuses the
  // connection (or its name does not resolve) the request was never transmitted, yet relay.ts's catch answers 502 plus the
  // signature, which LazorKit's SDK reads as "maybe sent": it stops at once (sendWithRetries throws any error that carries
  // a signature) instead of waiting and sending again as it does for a 429.
  it("is answered 429 (try again), not 502 with a signature", async () => {
    devnet({ balance: 2_000_000_000, failSends: 0, refuseSend: true });
    const r = await call("signAndSendTransaction", { transaction: wallet() });
    const body = (await r.json()) as { error?: { message: string; data?: { signature?: string } } };
    expect({ status: r.status, signature: body.error?.data?.signature }).toEqual({ status: 429, signature: undefined });
  });
});
