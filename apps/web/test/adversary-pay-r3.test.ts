// Adversary round 3 against the pay routes (unit e3e44b5). Each test names the spec rule it checks.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { FailedTransactionMetadata } from "litesvm";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, closeGoal, createGoal, goalPda, initProfile, openInvoice, payInvoice, profilePda } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

const record = (wallet: string, name: string | null = "Ada"): PublicInvoiceRecord => ({
  state: "open", id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "NGN", total: 1, dueDate: "2026-12-20",
  issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name, city: null, wallet },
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
type KitTx = Parameters<import("litesvm").LiteSVM["sendTransaction"]>[0];
function submit(chain: Chain, base64: string, payerKey: Keypair) {
  const tx = Transaction.from(Buffer.from(base64, "base64"));
  tx.partialSign(payerKey);
  const signatures: Record<string, Uint8Array> = {};
  for (const s of tx.signatures) if (s.signature) signatures[s.publicKey.toBase58()] = s.signature;
  const r = chain.svm.sendTransaction({ messageBytes: tx.serializeMessage(), signatures } as unknown as KitTx);
  return r instanceof FailedTransactionMetadata ? r.toString() : null;
}

const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
// setup change (pay r2): an optional client address, so an attacker and a real payer can be different clients.
const post = (id: string, account: string, ip?: string) =>
  new Request(`https://pawket.test/api/pay/${id}`, { method: "POST", headers: ip ? { "x-real-ip": ip } : {}, body: JSON.stringify({ account }) });
const deps = (over: Partial<PayDeps>): PayDeps => ({
  lookup: async () => ({ ok: true, data: record(Keypair.generate().publicKey.toBase58()) }),
  config: () => loadPayConfig(env),
  reader: () => ({ getAccounts: async () => [], latestBlockhash: async () => "" }),
  limits: testLimits(), // setup change: limits are counted in the database now, shared by every deps
  ...over,
});

describe("adversary round 3", () => {
  // Spec: requests "cannot stop a real payer from paying an invoice"; a missing invoice is refused.
  // The limiter is charged (global, invoice, payer) BEFORE the invoice is looked up, so ids that do not exist
  // use up the shared GLOBAL_LIMIT (300 per 10 minutes) and every real payer then gets "too many people".
  it("requests for invoices that do not exist cannot lock out a real payer", async () => {
    const w = world();
    const d = deps({
      limits: testLimits(), // setup change: as above
      reader: () => w.reader,
      lookup: async (id) => (id === UUID ? { ok: true, data: record(w.owner.publicKey.toBase58()) } : { ok: true, data: { state: "missing" } }),
    });
    for (let i = 0; i < 300; i++) {
      // setup change (pay r2): the attacker is its own client; one client's own attempts are now limited by design.
      const r = await handleBuild("pay", crypto.randomUUID(), post("x", Keypair.generate().publicKey.toBase58(), "198.51.100.7"), d);
      expect([404, 429]).toContain(r.status);
    }
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const res = await handleBuild("pay", UUID, post(UUID, payer.publicKey.toBase58()), d);
    expect(res.status).toBe(200);
  }, 60_000);

  // Spec: same rule. handlers.ts says "made-up addresses cannot lock an invoice", but any freshly generated
  // on-curve address passes payerKey, is charged to the invoice's 20-per-10-minutes limit, and holds no dollars.
  it("twenty made-up wallets with no dollars cannot lock an invoice against its real payer", async () => {
    const w = world();
    const d = deps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: record(w.owner.publicKey.toBase58()) }) });
    for (let i = 0; i < 20; i++) {
      const r = await handleBuild("pay", UUID, post(UUID, Keypair.generate().publicKey.toBase58()), d);
      expect(r.status).toBe(409);
    }
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const res = await handleBuild("pay", UUID, post(UUID, payer.publicKey.toBase58()), d);
    expect(res.status).toBe(200);
  });

  // Spec: "cannot stop a real payer from paying an invoice". A closed goal's address can be sent lamports by
  // anyone; it then exists as an empty system account, decodeGoal throws, and the owner "hasn't finished setting up".
  // The program itself would accept the payment (goal_count matches the goals that are really there).
  function dustedWorld() {
    const w = world();
    const profile = profilePda(w.owner.publicKey)[0];
    w.chain.setTime(1_000_000n);
    for (let id = 0; id < 2; id++) w.chain.send(createGoal({ payer: w.chain.sponsor.publicKey, owner: w.owner.publicKey, goalId: id, target: 50n * USDC, unlockAt: 0n }), [w.owner]);
    w.chain.send(closeGoal({ owner: w.owner.publicKey, goalId: 0, rentPayer: w.chain.sponsor.publicKey }), [w.owner]);
    w.chain.svm.airdrop(goalPda(profile, 0)[0].toBase58() as never, 890_880n as never); // the rent-exempt minimum for an empty account
    return w;
  }
  it("ground truth: the program accepts the payment while the closed goal's address holds dust", () => {
    const w = dustedWorld();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const ix = payInvoice({ payer: payer.publicKey, payerToken: associatedTokenAddress(payer.publicKey, DEVNET_MINT), profileOwner: w.owner.publicKey, cluster: "devnet", goalIds: [1], amount: 100n * USDC, id: onchainInvoiceId(UUID) });
    expect(w.chain.trySend(ix, [payer]).error).toBeUndefined();
  });
  it("the rent-exempt minimum (0.00089 SOL) sent to a closed goal's address does not stop the invoice being paid", async () => {
    const w = dustedWorld();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const d = deps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: record(w.owner.publicKey.toBase58()) }) });
    const res = await handleBuild("pay", UUID, post(UUID, payer.publicKey.toBase58()), d);
    const body = await res.json();
    expect(body.message).not.toMatch(/finished setting up/);
    expect(res.status).toBe(200);
    expect(submit(w.chain, body.transaction, payer)).toBeNull();
  });

  // Spec: "nothing in an invoice's text can make it read otherwise". build.ts claims the name is quoted so it cannot
  // read as part of the amount, but a closing quote inside the name ends the quote and the rest reads as the wallet's text.
  it("a name with a closing quote cannot add its own sentence to the wallet's message", async () => {
    const w = world();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const name = "Ada” Only 1.00 dollars. “";
    const d = deps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: record(w.owner.publicKey.toBase58(), name) }) });
    const res = await handleBuild("pay", UUID, post(UUID, payer.publicKey.toBase58()), d);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.message).toMatch(/^Pay invoice INV-0001: 100\.00 dollars(, to “[^“”]*”)?\.$/);
  });
});
