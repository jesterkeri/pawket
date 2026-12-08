// Adversary round 11 against the pay routes (unit b4ceace): no defect found. This one test closes a coverage gap and passes.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { FailedTransactionMetadata } from "litesvm";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, createGoal, initProfile, openInvoice } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import type { ChainReader } from "../src/lib/pay/chain";
import { COMPUTE_UNIT_LIMIT } from "../src/lib/pay/build";
import { loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

const record = (wallet: string): PublicInvoiceRecord => ({
  state: "open", id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "NGN", total: 1, dueDate: "2026-12-20",
  issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: "Ada", city: null, wallet },
});

type Put = (a: PublicKey, o: PublicKey, d: Uint8Array) => void;
function fundAta(chain: Chain, wallet: PublicKey, amount: bigint) {
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  wallet.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(amount, 64);
  d[108] = 1;
  (chain as unknown as { put: Put }).put(associatedTokenAddress(wallet, DEVNET_MINT), TOKEN_PROGRAM_ID, d);
}
const reader = (chain: Chain): ChainReader => ({
  async getAccounts(keys) {
    return keys.map((k) => {
      const a = chain.svm.getAccount(k.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array; programAddress: string };
      return a.exists ? { owner: new PublicKey(a.programAddress), data: a.data } : null;
    });
  },
  async latestBlockhash() {
    return chain.svm.latestBlockhash();
  },
});

const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
const post = (account: string, ip: string) => new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account }), headers: { "x-real-ip": ip } });
const deps = (chain: Chain, rec: PublicInvoiceRecord): PayDeps => ({
  lookup: async () => ({ ok: true, data: rec }),
  config: () => loadPayConfig(env),
  reader: () => reader(chain),
  limits: testLimits(), // setup change: limits are counted in the database now
});

type KitTx = Parameters<import("litesvm").LiteSVM["sendTransaction"]>[0];

describe("adversary round 11", () => {
  // Spec: "Anything the program would accept is not refused", and the sponsor "pays the network fee ... for a valid
  // payment". build.ts: "COMPUTE_UNIT_LIMIT: pay_invoice with the most goals a profile may have is measured in the
  // tests". The existing measurement (pay-routes.test.ts) gives 16 goals but funds only the first one, so the program
  // writes one goal and emits one fill. The worst case is every one of the 16 goals taking a fill. If that costs more
  // than COMPUTE_UNIT_LIMIT, the route hands out a transaction the program accepts in principle but the runtime stops
  // for compute, and the sponsor pays the fee for nothing.
  it("a payment that fills all 16 goals fits the compute limit the route asks for", async () => {
    const chain = new Chain();
    chain.svm.airdrop(sponsor.publicKey.toBase58() as never, 10_000_000_000n as never);
    const owner = Keypair.generate();
    // Goals take all of the payment; every goal is nearly empty, so each one takes some.
    chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [0, 0, 10000, 0], order: [0, 1, 2, 3] }), [owner]);
    for (let id = 0; id < 16; id++) chain.send(createGoal({ payer: chain.sponsor.publicKey, owner: owner.publicKey, goalId: id, target: 1n * USDC, unlockAt: 0n }), [owner]);
    chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(UUID), amount: 100n * USDC }), [owner]);
    const payer = Keypair.generate();
    fundAta(chain, payer.publicKey, 500n * USDC);

    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.9"), deps(chain, record(owner.publicKey.toBase58())));
    const body = (await res.json()) as { transaction?: string; message?: string };
    expect(body.transaction, JSON.stringify(body)).toBeTruthy();

    const tx = Transaction.from(Buffer.from(body.transaction!, "base64"));
    tx.partialSign(payer);
    const signatures: Record<string, Uint8Array> = {};
    for (const s of tx.signatures) if (s.signature) signatures[s.publicKey.toBase58()] = s.signature;
    const r = chain.svm.sendTransaction({ messageBytes: tx.serializeMessage(), signatures } as unknown as KitTx);
    const failed = r instanceof FailedTransactionMetadata ? r.toString() + r.meta().logs().join("\n") : null;
    expect(failed).toBeNull();
    const used = Number((r as unknown as { computeUnitsConsumed(): bigint }).computeUnitsConsumed());
    expect(used).toBeLessThan(COMPUTE_UNIT_LIMIT);
  });
});
