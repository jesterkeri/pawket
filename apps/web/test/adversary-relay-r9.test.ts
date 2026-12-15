// Adversary round 9 against the relayer (commit 8bfcc7d). The real route (POST /api/relay) over a stubbed node and the
// project's real limits SQL (PGlite, test/pay-limits-env.ts). Modelled on adversary-relay-r8 for the harness and the node
// (devnet's simulateTransaction answer read on 15 Dec: Agave 4.5.0, preBalances beside accounts; one passkey wallet costs
// 1,140,575 lamports there), on the SDK's own error classes (Paymaster Ot/Vt in @lazorkit/wallet 4.0.0-next.1) and on
// web3.js's own sendRawTransaction (the stub answers sendTransaction with a JSON-RPC error body, as a node does).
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
import { MAX_SPEND_LAMPORTS, RELAY_RESERVE_LAMPORTS } from "../src/lib/relay/relay";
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

type Node = { balance: number; sendError?: { code: number; message: string; data?: unknown } };
function devnet(n: Node) {
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith("https://rpc.test")) throw new Error(`unexpected fetch ${String(input)}`);
    const body = JSON.parse(String(init?.body)) as { method: string; id: number };
    const answer = (): object => {
      if (body.method === "getGenesisHash") return { jsonrpc: "2.0", result: DEVNET };
      if (body.method === "getSignatureStatuses") return okAt([null]);
      if (body.method === "sendTransaction") return n.sendError ? { jsonrpc: "2.0", error: n.sendError } : { jsonrpc: "2.0", result: "ignored" };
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

beforeEach(() => testDb.exec("truncate public.pay_limit_counters"));

describe("a send the node rejected in its answer cannot have landed", () => {
  // README promise 4: "a send that cannot have landed is never reported as maybe-sent". A JSON-RPC error body from
  // sendTransaction is the node saying it did not take the transaction (here -32005, "Node is unhealthy", which devnet's
  // public endpoint answers when it is behind). relay.ts answers every send error but "blockhash not found" and HTTP 429
  // with 502 plus the signature, which LazorKit's SDK reads as "maybe sent": it stops at once (sendWithRetries throws
  // any error that carries a signature) instead of waiting and sending again as it does for a 429.
  it("is answered 429 (try again), not 502 with a signature as if it may have landed", async () => {
    devnet({ balance: 2_000_000_000, sendError: { code: -32005, message: "Node is unhealthy", data: { numSlotsBehind: 150 } } });
    const r = await call("signAndSendTransaction", { transaction: wallet() });
    const body = (await r.json()) as { error?: { message: string; data?: { signature?: string } } };
    expect({ status: r.status, signature: body.error?.data?.signature }).toEqual({ status: 429, signature: undefined });
  });
});

describe("requests the user's own limit refuses must not use up the relay's recent-spend room", () => {
  // README promise 3: "one address or one user cannot lock others out". relay.ts counts `spend` before `take`, so a
  // request that `take` then refuses (the user is past its 20) leaves a spend count behind with no signature released.
  // `spend`'s room is (sponsor above its reserve) / 1.5M, plus one. One user past its limit therefore fills the room
  // with refused requests, and every other user's wallet setup is answered "waiting for its recent transactions to
  // land" while nothing is in flight. Sponsor balances assumed: a devnet sponsor topped up by a faucet drip (0.25 SOL),
  // and one at 1 SOL (the attacker then uses three addresses, 300 requests each per 10 minutes, one signed-in user).
  async function attack(balance: number, ips: string[]) {
    devnet({ balance });
    const after = balance - WALLET;
    const room = Math.floor((after - RELAY_RESERVE_LAMPORTS) / MAX_SPEND_LAMPORTS) + 1;
    who.userId = "attacker";
    let sent = 0;
    for (let i = 0; i < room + 5; i++) {
      const r = await call("signTransaction", { transaction: wallet() }, ips[i % ips.length]!);
      if (r.status === 200) sent++;
    }
    who.userId = "honest";
    const honest = await call("signTransaction", { transaction: wallet() }, "198.51.100.77");
    const why = ((await honest.clone().json()) as { error?: { message: string } }).error?.message;
    return { room, attackerReleased: sent, honest: honest.status, why };
  }

  it("one address, past its own 20, cannot lock another user out (sponsor at 0.25 SOL)", async () => {
    const r = await attack(250_000_000, ["203.0.113.5"]);
    expect(r.attackerReleased).toBe(20);
    expect({ honest: r.honest, why: r.why }).toEqual({ honest: 200, why: undefined });
  });

  it("one user over three addresses cannot lock another user out (sponsor at 1 SOL)", async () => {
    const r = await attack(1_000_000_000, ["203.0.113.5", "203.0.113.6", "203.0.113.7"]);
    expect(r.attackerReleased).toBe(20);
    expect({ honest: r.honest, why: r.why }).toEqual({ honest: 200, why: undefined });
  }, 120_000);
});
