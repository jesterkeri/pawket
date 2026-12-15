// Adversary round 5 against the relayer (commit 2d4c31a). The real route (POST /api/relay) over a stubbed network and
// database, as in adversary-relay-r1 and r3. The node stubs answer as devnet's does (Agave 4.5.0, read on 15 Dec with
// getBlock + simulateTransaction): a transaction that already landed simulates to err "AlreadyProcessed" with
// accounts null; preBalances come with every simulation; a sponsor's balance drops only when a sent transaction lands.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterEach, describe, expect, it, vi } from "vitest";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const hits = vi.hoisted(() => new Map<string, number>());
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  return { ...real, session: async () => ({ ok: true, data: { userId: "user-1", db: {} } }) };
});
vi.mock("../src/lib/pay/limits", () => ({
  defaultLimits: { sponsor: vi.fn(async () => ({ ok: true as const })), attempt: vi.fn(async () => ({ ok: true as const })), // CHANGED (harness, r5 fix): counts as pay_hit does (one row per key, a refused hit adds nothing), since the reserve now
  // counts recent sends through it
  hit: vi.fn(async (key: string, max: number) => {
    const n = hits.get(key) ?? 0;
    if (n >= max) return { ok: false as const, retryAfterSec: 60 };
    hits.set(key, n + 1);
    return { ok: true as const };
  }) },
}));

import { POST } from "../src/app/api/relay/route";
import { LAZORKIT_PROGRAM } from "../src/lib/relay/check";
import { RELAY_RESERVE_LAMPORTS } from "../src/lib/relay/relay";
import { Paymaster } from "@lazorkit/wallet/core";

const sdkRequire = createRequire(createRequire(import.meta.url).resolve("@lazorkit/wallet/package.json"));
const ix = sdkRequire(join(dirname(sdkRequire.resolve("@lazorkit/sdk-legacy")), "utils", "instructions.js")) as Record<string, (p: Record<string, unknown>) => TransactionInstruction>;
const fx = JSON.parse(readFileSync(new URL("./fixtures/relay/create-execute.json", import.meta.url), "utf8")) as { tx: string };

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
// one passkey wallet's cost to a payer: devnet simulation, 15 Dec (wallet 350,200 + authority 785,375 + fee 5,000)
const WALLET = 1_140_575;
const PROGRAM = new PublicKey(LAZORKIT_PROGRAM.toBase58());
const key = () => Keypair.generate().publicKey;
const okAt = (value: unknown) => ({ jsonrpc: "2.0", result: { context: { slot: 100 }, value } });

afterEach(() => {
  hits.clear(); // CHANGED (harness, r5 fix): each test starts a fresh window
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Node = {
  /** The sponsor's confirmed balance, as a simulation reads it. */
  balance: number;
  /** Lamports a simulated wallet creation takes from it. */
  cost: number;
  /** What the sent transactions will cost once they land (a send returns before it lands). */
  inFlight: number;
  sent: number;
  /** Signatures the node already has (landed). */
  known: Set<string>;
  /** Signatures `getSignatureStatuses` does not yet show although a simulation already knows them (a load-balanced endpoint). */
  hiddenFromStatus: Set<string>;
  /** The node answers every sendTransaction with HTTP 429 (a public endpoint under load), so nothing reaches the network. */
  rateLimitSends?: boolean;
};

function devnet(n: Node) {
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/relay")) return POST(new Request(url, { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: String(init?.body) }));
    if (!url.startsWith("https://rpc.test")) throw new Error(`unexpected fetch ${url}`);
    const body = JSON.parse(String(init?.body)) as { method: string; params: unknown[]; id: number };
    if (body.method === "sendTransaction" && n.rateLimitSends) return new Response("Too many requests from your IP", { status: 429, headers: { "retry-after": "10" } });
    const answer = (): object => {
      if (body.method === "getGenesisHash") return { jsonrpc: "2.0", result: DEVNET };
      if (body.method === "getSignatureStatuses") {
        const sigs = body.params[0] as string[];
        return okAt(sigs.map((s) => (n.known.has(s) && !n.hiddenFromStatus.has(s) ? { slot: 99, confirmations: null, err: null, confirmationStatus: "confirmed" } : null)));
      }
      if (body.method === "simulateTransaction") {
        const tx = VersionedTransaction.deserialize(Buffer.from(String(body.params[0]), "base64"));
        if (n.known.has(bs58.encode(tx.signatures[0]!))) {
          return okAt({ err: "AlreadyProcessed", logs: [], accounts: null, preBalances: [n.balance], postBalances: [n.balance], unitsConsumed: 0 });
        }
        const after = n.balance - n.cost;
        return okAt({ err: null, logs: [], preBalances: [n.balance], postBalances: [after], accounts: [{ lamports: after, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] });
      }
      if (body.method === "sendTransaction") {
        n.sent++;
        n.inFlight += n.cost;
        return { jsonrpc: "2.0", result: "ignored" };
      }
      return { jsonrpc: "2.0", error: { code: -32601, message: `no stub ${body.method}` } };
    };
    return new Response(JSON.stringify({ ...answer(), id: body.id }), { status: 200, headers: { "content-type": "application/json" } });
  });
}

const rpcCall = (method: string, params: unknown) =>
  POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));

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

