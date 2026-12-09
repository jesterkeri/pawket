// Adversary round 5 against the pay routes (unit 218fedc). Each test names the spec rule it checks.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, closeGoal, createGoal, initProfile, openInvoice, payInvoice } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { clientOf, handleBuild, handleInfo, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { INFO_LIMIT } from "../src/lib/pay/ratelimit";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

const record = (wallet: string, state: "open" | "cancelled" = "open"): PublicInvoiceRecord => ({
  state, id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "NGN", total: 1, dueDate: "2026-12-20",
  issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: "Ada", city: null, wallet },
});

type Put = (a: PublicKey, o: PublicKey, d: Uint8Array) => void;
function fund(chain: Chain, wallet: PublicKey, amount: bigint) {
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  wallet.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(amount, 64);
  d[108] = 1;
  (chain as unknown as { put: Put }).put(associatedTokenAddress(wallet, DEVNET_MINT), TOKEN_PROGRAM_ID, d);
}
function world(amount = 100n * USDC) {
  const chain = new Chain();
  chain.svm.airdrop(sponsor.publicKey.toBase58() as never, 10_000_000_000n as never);
  const owner = Keypair.generate();
  chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(UUID), amount }), [owner]);
  const reader: ChainReader = {
    async getAccounts(keys) {
      return keys.map((k) => {
        const a = chain.svm.getAccount(k.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array; programAddress: string };
        return a.exists ? { owner: new PublicKey(a.programAddress), data: a.data } : null;
      });
    },
    async latestBlockhash() {
      return chain.svm.latestBlockhash();
    },
  };
  return { chain, owner, reader };
}

const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
const post = (account: string) => new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account }) });
const deps = (over: Partial<PayDeps>): PayDeps => ({
  lookup: async () => ({ ok: true, data: record(Keypair.generate().publicKey.toBase58()) }),
  config: () => loadPayConfig(env),
  reader: () => ({ getAccounts: async () => [], latestBlockhash: async () => "" }),
  limits: testLimits(), // setup change: limits are counted in the database now, shared by every deps
  ...over,
});

describe("adversary round 5", () => {
  // Spec: "Requests from other clients cannot stop a real payer from paying an invoice, except as that documented
  // residual risk states." ratelimit.ts's residual is about someone who funds wallets for several profiles. Here the
  // attacker funds nothing: the payer limit is keyed by the address in the request body, which anyone can send for
  // somebody else's public address. Five POSTs naming the victim (on any open invoice, here the attacker's own)
  // use up the victim's PAYER_LIMIT, and the victim is then refused "Too many people" on every invoice.
  it("a stranger naming a real payer's address five times cannot lock that payer out", async () => {
    const w = world();
    const victim = Keypair.generate();
    fund(w.chain, victim.publicKey, 500n * USDC);
    const d = deps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: record(w.owner.publicKey.toBase58()) }) });
    for (let i = 0; i < 5; i++) {
      // the stranger: a different client address each time, no wallet, no dollars; only the victim's public address
      const req = new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account: victim.publicKey.toBase58() }), headers: { "x-real-ip": `203.0.113.${i + 1}` } });
      expect((await handleBuild("pay", UUID, req, d)).status).toBe(200);
    }
    // the real payer, from their own address, now asks for the first time
    const real = new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account: victim.publicKey.toBase58() }), headers: { "x-real-ip": "198.51.100.7" } });
    const res = await handleBuild("pay", UUID, real, d);
    expect(res.status).toBe(200);
  });

  // Spec: "Repeated or hostile requests cannot make ... the RPC be called, without bound", and ratelimit.ts says
  // "Reads (database and RPC) are limited per client address (CLIENT_LIMIT, INFO_LIMIT)". handleInfo looks the
  // invoice up in the database before it counts the client, so a missing or cancelled id is a free database read.
  it("GET page views count against the client's limit before the database is read", async () => {
    const lookup = vi.fn(async () => ({ ok: true as const, data: { state: "missing" as const } }));
    const d = deps({ lookup });
    for (let i = 0; i < INFO_LIMIT.max + 80; i++) await handleInfo("pay", crypto.randomUUID(), "https://pawket.test", d, "203.0.113.9");
    expect(lookup.mock.calls.length).toBeLessThanOrEqual(INFO_LIMIT.max);
  });

  // Spec: the client address "Vercel reports" is the limit key. An IPv4 address written as an IPv4-mapped IPv6
  // address (::ffff:a.b.c.d, which a dual-stack Node listener reports) collapses to the prefix 0:0:0:0, so every
  // such client shares one bucket and one noisy client uses up the reads of all of them.
  it("two different IPv4-mapped IPv6 clients are two clients", () => {
    const a = clientOf(new Request("https://pawket.test/", { headers: { "x-real-ip": "::ffff:198.51.100.1" } }));
    const b = clientOf(new Request("https://pawket.test/", { headers: { "x-real-ip": "::ffff:203.0.113.2" } }));
    expect(a).not.toBe(b);
  });

  // Spec: "anything the program would accept is not refused". The program has no limit on how many goal ids a
  // profile has ever used (only 16 alive at once); build.ts refuses when next_goal_id passes MAX_GOAL_IDS (1000).
  it("an owner who has created and closed 1001 goals can still be paid", async () => {
    const w = world();
    w.chain.setTime(1_000_000n);
    for (let id = 0; id < 1001; id++) {
      w.chain.send(createGoal({ payer: w.chain.sponsor.publicKey, owner: w.owner.publicKey, goalId: id, target: 50n * USDC, unlockAt: 0n }), [w.owner]);
      w.chain.send(closeGoal({ owner: w.owner.publicKey, goalId: id, rentPayer: w.chain.sponsor.publicKey }), [w.owner]);
    }
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const d = deps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: record(w.owner.publicKey.toBase58()) }) });
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58()), d);
    const body = await res.json();
    // ground truth: the program takes the payment with no goal accounts at all
    const ix = payInvoice({ payer: payer.publicKey, payerToken: associatedTokenAddress(payer.publicKey, DEVNET_MINT), profileOwner: w.owner.publicKey, cluster: "devnet", goalIds: [], amount: 100n * USDC, id: onchainInvoiceId(UUID) });
    expect(w.chain.trySend(ix, [payer]).error).toBeUndefined();
    expect(body.message).not.toMatch(/finished setting up/);
    expect(res.status).toBe(200);
    Transaction.from(Buffer.from(body.transaction, "base64"));
  }, 120_000);
});
