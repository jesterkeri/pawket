// Adversary round 2 against the relayer (commit e2d26b7). Instructions are built with LazorKit's own encoder
// (@lazorkit/sdk-legacy 2.1.0, the SDK @lazorkit/wallet 4.0.0-next.1 sits on); the network and the database are stubbed.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";

let sessionCalls = 0;
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  // a made-up cookie: Supabase says "signed out" (after a network call, which is what the counter stands for)
  return { ...real, session: async () => (sessionCalls++, { ok: false, reason: real.SIGNED_OUT }) };
});
vi.mock("../src/lib/pay/limits", () => ({
// CHANGED (harness, Codex relay r1): the relay counts requests through its own counter (hit) and asks whether a resend already landed
  defaultLimits: { sponsor: vi.fn(async () => ({ ok: true as const })), attempt: vi.fn(async () => ({ ok: true as const })), hit: vi.fn(async () => ({ ok: true as const })) },
}));

import { POST } from "../src/app/api/relay/route";
import { LAZORKIT_PROGRAM, assertRelaySafe } from "../src/lib/relay/check";
import { handleRelay, type RelayDeps } from "../src/lib/relay/relay";

// the SDK's instruction builders are not re-exported from its index: load its own file, next to its entry point
const sdkRequire = createRequire(createRequire(import.meta.url).resolve("@lazorkit/wallet/package.json"));
const ix = sdkRequire(join(dirname(sdkRequire.resolve("@lazorkit/sdk-legacy")), "utils", "instructions.js")) as Record<string, (p: Record<string, unknown>) => TransactionInstruction>; // CHANGED (harness only): the SDK's own types are not reachable from this package

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const PROGRAM = new PublicKey(LAZORKIT_PROGRAM.toBase58());
const key = () => Keypair.generate().publicKey;
const compile = (ixs: TransactionInstruction[]) =>
  new VersionedTransaction(new TransactionMessage({ payerKey: SPONSOR.publicKey, recentBlockhash: "11111111111111111111111111111111", instructions: ixs }).compileToV0Message());

const START = 2_000_000_000;
function deps(spend: number): { d: RelayDeps; sent: Uint8Array[] } {
  const sent: Uint8Array[] = [];
  const d: RelayDeps = {
    sponsor: SPONSOR,
    user: async () => ({ userId: "user-1" }),
    take: async () => ({ ok: true }),
    blockhash: async () => "11111111111111111111111111111111",
    // CHANGED (harness, adversary r3): the balance before comes with the simulation, as devnet answers it
    simulate: async () => ({ err: null, logs: [], sponsorBefore: START, sponsorAfter: { lamports: START - spend, owner: SystemProgram.programId.toBase58(), dataLength: 0, executable: false } }),
    spend: async () => ({ ok: true }), // CHANGED (harness, adversary relay r5): the relay counts recent sends against its reserve
    landed: async () => false, // CHANGED (harness, Codex relay r1): the relay counts requests through its own counter (hit) and asks whether a resend already landed
    send: async (raw) => (sent.push(raw), "ignored"),
  };
  return { d, sent };
}
const relay = (tx: VersionedTransaction, d: RelayDeps) =>
  handleRelay({ id: 1, method: "signAndSendTransaction", params: { transaction: Buffer.from(tx.serialize()).toString("base64") } }, d);