describe("the reserve for the pay routes' fees", () => {
  // relay.ts RELAY_RESERVE_LAMPORTS: "the relay signs nothing that would leave it less"; the promise: one transaction
  // "never leaves it under the reserve kept for the pay routes' fees". The reserve is checked against the balance a
  // simulation reads, which does not yet show the transactions the relay sent a moment ago and that have not landed.

  it("control: with room for exactly one wallet above the reserve, the first creation is sent and a second one after it landed is refused", async () => {
    const n: Node = { balance: RELAY_RESERVE_LAMPORTS + WALLET, cost: WALLET, inFlight: 0, sent: 0, known: new Set(), hiddenFromStatus: new Set() };
    devnet(n);
    const first = await rpcCall("signAndSendTransaction", { transaction: wallet() });
    expect(first.status).toBe(200);
    n.balance -= n.inFlight; // it landed
    n.inFlight = 0;
    const second = await rpcCall("signAndSendTransaction", { transaction: wallet() });
    expect(second.status).toBe(400);
    expect(n.sent).toBe(1);
  });

  it("wallet creations sent one after another, before the first lands, never take the sponsor under the reserve", async () => {
    const n: Node = { balance: RELAY_RESERVE_LAMPORTS + WALLET, cost: WALLET, inFlight: 0, sent: 0, known: new Set(), hiddenFromStatus: new Set() };
    devnet(n);
    // five different people (or one, a request after another: a creation answers as soon as it is sent) within a second
    for (let i = 0; i < 5; i++) await rpcCall("signAndSendTransaction", { transaction: wallet() });
    const afterAllLanded = n.balance - n.inFlight;
    expect({ sent: n.sent, underReserveBy: Math.max(0, RELAY_RESERVE_LAMPORTS - afterAllLanded) }).toEqual({ sent: 1, underReserveBy: 0 });
  });
});

describe("a lost reply's resend", () => {
  // relay.ts: "the same bytes again (the SDK retries a send whose answer it lost) ... answered with it, counted and sent
  // once"; the promise: "a lost reply's resend answered with the original signature without counting or sending again".
  // SDK 4.0.0-next.1 Paymaster.sendWithRetries: an "AlreadyProcessed" refusal is thrown at once as maybe sent, with no
  // signature (it has none to check); only a 200 with a signature, or an error whose data.signature is set, is understood.
  // Behind a load-balanced endpoint (the SDK's README), the node that answers getSignatureStatuses can be a moment behind
  // the one that answers simulateTransaction, so the first send has landed for one and not yet for the other.

  const expected = () => {
    const t = VersionedTransaction.deserialize(Buffer.from(fx.tx, "base64"));
    t.sign([SPONSOR]);
    return bs58.encode(t.signatures[0]!);
  };

  it("a resend of bytes that landed, seen as landed by the simulation only, is answered with the first send's signature", async () => {
    const sig = expected();
    const n: Node = { balance: 2_000_000_000, cost: WALLET, inFlight: 0, sent: 0, known: new Set([sig]), hiddenFromStatus: new Set([sig]) };
    devnet(n);
    const pm = new Paymaster({ paymasterUrl: "https://pawket.test/api/relay" });
    const out = await pm.signAndSendVersionedTransaction(VersionedTransaction.deserialize(Buffer.from(fx.tx, "base64")), 3, 1).then(
      (s) => ({ signature: s }),
      (e: Error & { maybeSent?: boolean; signature?: string }) => ({ error: e.message, maybeSent: e.maybeSent, signature: e.signature }),
    );
    expect({ out, sent: n.sent }).toEqual({ out: { signature: sig }, sent: 0 });
  });
});

describe("a send the node refused with HTTP 429", () => {
  // relay.ts: "it may have reached the network: the signature lets the wallet check before sending again" is the answer
  // for a send that may have landed. An HTTP 429 from the endpoint is a definite "not accepted" (web3.js is built here with
  // disableRetryOnRateLimit), and LazorKit's SDK waits out a 429 from the paymaster and sends again (Te: "rate-limited");
  // a 502 with a signature ends the send at once as maybe sent.

  it("is answered 429 (try again), not 502 with a signature as if it may have landed", async () => {
    const n: Node = { balance: 2_000_000_000, cost: WALLET, inFlight: 0, sent: 0, known: new Set(), hiddenFromStatus: new Set(), rateLimitSends: true };
    devnet(n);
    const r = await rpcCall("signAndSendTransaction", { transaction: fx.tx });
    const body = (await r.json()) as { error?: { message: string; data?: unknown } };
    expect({ status: r.status, signature: (body.error?.data as { signature?: string } | undefined)?.signature }).toEqual({ status: 429, signature: undefined });
  });
});
