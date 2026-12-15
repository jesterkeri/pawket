// Adversary round 6 against the relayer (commit 5d3a4eb). The real route (POST /api/relay) over a stubbed network and
// database, built as adversary-relay-r5. Modelled on: devnet's simulateTransaction answers read on 15 Dec (Agave 4.5.0:
// preBalances beside accounts; a sponsor's balance drops only when a transaction lands), and pay_hit from
// supabase/migrations/20261208090000_pay_limits.sql (a fixed window starting at floor(now / window) * window, a refused
// hit adds nothing). The stub's clock is Date.now(), as the SQL's now().
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const counters = vi.hoisted(() => new Map<string, number>());
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  return { ...real, session: async () => ({ ok: true, data: { userId: "user-1", db: {} } }) };
});
vi.mock("../src/lib/pay/limits", () => ({
  defaultLimits: {
    attempt: vi.fn(async () => ({ ok: true as const })),
    // pay_take_sponsor with generous limits (the user's 20 and the relay's 200 are not what is attacked here)
    sponsor: vi.fn(async () => ({ ok: true as const })),
    // pay_hit: one row per (key, fixed window); a hit on a full row adds nothing and answers the seconds to the window's end
    hit: vi.fn(async (key: string, max: number, windowS: number) => {
      const now = Date.now() / 1000;
      const start = Math.floor(now / windowS) * windowS;
      const row = `${key}@${start}`;
      const n = counters.get(row) ?? 0;
      if (n >= max) return { ok: false as const, retryAfterSec: Math.max(1, Math.ceil(start + windowS - now)) };
      counters.set(row, n + 1);
      return { ok: true as const };
    }),
  },
}));

import { POST } from "../src/app/api/relay/route";
import { LAZORKIT_PROGRAM } from "../src/lib/relay/check";
import { RELAY_RESERVE_LAMPORTS } from "../src/lib/relay/relay";

const sdkRequire = createRequire(createRequire(import.meta.url).resolve("@lazorkit/wallet/package.json"));
const ix = sdkRequire(join(dirname(sdkRequire.resolve("@lazorkit/sdk-legacy")), "utils", "instructions.js")) as Record<string, (p: Record<string, unknown>) => TransactionInstruction>;

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
// one passkey wallet's cost to a payer: devnet simulation, 15 Dec (wallet 350,200 + authority 785,375 + fee 5,000)
const WALLET = 1_140_575;
const PROGRAM = new PublicKey(LAZORKIT_PROGRAM.toBase58());
const key = () => Keypair.generate().publicKey;
const okAt = (value: unknown) => ({ jsonrpc: "2.0", result: { context: { slot: 100 }, value } });
// a window boundary (a multiple of the 600 s sponsor window)
const BOUNDARY_S = 1_800_000_000;

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => {
  vi.useRealTimers();
  counters.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The sponsor's confirmed balance never moves in this test: the transactions are signed and held, not yet landed. */
function devnet(balance: number) {
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://rpc.test")) throw new Error(`unexpected fetch ${url}`);
    const body = JSON.parse(String(init?.body)) as { method: string; id: number };
    const answer = (): object => {
      if (body.method === "getGenesisHash") return { jsonrpc: "2.0", result: DEVNET };
      if (body.method === "simulateTransaction") {
        const after = balance - WALLET;
        return okAt({ err: null, logs: [], preBalances: [balance], postBalances: [after], accounts: [{ lamports: after, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] });
      }
      return { jsonrpc: "2.0", error: { code: -32601, message: `no stub ${body.method}` } };
    };
    return new Response(JSON.stringify({ ...answer(), id: body.id }), { status: 200, headers: { "content-type": "application/json" } });
  });
}

const sign = (transaction: string) =>
  POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "signTransaction", params: { transaction } }) }));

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

describe("the reserve across the turn of the relay's spend window", () => {
  // relay.ts: RELAY_RESERVE_LAMPORTS "the relay signs nothing that would leave it less"; the promise: the sponsor never
  // goes below the reserve, "counting transactions it released that have not landed yet". The count of released
  // signatures is a fixed 10-minute window (route.ts spend: "a fixed window, so sends made just before it turns over are
  // forgotten while they may still land"). A signature is good for about 90 s (its blockhash), so one released in the last
  // seconds of a window is still unlanded in the first seconds of the next, where the count starts again from zero.
  const BALANCE = RELAY_RESERVE_LAMPORTS + WALLET + 60_000; // room for one wallet above the reserve, not two

  // CHANGED (adversary relay r7): the refusal is a 429 the SDK waits out, since the count drops by itself
  it("control: a second signature in the same window is refused", async () => {
    devnet(BALANCE);
    vi.setSystemTime((BOUNDARY_S - 30) * 1000);
    expect((await sign(wallet())).status).toBe(200);
    vi.setSystemTime((BOUNDARY_S - 1) * 1000);
    expect((await sign(wallet())).status).toBe(429);
  });

  it("two signatures released either side of the turn, both unlanded, can leave the sponsor under the reserve", async () => {
    devnet(BALANCE);
    vi.setSystemTime((BOUNDARY_S - 1) * 1000);
    const a = await sign(wallet());
    vi.setSystemTime((BOUNDARY_S + 1) * 1000);
    const b = await sign(wallet());
    const released = [a, b].filter((r) => r.status === 200).length;
    // everything released lands: the balance the sponsor ends with
    const endsWith = BALANCE - released * WALLET;
    expect({ released, underReserveBy: Math.max(0, RELAY_RESERVE_LAMPORTS - endsWith) }).toEqual({ released: 1, underReserveBy: 0 });
  });
});
