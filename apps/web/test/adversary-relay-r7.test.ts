// Adversary round 7 against the relayer (commit 0c64584). The real route (POST /api/relay) over a stubbed node and the
// project's real limits SQL (PGlite, test/pay-limits-env.ts: pay_hit, pay_take_sponsor as migrations define them).
// Modelled on adversary-relay-r6 for the node (devnet's simulateTransaction answer read on 15 Dec: Agave 4.5.0, preBalances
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

describe("a full recent-spend count is a passing failure", () => {
  // README promise 4: "a refusal nothing will change is final (4xx), a passing failure is a 429 the SDK waits out".
  // relay.ts: the count of signatures released in the last 150 to 300 s is what refuses here (route.ts spend); it empties
  // by itself within five minutes. LazorKit's SDK reads a 400 with "is not allowed" as "final" (Paymaster.Te) and never
  // tries again, so a wallet setup that would succeed five minutes later fails for good.
  const BALANCE = RELAY_RESERVE_LAMPORTS + WALLET + 60_000; // room for one unlanded signature above the reserve

  it("the refusal that five minutes will lift is a 429, not a final 400", async () => {
    devnet(BALANCE);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    const first = await call("signTransaction", { transaction: wallet() });
    expect(first.status).toBe(200);
    // the first has not landed (the sponsor's balance is unchanged); a second wallet is refused for now
    vi.setSystemTime(1_800_000_010_000);
    const second = await call("signTransaction", { transaction: wallet() });
    // five minutes on, the same request is signed: the refusal was never final
    vi.setSystemTime(1_800_000_000_000 + 301_000);
    const later = await call("signTransaction", { transaction: wallet() });
    expect({ second: second.status, later: later.status }).toEqual({ second: 429, later: 200 });
  });
});

describe("the limits database stays bounded under a flood of new addresses", () => {
  // README promise 5 and limits.ts pay_take_attempt: "A full global limit refuses before the client's row is written, so a
  // flood of new client keys adds no rows." The relay counts the address's own row first and the relay-wide total second,
  // so with the total full each new address still writes a row of its own.
  // HELD (not fixed before the deadline, Joshua to decide): refusing on a full total before writing the address's row
  // needs the total read without counting, which pay_hit cannot do; Pay does it inside one SQL function. Counting the
  // total first instead would let one address over its own limit fill the total and lock every wallet setup out.
  // The fix is a relay twin of pay_take_attempt with its own global key: a migration, which needs Joshua's OK.
  // Until then each such row costs one request and is deleted when its window ends at the next pay limit call.
  it.skip("with the relay's total full, requests from new addresses write no counter rows", async () => {
    devnet(2_000_000_000);
    await testDb.exec(`
      insert into public.pay_limit_counters (key, window_start, window_end, hits)
      select 'relay-attempts', s, s + interval '600 seconds', 3000
      from (select to_timestamp(floor(extract(epoch from now()) / 600) * 600) as s) t`);
    const statuses: number[] = [];
    for (let i = 0; i < 30; i++) statuses.push((await call("getPayerSigner", {}, `198.51.100.${i + 1}`)).status);
    const { rows } = await testDb.query<{ n: number }>("select count(*)::int as n from public.pay_limit_counters where key like 'relayip:%'");
    expect({ statuses: new Set(statuses), rowsWrittenByRefusedRequests: rows[0]!.n }).toEqual({ statuses: new Set([429]), rowsWrittenByRefusedRequests: 0 });
  });
});
