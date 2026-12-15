// Adversary round 8 against the relayer (commit 1870910). The real route (POST /api/relay) over a stubbed node and the
// project's real limits SQL (PGlite, test/pay-limits-env.ts: pay_hit, pay_take_sponsor as migrations define them).
// Modelled on adversary-relay-r7 and adversary-relay-r6 for the node (devnet's simulateTransaction answer read on 15 Dec: Agave 4.5.0, preBalances
// beside accounts) and on the SDK's own error classes (Paymaster.Te in @lazorkit/wallet 4.0.0-next.1).
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  return { ...real, session: async () => ({ ok: true, data: { userId: "user-1", db: {} } }) };
});
// the real SQL behind the route's limits: the store is built when first called (pay-limits-env imports limits.ts itself)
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
import { RELAY_RESERVE_LAMPORTS } from "../src/lib/relay/relay";
import { testDb } from "./pay-limits-env";

const sdkRequire = createRequire(createRequire(import.meta.url).resolve("@lazorkit/wallet/package.json"));
const ix = sdkRequire(join(dirname(sdkRequire.resolve("@lazorkit/sdk-legacy")), "utils", "instructions.js")) as Record<string, (p: Record<string, unknown>) => TransactionInstruction>;

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
// one passkey wallet's cost to a payer: devnet simulation, 15 Dec (wallet 350,200 + authority 785,375 + fee 5,000)
const WALLET = 1_140_575;
const PROGRAM = new PublicKey(LAZORKIT_PROGRAM.toBase58());
const key = () => Keypair.generate().publicKey;
const okAt = (value: unknown) => ({ jsonrpc: "2.0", result: { context: { slot: 100 }, value } });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function devnet(balance: number) {
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith("https://rpc.test")) throw new Error(`unexpected fetch ${String(input)}`);
    const body = JSON.parse(String(init?.body)) as { method: string; id: number };
    const answer = (): object => {
      if (body.method === "getGenesisHash") return { jsonrpc: "2.0", result: DEVNET };
      if (body.method === "getSignatureStatuses") return okAt([null]);
      if (body.method === "sendTransaction") return { jsonrpc: "2.0", result: "ignored" };
      if (body.method === "simulateTransaction") {
        const after = balance - WALLET;
        return okAt({ err: null, logs: [], preBalances: [balance], postBalances: [after], accounts: [{ lamports: after, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] });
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

describe("a signature that is never released must not use up anyone's share", () => {
  // route.ts's own rule (commit e2d26b7, "count a signature only after its simulation passes, so a node that is down
  // spends no one's share while LazorKit retries") and README promise 4 ("a passing failure is a 429 the SDK waits out").
  // relay.ts counts `take` (the user's 20, the relay's 200 and Pay's shared sponsor budget of 300, one pay_take_sponsor call)
  // BEFORE `spend`. When the recent-spend count is full (the sponsor is close to its reserve, so room is 1) the request is
  // refused 429 with nothing signed, but its `take` stays counted. LazorKit's SDK waits a 429 out and asks again, so
  // each wait burns a share: one wallet setup that is merely waiting for the count to empty locks its own user out of the
  // window, and takes the same number off the budget Pay shares.
  const BALANCE = RELAY_RESERVE_LAMPORTS + WALLET + 60_000; // room for one unlanded signature above the reserve

  it("a user whose requests were all refused by the full spend count is not locked out when it empties", async () => {
    devnet(BALANCE);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    const first = await call("signTransaction", { transaction: wallet() });
    // the SDK's retries while the count is full: each is a 429 and signs nothing
    const waits: number[] = [];
    for (let i = 0; i < 19; i++) {
      vi.setSystemTime(1_800_000_000_000 + 10_000 + i * 1_000);
      waits.push((await call("signTransaction", { transaction: wallet() })).status);
    }
    // five minutes on the count has emptied (r7), and only one signature was ever released to this user
    vi.setSystemTime(1_800_000_000_000 + 301_000);
    const later = await call("signTransaction", { transaction: wallet() });
    const why = ((await later.clone().json()) as { error?: { message: string } }).error?.message;
    expect({ first: first.status, refusedWhileFull: new Set(waits), later: later.status, why }).toEqual({ first: 200, refusedWhileFull: new Set([429]), later: 200, why: undefined });
  });

  it("requests refused by the full spend count take nothing off the sponsor budget Pay shares", async () => {
    devnet(BALANCE);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    expect((await call("signTransaction", { transaction: wallet() })).status).toBe(200);
    for (let i = 0; i < 10; i++) {
      vi.setSystemTime(1_800_000_000_000 + 10_000 + i * 1_000);
      expect((await call("signTransaction", { transaction: wallet() })).status).toBe(429);
    }
    const { rows } = await testDb.query<{ hits: number }>("select hits from public.pay_limit_counters where key = 'sponsor'");
    // one signature was released, so one transaction was handed out from the sponsor's budget
    expect(rows[0]?.hits).toBe(1);
  });
});
