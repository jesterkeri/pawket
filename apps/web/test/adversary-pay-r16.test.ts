// Adversary round 16 against the pay routes (unit c2d8f80). Each test fails against that commit for a real defect.
// Nothing here edits production code.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import { amountsAgree } from "../src/lib/pay/build";
import type { ChainReader } from "../src/lib/pay/chain";
import { handleInfo, type PayDeps } from "../src/lib/pay/handlers";
import { testLimits } from "./pay-limits-env";

const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

const usd = (total: number): PublicInvoiceRecord => ({
  state: "open", id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "USD", total, dueDate: "2026-12-20",
  issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: "Ada", city: null, wallet: Keypair.generate().publicKey.toBase58() },
});

describe("adversary round 16", () => {
  // AGENTS.md: "For a USD invoice the stored total in base units (6 decimals, exact) must equal the on-chain amount,
  // otherwise 'being updated, try again shortly'." Product rule: "Refuse when the database amount differs from the on-chain amount."
  // invoices.total is an unbounded `numeric`, and baseUnits() only refuses totals above Number.MAX_SAFE_INTEGER / 1e6 (about 9.007e9
  // dollars). But above 2^33 dollars (8,589,934,592) neighbouring doubles are 1.9e-6 apart, wider than one base unit, so the stored
  // 8600000000.000001 reaches JS as the double 8600000000.000002 and the check reads it as 8_600_000_000_000_002 base units. A chain
  // amount one base unit away from what the database holds "agrees". The r15 rule (a total a double cannot hold exactly is refused,
  // not rounded) is only half applied: the cap is at 2^53 base units, the exactness limit is 2^33 dollars.
  it("a stored total between 2^33 and 2^53/1e6 dollars, which a double cannot hold exactly, is not read as agreeing with a neighbouring on-chain amount", () => {
    const stored = Number("8600000000.000001"); // what the database's numeric 8600000000.000001 becomes in JS
    expect(amountsAgree(usd(stored), 8_600_000_000_000_002n)).not.toBeNull();
  });

  // AGENTS.md: "The first step of every request, after the configuration check (which reads no database or network), is one atomic
  // attempt count". handleBuild checks the configuration first, but handleInfo (GET on both routes) counts the attempt, which
  // writes to the database, and then reads the invoice from the database, and only then checks the configuration. On a server
  // whose settings are wrong, every GET still writes counters and reads the invoice table before answering "not switched on".
  it("GET: a request on a server with no valid settings counts nothing and reads no invoice", async () => {
    const real = testLimits();
    const calls: string[] = [];
    const deps: PayDeps = {
      lookup: async () => {
        calls.push("lookup");
        return { ok: true, data: usd(1) };
      },
      config: () => {
        throw new Error("no settings");
      },
      reader: () => ({ getAccounts: async () => [], latestBlockhash: async () => "x" }) satisfies ChainReader,
      limits: {
        attempt: (...a) => (calls.push("attempt"), real.attempt(...a)),
        sponsor: (...a) => real.sponsor(...a),
      },
    };
    const res = await handleInfo("pay", UUID, "https://pawket.test", deps, "198.51.100.9");
    expect(res.status).toBe(503);
    expect(calls).toEqual([]);
  });
});
