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
function input(entries: LedgerEntry[], over: Partial<EstimateInput> = {}): EstimateInput {
  return { country: "NG", taxYear: 2026, asOf: ASOF, entries, accounts: [acct], profile: { annualRentNgn: "1000000", incomeScope: { allIncomeInLinkedAccounts: true } }, ...over };
}

describe("adversary pawket r8", () => {
  // README: "bands, reliefs and income lines carry a ruleId, and sources lists the citation, url and
  // confidence of each rule used, so the UI can badge secondary sources."
  it("every ruleId on a band, relief or income line resolves to an entry in sources", () => {
    const r = estimate(input([inc("1")]));
    if (r.status !== "ok") throw new Error(r.reasons.join("; "));
    const known = new Set(r.sources.map((s) => s.ruleId));
    const used = [
      ...r.bands.filter((b) => b.taxableInBand !== "0.00").map((b) => b.ruleId),
      ...r.reliefs.map((x) => x.ruleId),
      ...r.incomeLines.map((l) => l.ruleId),
    ];
    expect(used.filter((id) => !known.has(id))).toEqual([]);
  });
});
