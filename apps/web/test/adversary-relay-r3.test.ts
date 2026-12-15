// Adversary round 3 against the relayer (commit 396c38a). The real route (POST /api/relay) over a stubbed network and
// database, as in adversary-relay-r1. The chain is modelled with a sponsor balance that other transactions change.
// Costs are real: a wallet creation takes 1,140,575 lamports from a payer (devnet simulation, 15 Dec, built with
// LazorKit's client: wallet account 350,200 + authority account 785,375 + the 5,000 fee).
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  return { ...real, session: async () => ({ ok: true, data: { userId: "user-1", db: {} } }) };
});
vi.mock("../src/lib/pay/limits", () => ({
// CHANGED (harness, Codex relay r1): the relay counts requests through its own counter (hit) and asks whether a resend already landed
  defaultLimits: { sponsor: vi.fn(async () => ({ ok: true as const })), attempt: vi.fn(async () => ({ ok: true as const })), hit: vi.fn(async () => ({ ok: true as const })) },
}));

import { POST } from "../src/app/api/relay/route";
import { LAZORKIT_PROGRAM } from "../src/lib/relay/check";
import { MAX_SPEND_LAMPORTS } from "../src/lib/relay/relay";

const sdkRequire = createRequire(createRequire(import.meta.url).resolve("@lazorkit/wallet/package.json"));
const ix = sdkRequire(join(dirname(sdkRequire.resolve("@lazorkit/sdk-legacy")), "utils", "instructions.js")) as Record<string, (p: Record<string, unknown>) => TransactionInstruction>;
const fx = JSON.parse(readFileSync(new URL("./fixtures/relay/create-execute.json", import.meta.url), "utf8")) as { tx: string };

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const WALLET = 1_140_575;
const START = 2_000_000_000;
const PROGRAM = new PublicKey(LAZORKIT_PROGRAM.toBase58());
const key = () => Keypair.generate().publicKey;
const okAt = (slot: number, value: unknown) => ({ jsonrpc: "2.0", id: 1, result: { context: { slot }, value } });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Node = { slot: number; balance: number };

/**
 * A load-balanced RPC endpoint with two nodes at different slots (the SDK's own README, "Behind a load-balanced RPC
 * endpoint the confirmation and the next reads can reach different nodes, and the one that answers may still be behind").
 * getBalance is first answered by `readNode` and simulateTransaction by `simNode`; the simulation takes `cost` off the
 * balance of the node that answers it. A request that names a `minContextSlot` its node has not reached is answered by
 * the other node when that has reached it, as a load balancer retrying does, so a relay that pins its reads to one
 * slot gets one slot's view.
 */
function chain(readNode: Node, simNode: Node, cost: number) {
  const sent: string[] = [];
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  const pick = (first: Node, other: Node, floor: unknown): Node | null => {
    if (typeof floor !== "number" || first.slot >= floor) return first;
    return other.slot >= floor ? other : null;
  };
  const tooNew = { jsonrpc: "2.0", error: { code: -32016, message: "Minimum context slot has not been reached" } };
  const answer = (method: string, params: unknown[]): object => {
    const config = (params[params.length - 1] ?? {}) as { minContextSlot?: number };
    if (method === "getGenesisHash") return { jsonrpc: "2.0", result: DEVNET };
    if (method === "getSignatureStatuses") return okAt(readNode.slot, [null]); // CHANGED (harness, Codex relay r1): the relay counts requests through its own counter (hit) and asks whether a resend already landed
    if (method === "getBalance") {
      const n = pick(readNode, simNode, config.minContextSlot);
      return n ? okAt(n.slot, n.balance) : tooNew;
    }
    if (method === "simulateTransaction") {
      const n = pick(simNode, readNode, config.minContextSlot);
      // CHANGED (harness only): a node answers its own pre- and post-transaction balances, as devnet's does
      return n ? okAt(n.slot, { err: null, logs: [], preBalances: [n.balance], postBalances: [n.balance - cost], accounts: [{ lamports: n.balance - cost, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] }) : tooNew;
    }
    if (method === "sendTransaction") return { jsonrpc: "2.0", result: "ignored" };
    return { jsonrpc: "2.0", error: { code: -32601, message: `no stub ${method}` } };
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://rpc.test")) throw new Error(`unexpected fetch ${url}`);
    const body = JSON.parse(String(init?.body)) as { method: string; params: unknown[]; id: number };
    if (body.method === "sendTransaction") sent.push(body.method);
    return new Response(JSON.stringify({ ...answer(body.method, body.params ?? []), id: body.id }), { status: 200, headers: { "content-type": "application/json" } });
  });
  return { sent };
}

const relay = (tx: string) =>
  POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "signAndSendTransaction", params: { transaction: tx } }) }));

const compile = (ixs: TransactionInstruction[]) =>
  Buffer.from(new VersionedTransaction(new TransactionMessage({ payerKey: SPONSOR.publicKey, recentBlockhash: "11111111111111111111111111111111", instructions: ixs }).compileToV0Message()).serialize()).toString("base64");
const creates = (n: number) =>
  compile(Array.from({ length: n }, () => ix.createCreateWalletIx({ payer: SPONSOR.publicKey, walletPda: key(), vaultPda: key(), authorityPda: key(), userSeed: Keypair.generate().publicKey.toBytes(), authType: 0, authBump: 255, credentialOrPubkey: key().toBytes(), programId: PROGRAM })));

describe("the cap on what one signature costs is measured from two separate reads of the sponsor's balance", () => {
  // lib/relay/relay.ts: "what the sponsor holds before, then what this exact transaction would leave it: never more than
  // the cap lost" and MAX_SPEND_LAMPORTS: "The most the sponsor may lose to one transaction". The balance is read with
  // getBalance, then the transaction is simulated in a second call. The sponsor also pays for other people's wallets
  // (1.14M each, confirmed within a second or two of being sent) and for the pay routes, so its balance can move
  // between the two reads; the difference then measures this transaction plus whatever landed in between.

  it("control: with nothing landing between the reads, one wallet creation is signed and sent", async () => {
    const net = chain({ slot: 10, balance: START }, { slot: 10, balance: START }, WALLET);
    const r = await relay(fx.tx);
    expect({ status: r.status, sent: net.sent.length }).toEqual({ status: 200, sent: 1 });
  });

  it("an honest wallet creation is not refused because the node that simulated was ahead of the node that read the balance", async () => {
    // two people set up at once: the node that answers the simulation already has B's wallet (confirmed a moment
    // before), the node that answered the balance read does not yet
    const net = chain({ slot: 9, balance: START }, { slot: 10, balance: START - WALLET }, WALLET);
    const r = await relay(fx.tx);
    const body = (await r.json()) as { error?: { message: string } };
    expect({ status: r.status, sent: net.sent.length, error: body.error?.message }).toEqual({ status: 200, sent: 1, error: undefined });
  });

  it("a transaction that creates two wallets (2.28M, over the 1.5M cap) is not signed because the node that read the balance was ahead of the node that simulated", async () => {
    // the sender sent a creation of its own a moment ago: the node that answers the balance read has it confirmed, the
    // node that simulates is a slot behind, so the difference shrinks by what that creation cost
    const net = chain({ slot: 10, balance: START - WALLET }, { slot: 9, balance: START }, 2 * WALLET);
    expect(2 * WALLET).toBeGreaterThan(MAX_SPEND_LAMPORTS);
    const r = await relay(creates(2));
    expect({ status: r.status, sent: net.sent.length }).toEqual({ status: 400, sent: 0 });
  });
});
