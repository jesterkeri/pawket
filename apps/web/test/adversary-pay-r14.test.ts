// Adversary round 14 against the pay routes (unit 904fded). Each test fails against that commit for a real defect.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, handleInfo, type PayDeps } from "../src/lib/pay/handlers";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };

// public.wallets.address only has check (char_length(address) between 32 and 44), so a stored wallet need not be a key
// ("0", "O", "I" and "l" are not base58 characters). 40 characters, none of them valid.
const NOT_A_KEY = "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl";
const cancelled = (wallet: string | null): PublicInvoiceRecord => ({
  state: "cancelled", id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "USD", total: 100, dueDate: "2026-12-20",
  issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: "Ada", city: null, wallet },
});
const reader: ChainReader = { getAccounts: async (keys) => keys.map(() => null), latestBlockhash: async () => "11111111111111111111111111111111" };
const deps = (rec: PublicInvoiceRecord): PayDeps => ({ lookup: async () => ({ ok: true, data: rec }), config: () => loadPayConfig(env), reader: () => reader, limits: testLimits() });
const post = (account: string) => new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account }), headers: { "x-real-ip": "203.0.113.9" } });
const msg = async (r: Response) => ((await r.json()) as { message?: string }).message;

const CANCELLED = "This invoice was cancelled, so it can't be paid.";

describe("adversary round 14", () => {
  // Spec: "A request for an invoice the database marks cancelled still reads the chain: if the invoice is paid there, the answer is
  // 'already been paid', otherwise 'cancelled'." (apps/web/src/lib/pay/AGENTS.md). With no wallet stored, invoiceAddresses answers
  // cancelled (it has nothing to read); with a stored wallet that is not a key it answers "isn't ready to be paid yet", which is the
  // wrong reason for a cancelled invoice.
  it("POST: a cancelled invoice whose stored wallet is not a key is still refused as cancelled", async () => {
    const payer = Keypair.generate().publicKey.toBase58();
    expect(await msg(await handleBuild("pay", UUID, post(payer), deps(cancelled(null))))).toBe(CANCELLED);
    expect(await msg(await handleBuild("pay", UUID, post(payer), deps(cancelled(NOT_A_KEY))))).toBe(CANCELLED);
  });

  it("GET: a cancelled invoice whose stored wallet is not a key is still refused as cancelled", async () => {
    expect(await msg(await handleInfo("action", UUID, "https://pawket.test", deps(cancelled(null)), "203.0.113.9"))).toBe(CANCELLED);
    expect(await msg(await handleInfo("action", UUID, "https://pawket.test", deps(cancelled(NOT_A_KEY)), "203.0.113.9"))).toBe(CANCELLED);
  });
});
