// Adversary round 2 against the pay routes (unit be2e6a1). Each test names the spec rule it checks.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { FailedTransactionMetadata } from "litesvm";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, initProfile, openInvoice } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import { buildPayTransaction } from "../src/lib/pay/build";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { handleInfo, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { GLOBAL_LIMIT, INVOICE_LIMIT, MAX_KEYS, PAYER_LIMIT, RateLimiter } from "../src/lib/pay/ratelimit";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

const record = (wallet: string): PublicInvoiceRecord => ({
  state: "open", id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "NGN", total: 1, dueDate: "2026-12-20",
  issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: "Ada", city: null, wallet },
});

type Put = (a: PublicKey, o: PublicKey, d: Uint8Array) => void;
function world(amount: bigint, payerHolds: bigint) {
  const chain = new Chain();
  chain.svm.airdrop(sponsor.publicKey.toBase58() as never, 10_000_000_000n as never);
  const owner = Keypair.generate();
  chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(UUID), amount }), [owner]);
  const payer = Keypair.generate();
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  payer.publicKey.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(payerHolds, 64);
  d[108] = 1;
  (chain as unknown as { put: Put }).put(associatedTokenAddress(payer.publicKey, DEVNET_MINT), TOKEN_PROGRAM_ID, d);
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
  return { chain, owner, payer, reader };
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

describe("adversary round 2", () => {
  // Spec: "An invoice that is ... already paid ... is refused in plain words", and getPublicInvoiceRecord's own comment:
  // "Whether it has been paid is on chain: the caller checks." handleInfo never reads the chain, so a wallet is shown a
  // normal Pay card for an invoice that was paid a minute ago.
  it("GET on an invoice that is already paid on chain is a refusal, not a Pay card", async () => {
    const w = world(100n * USDC, 500n * USDC);
    const rec = record(w.owner.publicKey.toBase58());
    const built = await buildPayTransaction({ record: rec, account: w.payer.publicKey.toBase58(), cluster: "devnet", sponsor, chain: w.reader });
    expect(built.ok).toBe(true);
    expect(submit(w.chain, (built as { transaction: string }).transaction, w.payer)).toBeNull();
    const again = await buildPayTransaction({ record: rec, account: w.payer.publicKey.toBase58(), cluster: "devnet", sponsor, chain: w.reader });
    expect(again).toMatchObject({ ok: false, reason: "This invoice has already been paid." });

    const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
    const deps: PayDeps = { lookup: async () => ({ ok: true, data: rec }), config: () => loadPayConfig(env), reader: () => w.reader, limits: testLimits() }; // setup change: limits are counted in the database now
    for (const kind of ["pay", "action"] as const) {
      const res = await handleInfo(kind, UUID, "https://pawket.test", deps);
      expect(res.status).not.toBe(200);
    }
  });

  // Spec: ratelimit.ts "Most distinct keys remembered. Past this, new keys are refused rather than the memory growing."
  // One request names three keys (global, invoice, payer), all checked against the size before any is added.
  it("the limiter never remembers more than MAX_KEYS keys", () => {
    const l = new RateLimiter(() => 0);
    const lim = { max: 5, windowMs: 1000 };
    for (let i = 0; i < MAX_KEYS - 1; i++) l.take([[`k${i}`, lim]]);
    l.take([["global", GLOBAL_LIMIT], ["invoice:x", INVOICE_LIMIT], ["payer:y", PAYER_LIMIT]]);
    expect((l as unknown as { hits: Map<string, number[]> }).hits.size).toBeLessThanOrEqual(MAX_KEYS);
  });
});
