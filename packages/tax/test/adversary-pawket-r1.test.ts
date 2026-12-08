import { describe, expect, it } from "vitest";
import { cbn } from "./helpers";
import { estimate, getRules } from "../src";
import type { EstimateInput, LedgerEntry, Rules } from "../src";

const ASOF = "2026-12-01T12:00:00Z";

function entry(amount: string): LedgerEntry {
  return {
    id: "1",
    accountId: "a1",
    txHash: "tx-1", transferIndex: 0,
    occurredAt: "2026-05-10T10:00:00Z",
    direction: "in",
    kind: "income",
    asset: "USDC",
    amount,
    fx: { statutory: cbn("1500", "2026-05-10"), economic: null },
  };
}

function input(entries: LedgerEntry[]): EstimateInput {
  return {
    country: "NG",
    taxYear: 2026,
    asOf: ASOF,
    entries,
    accounts: [{ id: "a1", label: "Main", lastSyncedAt: "2026-12-01T06:00:00Z", coverageFrom: "2025-01-01T00:00:00Z", gaps: [] }],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
  };
}

describe("adversary pawket r1", () => {
  // Pawket ledger amounts come from Solana token transfers. USDC on Solana has 6
  // decimals (the README says 7, which is Stellar's USDC). A 7 dp amount cannot
  // come from a Solana transfer, so it means the app misread the token amount and
  // the engine must refuse rather than value it.
  it("refuses a USDC amount with 7 decimal places, which Solana USDC cannot carry", () => {
    const r = estimate(input([entry("1.0000001")]));
    expect(r.status).toBe("refused");
  });

  // Rules are data: the output currency comes from the rules file, not a literal.
  it("takes the output currency from the rules, not a hardcoded NGN", () => {
    const base = getRules("NG", 2026)!;
    const rules = { ...base, currency: "XXX" } as Rules;
    // The rate must be quoted in the rules' currency too, so the whole input agrees on it.
    const e = entry("1");
    e.fx.statutory = { ...e.fx.statutory!, quote: "XXX" };
    const r = estimate(input([e]), rules);
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.currency).toBe("XXX");
  });
});
