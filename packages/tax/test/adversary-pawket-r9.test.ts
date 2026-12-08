import { describe, expect, it } from "vitest";
import { cbn } from "./helpers";
import { estimate } from "../src";
import type { Account, EstimateInput, LedgerEntry } from "../src";

const ASOF = "2026-12-01T12:00:00Z";
const acct: Account = { id: "a1", label: "Main", lastSyncedAt: "2026-12-01T06:00:00Z", coverageFrom: "2025-01-01T00:00:00Z", gaps: [] };

function inc(id: string, over: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id, accountId: "a1", txHash: `tx-${id}`, transferIndex: 0, occurredAt: "2026-05-10T10:00:00Z", direction: "in", kind: "income",
    asset: "USDC", amount: "10000", fx: { statutory: cbn("1500", "2026-05-10"), economic: null }, ...over,
  };
}
function input(entries: LedgerEntry[], rent?: string): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: ASOF, entries, accounts: [acct],
    profile: { ...(rent === undefined ? {} : { annualRentNgn: rent }), incomeScope: { allIncomeInLinkedAccounts: true } },
  };
}
const kobo = (s: string) => BigInt(s.replace(".", ""));

describe("adversary pawket r9", () => {
  // README "Output": grossIncomeNgn, reliefs, taxableIncomeNgn. Taxable income is gross income less the reliefs,
  // so a relief cannot be larger than the income it relieves. An empty ledger "returns zero income and zero tax".
  it("a rent relief is not shown larger than the income it is taken from", () => {
    // 100 USDC at 1500 = N150,000 gross; rent N5,000,000 gives a N500,000 relief on paper
    const r = estimate(input([inc("1", { amount: "100" })], "5000000"));
    if (r.status !== "ok") throw new Error(r.reasons.join("; "));
    const shown = r.reliefs.reduce((s, x) => s + kobo(x.amountNgn), 0n);
    expect(kobo(r.grossIncomeNgn) - shown).toBe(kobo(r.taxableIncomeNgn));
  });

  // README "Output": "`sources` lists the citation, url and `confidence` of each rule used". A ledger with no
  // income lines used no valuation or virtual-asset income rule (the rent relief rule is likewise left out when unused).
  it("an empty ledger does not cite the virtual-asset income and valuation rules as used", () => {
    const r = estimate(input([]));
    if (r.status !== "ok") throw new Error(r.reasons.join("; "));
    expect(r.incomeLines).toEqual([]);
    const ids = r.sources.map((s) => s.ruleId);
    expect(ids).not.toContain("NG-2026-VA-INCOME");
    expect(ids).not.toContain("NG-2026-VA-VALUATION");
  });
});