describe("legitimate LazorKit calls the SDK sends through its paymaster", () => {
  // @lazorkit/sdk-legacy client.d.ts prepareAuthorize: tx2 (ExecuteDeferred) has its payer at account index 0 and "its
  // refund destination (index 4), which is always this `payer`: the program returns the rent to no one else". README
  // "Where a closed account's rent goes": a close refunds only the account that paid the rent, "on a sponsored flow, the
  // relayer". So with the relayer paying, the relayer is legitimately named twice in these LazorKit instructions.
  const refunds: [string, () => TransactionInstruction][] = [
    ["ExecuteDeferred (tx2 of a transaction too big for one)", () => ix.createExecuteDeferredIx({ payer: SPONSOR.publicKey, walletPda: key(), vaultPda: key(), deferredExecPda: key(), refundDestination: SPONSOR.publicKey, packedInstructions: new Uint8Array([0]), programId: PROGRAM })],
    ["ReclaimDeferred", () => ix.createReclaimDeferredIx({ payer: SPONSOR.publicKey, deferredExecPda: key(), refundDestination: SPONSOR.publicKey, programId: PROGRAM })],
    ["RemoveAuthority", () => ix.createRemoveAuthorityIx({ payer: SPONSOR.publicKey, walletPda: key(), adminAuthorityPda: key(), targetAuthorityPda: key(), refundDestination: SPONSOR.publicKey, authorizerSigner: key(), programId: PROGRAM })],
  ];

  // CHANGED (Codex relay r1, R1): the relayer now sponsors only the two LazorKit instructions Pawket's wallet uses,
  // CreateWallet and Execute, so these rent-returning operations are refused before anything is signed, whoever the
  // refund goes to
  it("a LazorKit instruction Pawket's wallet does not use is refused even when it names the relayer only as its payer", async () => {
    const tx = compile([ix.createReclaimDeferredIx({ payer: SPONSOR.publicKey, deferredExecPda: key(), refundDestination: key(), programId: PROGRAM })]);
    expect(() => assertRelaySafe(tx, SPONSOR.publicKey)).toThrow(/does not use/);
  });

  it.each(refunds)("%s, paid by the relayer and refunding the relayer, is refused and nothing is sent", async (_name, build) => {
    const tx = compile([build()]);
    const out = deps(5_000);
    const r = await relay(tx, out.d);
    const msg = ((await r.clone().json()) as { error?: { message: string } }).error?.message;
    expect({ status: r.status, sent: out.sent.length, msg }).toEqual({ status: 400, sent: 0, msg: "This transaction is not allowed: a LazorKit instruction Pawket's wallet does not use" });
  });
});

describe("what one counted signature may cost the relayer", () => {
  // lib/relay/relay.ts MAX_SPEND_LAMPORTS: "making a wallet costs about 1.2M"; RELAY_USER_MAX: "setting up a wallet takes two
  // or three" signatures. A normal wallet action is one CreateWallet. The rent is paid by the relayer into accounts the
  // attacker's wallet owns (LazorKit refunds a close only to the relayer, so it is a permanent loss), so one signature
  // that creates several wallets costs the relayer several times a normal action.
  const WALLET_COST = 1_200_000;
  const creates = (n: number) =>
    compile(Array.from({ length: n }, () => ix.createCreateWalletIx({ payer: SPONSOR.publicKey, walletPda: key(), vaultPda: key(), authorityPda: key(), userSeed: Keypair.generate().publicKey.toBytes(), authType: 0, authBump: 255, credentialOrPubkey: key().toBytes(), programId: PROGRAM })));

  it("control: one wallet creation costing 1.2M is signed", async () => {
    const out = deps(WALLET_COST);
    expect((await relay(creates(1), out.d)).status).toBe(200);
  });

  it("a single signature that creates four wallets (4.8M of rent, 4x a normal action) is refused", async () => {
    const tx = creates(4);
    expect(tx.serialize().length).toBeLessThanOrEqual(1232);
    const out = deps(4 * WALLET_COST);
    const r = await relay(tx, out.d);
    expect({ status: r.status, sent: out.sent.length }).toEqual({ status: 400, sent: 0 });
  });
});

describe("the route's own cost before anything is counted", () => {
  // lib/pay/AGENTS.md: "Every GET and POST ... is counted first ... one atomic attempt count before the body is read and
  // before the database or the network is used", and src/proxy.ts: "a made-up cookie there must not cause a Supabase call
  // before the route counts the request". The relay counts only released signatures, after its Supabase session call.
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    sessionCalls = 0;
  });

  it("1000 requests from one address with a made-up cookie do not each cost a Supabase auth call", async () => {
    vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
    vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
    vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
    vi.stubGlobal("fetch", async (_u: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" }), { status: 200 });
    });
    // the pay routes' own limiter, as the database function counts it: per client, 60 in a window
    const hits = new Map<string, number>();
    const { defaultLimits } = await import("../src/lib/pay/limits");
    vi.mocked(defaultLimits.hit).mockImplementation(async (client, clientMax) => { // CHANGED (harness, Codex relay r1): the relay counts requests through its own counter (hit) and asks whether a resend already landed
      const n = (hits.get(client) ?? 0) + 1;
      hits.set(client, n);
      return n > clientMax ? { ok: false as const, retryAfterSec: 600 } : { ok: true as const };
    });
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getPayerSigner", params: [] });
    for (let i = 0; i < 1000; i++) {
      await POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-real-ip": "203.0.113.9", cookie: "sb-x-auth-token=made-up" }, body }));
    }
    expect(sessionCalls).toBeLessThan(1000);
  });
});
