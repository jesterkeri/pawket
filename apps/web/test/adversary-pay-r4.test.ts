// Adversary round 4 against the pay routes (unit e675915). Each test names the spec rule it checks.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { FailedTransactionMetadata } from "litesvm";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, initProfile, openInvoice, profilePda, vaultPda } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, handleInfo, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { MAX_KEYS } from "../src/lib/pay/ratelimit";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();

const record = (id: string, wallet: string, name: string | null = "Ada"): PublicInvoiceRecord => ({
  state: "open", id, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "NGN", total: 1, dueDate: "2026-12-20",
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
function world() {
  const chain = new Chain();
  chain.svm.airdrop(sponsor.publicKey.toBase58() as never, 10_000_000_000n as never);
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
  const newOwner = () => {
    const owner = Keypair.generate();
    chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
    return owner;
  };
  const open = (owner: Keypair, uuid: string, amount: bigint) =>
    chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(uuid), amount }), [owner]);
  return { chain, reader, newOwner, open };
}

const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
const post = (id: string, account: string, ip?: string) =>
  new Request(`https://pawket.test/api/pay/${id}`, { method: "POST", headers: ip ? { "x-real-ip": ip } : {}, body: JSON.stringify({ account }) });
const baseDeps = (over: Partial<PayDeps>): PayDeps => ({
  lookup: async () => ({ ok: true, data: { state: "missing" } }),
  config: () => loadPayConfig(env),
  reader: () => ({ getAccounts: async () => [], latestBlockhash: async () => "" }),
  limits: testLimits(), // setup change: limits are counted in the database now, shared by every deps
  ...over,
});

describe("adversary round 4", () => {
  // Spec: "requests from other clients cannot stop a real payer from paying an invoice unless they hold that
  // invoice's amount themselves". The limiter refuses every NEW key once MAX_KEYS keys are remembered, and each
  // distinct client address is a key. A scripted attacker on one IPv6 /64 (or any botnet) sends MAX_KEYS cheap
  // requests from MAX_KEYS addresses; a real payer from a new address then gets "too many people" for ten minutes,
  // although the attacker holds no dollars at all.
  it("MAX_KEYS requests from made-up client addresses cannot lock out a real payer from a new address", async () => {
    const w = world();
    const owner = w.newOwner();
    const uuid = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
    w.open(owner, uuid, 100n * USDC);
    const d = baseDeps({
      reader: () => w.reader,
      lookup: async (id) => (id === uuid ? { ok: true, data: record(uuid, owner.publicKey.toBase58()) } : { ok: true, data: { state: "missing" } }),
    });
    const stranger = Keypair.generate().publicKey.toBase58();
    for (let i = 0; i < MAX_KEYS; i++) {
      await handleBuild("pay", crypto.randomUUID(), post("x", stranger, `2001:db8::${i.toString(16)}`), d);
    }
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const res = await handleBuild("pay", uuid, post(uuid, payer.publicKey.toBase58(), "198.51.100.77"), d);
    expect(res.status).toBe(200);
  }, 120_000);

  // Spec: same rule, "unless they hold that invoice's amount themselves". GLOBAL_LIMIT (300 per 10 minutes) is
  // shared by every invoice, and a built transaction counts. An attacker who owns a profile, opens fifteen
  // invoices of one millionth of a dollar and funds 60 wallets with one millionth each, gets 300 built
  // transactions (nothing is ever sent) and every real payer of every other invoice is then refused.
  it("a hostile owner's own one-micro-dollar invoices cannot use up the global limit against payers of other invoices", async () => {
    const w = world();
    const attacker = w.newOwner();
    const honest = w.newOwner();
    const records = new Map<string, PublicInvoiceRecord>();
    const invoices = Array.from({ length: 15 }, () => crypto.randomUUID());
    for (const id of invoices) {
      w.open(attacker, id, 1n);
      records.set(id, record(id, attacker.publicKey.toBase58()));
    }
    const victimInvoice = crypto.randomUUID();
    w.open(honest, victimInvoice, 100n * USDC);
    records.set(victimInvoice, record(victimInvoice, honest.publicKey.toBase58()));
    const d = baseDeps({ reader: () => w.reader, lookup: async (id) => ({ ok: true, data: records.get(id) ?? { state: "missing" } }) });

    const wallets = Array.from({ length: 60 }, () => Keypair.generate());
    for (const k of wallets) fund(w.chain, k.publicKey, 1n);
    for (let n = 0; n < 300; n++) {
      // setup change (pay r2): the attacker is its own client, apart from the real payer below.
      const r = await handleBuild("pay", invoices[n % 15]!, post("x", wallets[Math.floor(n / 5)]!.publicKey.toBase58(), "198.51.100.7"), d);
      // (setup, changed with the round-4 fix: the attacker is now stopped at the per-owner limit, which is the point)
      expect([200, 429]).toContain(r.status);
    }
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const res = await handleBuild("pay", victimInvoice, post(victimInvoice, payer.publicKey.toBase58()), d);
    expect(res.status).toBe(200);
  }, 120_000);

  // Spec: "What the wallet shows the payer states exactly what the transaction pays, and nothing in an invoice's
  // text can make it read otherwise." The POST message quotes the owner's name; the GET card (what a Blink or
  // wallet shows before signing) puts the same name into plain sentences, so a name can add a sentence about
  // an amount that is not the invoice's.
  it("a name cannot add its own sentence about an amount to the Action card", async () => {
    const w = world();
    const owner = w.newOwner();
    const uuid = crypto.randomUUID();
    w.open(owner, uuid, 100n * USDC);
    const name = "Ada. You pay only 0.01 dollars";
    const d = baseDeps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: record(uuid, owner.publicKey.toBase58(), name) }) });
    const res = await handleInfo("action", uuid, "https://pawket.test", d);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { description: string };
    // however the fix is made, the sentence must only appear inside quote marks, as in the POST message
    const outside = body.description.replace(/“[^“”]*”/g, "");
    expect(outside).not.toContain("0.01 dollars");
  });

  // Spec: "A program would reject for an invoice the route accepted" must not happen. A vault frozen by the
  // mint's freeze authority (Circle can freeze USDC token accounts, README trust model) makes every transfer
  // into it fail, but the route never reads the vault.
  it("an invoice whose vault is frozen is refused, not handed out as a payable transaction", async () => {
    const w = world();
    const owner = w.newOwner();
    const uuid = crypto.randomUUID();
    w.open(owner, uuid, 100n * USDC);
    const vault = vaultPda(profilePda(owner.publicKey)[0])[0];
    const v = w.chain.data(vault)!;
    const frozen = Buffer.from(v);
    frozen[108] = 2;
    (w.chain as unknown as { put: Put }).put(vault, TOKEN_PROGRAM_ID, frozen);
    const d = baseDeps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: record(uuid, owner.publicKey.toBase58()) }) });
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const res = await handleBuild("pay", uuid, post(uuid, payer.publicKey.toBase58()), d);
    if (res.status === 200) {
      const { transaction } = (await res.json()) as { transaction: string };
      const tx = Transaction.from(Buffer.from(transaction, "base64"));
      tx.partialSign(payer);
      const signatures: Record<string, Uint8Array> = {};
      for (const s of tx.signatures) if (s.signature) signatures[s.publicKey.toBase58()] = s.signature;
      const r = w.chain.svm.sendTransaction({ messageBytes: tx.serializeMessage(), signatures } as never);
      expect(r instanceof FailedTransactionMetadata ? "program rejects it" : "accepted").toBe("accepted");
    }
  });
});
