// Adversary round 15 against the pay routes (unit e800ee5). Each test fails against that commit for a real defect.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import { amountsAgree } from "../src/lib/pay/build";
import type { ChainReader } from "../src/lib/pay/chain";
import { CLIENT_LIMIT, loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, type PayDeps } from "../src/lib/pay/handlers";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };

const usd = (total: number): PublicInvoiceRecord => ({
  state: "open", id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "USD", total, dueDate: "2026-12-20",
  issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: "Ada", city: null, wallet: Keypair.generate().publicKey.toBase58() },
});

describe("adversary round 15", () => {
  // Spec (AGENTS.md): "For a USD invoice the stored total in base units (6 decimals, exact) must equal the on-chain amount,
  // otherwise 'being updated, try again shortly'." and the product rule "Refuse when the database amount differs from the
  // on-chain amount". The database holds 10000000000.000001 dollars (10_000_000_000_000_001 base units) and the chain holds
  // 10_000_000_000_000_002. As a JS number the stored total cannot tell the two apart (doubles at 1e10 are 1.9e-6 apart),
  // yet baseUnits() accepts any total up to 1e12 and rounds it to ...002, so the two "agree" and the sponsor signs for an
  // amount the database does not say. A total that a double cannot hold exactly must be refused, not rounded.
  it("a stored total a double cannot hold exactly is not read as agreeing with a different on-chain amount", () => {
    const stored = Number("10000000000.000001"); // what the database's numeric 10000000000.000001 becomes in JS
    expect(amountsAgree(usd(stored), 10_000_000_000_000_002n)).not.toBeNull();
  });

  // Config (CLIENT_LIMIT): "Every POST counts, whatever its outcome." and product rule "Each request is counted against
  // per-client and global attempt limits at the start". A POST whose body is not JSON (or has no account) is answered 400
  // before countAttempt, so one client can send any number of them: each holds a function open for up to BODY_DEADLINE_MS
  // (a body that dribbles) and none is ever counted or refused.
  it("a client that keeps sending POSTs with a bad body is eventually refused as too busy", async () => {
    const reader: ChainReader = { getAccounts: async () => [], latestBlockhash: async () => "x" };
    const deps: PayDeps = { lookup: async () => ({ ok: true, data: usd(1) }), config: () => loadPayConfig(env), reader: () => reader, limits: testLimits() };
    let last = 0;
    for (let i = 0; i < CLIENT_LIMIT.max + 1; i++) {
      const req = new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: "this is not json", headers: { "x-real-ip": "198.51.100.77" } });
      last = (await handleBuild("pay", UUID, req, deps)).status;
    }
    expect(last).toBe(429);
  });
});
