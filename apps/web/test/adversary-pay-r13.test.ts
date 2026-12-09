// Adversary round 13 against the pay routes (unit 14daed9). Each test fails against that commit for a real defect.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, cancelInvoice, initProfile, invoicePda, openInvoice, payInvoice, profilePda, vaultPda } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import { rpcReader, type ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, handleInfo, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };

type Put = (a: PublicKey, o: PublicKey, d: Uint8Array) => void;
function fund(chain: Chain, wallet: PublicKey, amount: bigint) {
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  wallet.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(amount, 64);
  d[108] = 1;
  (chain as unknown as { put: Put }).put(associatedTokenAddress(wallet, DEVNET_MINT), TOKEN_PROGRAM_ID, d);
}
const raw = (chain: Chain, k: PublicKey) => chain.svm.getAccount(k.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array; programAddress: string; lamports: bigint };
function world(amount = 100n * USDC) {
  const chain = new Chain();
  chain.svm.airdrop(sponsor.publicKey.toBase58() as never, 10_000_000_000n as never);
  const owner = Keypair.generate();
  chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(UUID), amount }), [owner]);
  const reader: ChainReader = {
    async getAccounts(keys) {
      return keys.map((k) => {
        const a = raw(chain, k);
        return a.exists ? { owner: new PublicKey(a.programAddress), data: a.data } : null;
      });
    },
    async latestBlockhash() {
      return chain.svm.latestBlockhash();
    },
  };
  const record = (state: "open" | "cancelled" = "open"): PublicInvoiceRecord => ({
    state, id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "NGN", total: 1, dueDate: "2026-12-20",
    issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: "Ada", city: null, wallet: owner.publicKey.toBase58() },
  });
  return { chain, owner, reader, record };
}
const post = (account: string, ip = "203.0.113.9") => new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account }), headers: { "x-real-ip": ip } });
const deps = (reader: ChainReader, rec: PublicInvoiceRecord): PayDeps => ({ lookup: async () => ({ ok: true, data: rec }), config: () => loadPayConfig(env), reader: () => reader, limits: testLimits() });
const json = async (r: Response) => (await r.json()) as { transaction?: string; message?: string; label?: string };

// A smart-wallet style payer: a program-derived address is off the curve.
const OFF_CURVE = PublicKey.findProgramAddressSync([Buffer.from("smart-wallet")], SystemProgram.programId)[0];

afterEach(() => vi.unstubAllGlobals());

describe("adversary round 13", () => {
  // Spec: "Refusal order: invoice and its on-chain amount, then payer funds, then goal scan." (AGENTS.md, and the product owner's
  // decision). The unsupported-wallet refusal comes before the invoice is read at all (payerKey runs first), so a smart-wallet
  // payer who opens a link that is already paid or cancelled is told to find another wallet, and only after switching learns
  // the invoice could never be paid. The invoice's own state must be refused first.
  it("a paid invoice is refused as paid, even to a payer whose wallet is unsupported", async () => {
    const w = world();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    w.chain.send(payInvoice({ payer: payer.publicKey, payerToken: associatedTokenAddress(payer.publicKey, DEVNET_MINT), profileOwner: w.owner.publicKey, cluster: "devnet", goalIds: [], amount: 100n * USDC, id: onchainInvoiceId(UUID) }), [payer]);
    const res = await handleBuild("pay", UUID, post(OFF_CURVE.toBase58()), deps(w.reader, w.record()));
    const body = await json(res);
    expect(body.transaction).toBeUndefined();
    expect(body.message).toBe("This invoice has already been paid.");
  });

  it("a cancelled invoice is refused as cancelled, even to a payer whose wallet is unsupported", async () => {
    const w = world();
    const res = await handleBuild("pay", UUID, post(OFF_CURVE.toBase58()), deps(w.reader, w.record("cancelled")));
    const body = await json(res);
    expect(body.transaction).toBeUndefined();
    expect(body.message).toBe("This invoice was cancelled, so it can't be paid.");
  });
});
