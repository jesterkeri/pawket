// Codex relay round 1: the relay must not take Pay's capacity, must recover a lost reply's signature, must keep a
// reserve for Pay's fees, and must refuse definitively when it is off. Limits run on the project's real SQL (PGlite).
import { Keypair, SystemProgram, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ATTEMPT_LIMIT, INFO_LIMIT, WINDOW_S } from "../src/lib/pay/config";
import { RELAY_RESERVE_LAMPORTS, handleRelay, type RelayDeps } from "../src/lib/relay/relay";
import { freshDb, limitsFor } from "./pay-limits-env";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const createExecute = JSON.parse(readFileSync(new URL("./fixtures/relay/create-execute.json", import.meta.url), "utf8")) as { tx: string };
const START = 2_000_000_000;

function deps(over: Partial<RelayDeps> = {}) {
  const calls = { take: 0, simulate: 0, send: 0 };
  const d: RelayDeps = {
    sponsor: SPONSOR,
    user: async () => ({ userId: "user-1" }),
    take: async () => (calls.take++, { ok: true }),
    blockhash: async () => "11111111111111111111111111111111",
    simulate: async () => (calls.simulate++, { err: null, logs: [], sponsorBefore: START, sponsorAfter: { lamports: START - 978_200, owner: SystemProgram.programId.toBase58(), dataLength: 0, executable: false } }),
    spend: async () => ({ ok: true }), // CHANGED (harness, adversary relay r5): the relay counts recent sends against its reserve
    landed: async () => false,
    send: async () => (calls.send++, "ignored"),
    ...over,
  };
  return { d, calls };
}
const send = (d: RelayDeps) => handleRelay({ id: 1, method: "signAndSendTransaction", params: { transaction: createExecute.tx } }, d);

describe("relay traffic leaves public Pay its capacity", () => {
  let limits: ReturnType<typeof limitsFor>;
  beforeAll(async () => {
    limits = limitsFor(await freshDb());
  });

  it("with the relay's own total saturated, a payer from another address can still open an invoice", async () => {
    for (let i = 0; i < 5; i++) expect((await limits.hit("relay-attempts", 5, WINDOW_S)).ok).toBe(true);
    expect((await limits.hit("relay-attempts", 5, WINDOW_S)).ok).toBe(false);
    // the pay routes' own count (the global 'attempts' row) is untouched by the relay's
    expect(await limits.attempt("info:198.51.100.7", INFO_LIMIT.max, 1, WINDOW_S)).toEqual({ ok: true });
  });

  it("the spend count's row lasts its bucket in the real SQL: a refusal with a whole number of seconds, nothing added", async () => {
    // adversary relay r6: route.ts counts each bucket on a key of its own in one window ending in 2033
    for (let i = 0; i < 2; i++) expect((await limits.hit("relay-spend:1", 2, 2_000_000_000)).ok).toBe(true);
    const r = await limits.hit("relay-spend:1", 2, 2_000_000_000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.retryAfterSec).toBeGreaterThan(100_000_000);
    expect((await limits.hit("relay-spend:1", 3, 2_000_000_000)).ok).toBe(true);
  });

  it("an address over its relay limit is refused with how long to wait", async () => {
    for (let i = 0; i < 3; i++) await limits.hit("relayip:203.0.113.9", 3, WINDOW_S);
    const r = await limits.hit("relayip:203.0.113.9", 3, WINDOW_S);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.retryAfterSec).toBeGreaterThan(0);
    expect(ATTEMPT_LIMIT.max).toBeGreaterThan(0);
  });
});

describe("a lost reply", () => {
  it("a resend of bytes that already landed answers the first send's signature, without counting or sending again", async () => {
    const first = deps();
    const r1 = (await (await send(first.d)).json()) as { result: { signature: string } };
    expect(first.calls).toEqual({ take: 1, simulate: 1, send: 1 });
    const again = deps({ landed: async (sig) => sig === r1.result.signature });
    const r2 = await send(again.d);
    expect(r2.status).toBe(200);
    expect(((await r2.json()) as { result: { signature: string } }).result.signature).toBe(r1.result.signature);
    expect(again.calls).toEqual({ take: 0, simulate: 0, send: 0 });
    // and the signature is the transaction's own
    const tx = VersionedTransaction.deserialize(Buffer.from(createExecute.tx, "base64"));
    tx.sign([SPONSOR]);
    expect(r1.result.signature).toBe(bs58.encode(tx.signatures[0]!));
  });
});

describe("a reserve for Pay's fees", () => {
  it("refuses a transaction that would leave the sponsor under the reserve, before counting it", async () => {
    const low = deps({ simulate: async () => ({ err: null, logs: [], sponsorBefore: RELAY_RESERVE_LAMPORTS + 500_000, sponsorAfter: { lamports: RELAY_RESERVE_LAMPORTS - 1, owner: SystemProgram.programId.toBase58(), dataLength: 0, executable: false } }) });
    const r = await send(low.d);
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: { message: string } }).error.message).toMatch(/keeping what is left for payments/);
    expect(low.calls.take + low.calls.send).toBe(0);
    const edge = deps({ simulate: async () => ({ err: null, logs: [], sponsorBefore: RELAY_RESERVE_LAMPORTS + 500_000, sponsorAfter: { lamports: RELAY_RESERVE_LAMPORTS, owner: SystemProgram.programId.toBase58(), dataLength: 0, executable: false } }) });
    expect((await send(edge.d)).status).toBe(200);
  });
});

describe("the route when it is off or misconfigured", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  const post = async () => {
    const { POST } = await import("../src/app/api/relay/route");
    return POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "signAndSendTransaction", params: { transaction: createExecute.tx } }) }));
  };

  it("not switched on, or on mainnet: a 400 (the SDK's definite refusal), not a 5xx it reads as maybe sent", async () => {
    vi.stubEnv("PAWKET_SOLANA_CLUSTER", "");
    expect((await post()).status).toBe(400);
    vi.stubEnv("PAWKET_SOLANA_CLUSTER", "mainnet");
    vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
    vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
    expect((await post()).status).toBe(400);
  });
});

describe("an endpoint written with an upper-case scheme", () => {
  it("is accepted and builds a connection (web3.js wants it lower-case), for the relay and the pay routes alike", async () => {
    const { loadPayConfig } = await import("../src/lib/pay/config");
    const { Connection } = await import("@solana/web3.js");
    const cfg = loadPayConfig({ PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "HTTPS://api.devnet.solana.com", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(SPONSOR.secretKey)) });
    expect(cfg.rpcUrl).toBe("https://api.devnet.solana.com");
    expect(() => new Connection(cfg.rpcUrl)).not.toThrow();
  });
});
