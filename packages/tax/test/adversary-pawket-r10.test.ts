import { describe, expect, it } from "vitest";
import { cbn, mkt } from "./helpers";
import { estimate } from "../src";
import type { Account, EstimateInput, LedgerEntry } from "../src";

const acct: Account = { id: "a1", label: "Main", lastSyncedAt: "2026-12-01T06:00:00Z", coverageFrom: "2025-01-01T00:00:00Z", gaps: [] };

function inc(id: string, over: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id, accountId: "a1", txHash: `tx-${id}`, transferIndex: 0, occurredAt: "2026-05-10T10:00:00Z", direction: "in", kind: "income",
    asset: "USDC", amount: "10000", fx: { statutory: cbn("1500", "2026-05-10"), economic: null }, ...over,
  };
}
function input(entries: LedgerEntry[]): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries, accounts: [acct],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
  };
}

describe("adversary pawket r10", () => {
  // README "Output": a line's `assumptionIds` "point to `informational` notes of kind `valuation_basis` ... and
  // `asset_assumption`". An fx_gap_omitted note takes the entry id as its own id, and entry ids are chosen by the
  // calling app, so an entry id equal to a rule note id makes the pointer ambiguous.
  it("an entry id cannot make an assumptionId point at an fx_gap_omitted note", () => {
    const r = estimate(
      input([inc("NG-2026-VA-VALUATION:basis", { fx: { statutory: cbn("1500", "2026-05-10"), economic: mkt("1600", "2026-05-09") } })]),
    );
    if (r.status !== "ok") throw new Error(r.reasons.join("; "));
    for (const id of r.incomeLines[0]!.assumptionIds) {
      const kinds = r.informational.filter((n) => n.id === id).map((n) => n.kind);
      expect(kinds, id).toHaveLength(1);
    }
  });
});
