import { describe, expect, it } from "vitest";
import { cbn, mkt } from "./helpers";
import { estimate } from "../src";
import type { Account, EstimateInput, LedgerEntry } from "../src";

const acct = (id: string, lastSyncedAt: string, over: Partial<Account> = {}): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2020-01-01T00:00:00Z", gaps: [], ...over,
});

function inc(id: string, accountId: string, occurredAt: string, date: string, over: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id, accountId, txHash: `tx-${id}`, transferIndex: 0, occurredAt, direction: "in", kind: "income",
    asset: "USDC", amount: "100", fx: { statutory: cbn("1500", date), economic: null }, ...over,
  };
}

function input(accounts: Account[], entries: LedgerEntry[], over: Partial<EstimateInput> = {}): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries, accounts,
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } }, ...over,
  };
}

describe("adversary taxr2 r3", () => {
  // README Refusal rules: "A quote's `retrievedAt` is before the start of its own `date` (Lagos calendar day ...).
  // This applies to statutory and economic quotes." An instant's year is limited to 1900-2199, so the start of a
  // quote date in year 2300 is NaN and the comparison `retrievedAt < NaN` is false: a market quote "dated" 2300,
  // fetched in 2026, passes and is only reported as another-day (fx_gap_omitted).
  it("an economic quote dated after its own retrievedAt (year 2300) is refused", () => {
    const e = inc("a", "acc", "2026-03-10T10:00:00Z", "2026-03-10", {
      fx: { statutory: cbn("1500", "2026-03-10"), economic: mkt("1600", "2300-01-01", { retrievedAt: "2026-03-10T18:00:00Z" }) },
    });
    const r = estimate(input([acct("acc", "2026-12-01T11:00:00Z")], [e]));
    expect(r.status).toBe("refused");
  });

  // README Output: "`until` is the earliest account's `lastSyncedAt` as written (or the start of the year, if that
  // sync is before it)" and "income is counted up to `until` and no further, even on an account synced later, because
  // the other accounts' history is not proven past it." Account A was last synced an hour BEFORE the year began, so
  // nothing in the year is proven for it. Account B has income at exactly the first instant of the year. The code
  // counts it (occurred > until is false at equality), so a naira figure is returned for a span in which A is unproven.
  it("income at the first instant of the year is not counted when another account was synced before the year", () => {
    const r = estimate(input(
      [acct("a", "2025-12-31T23:00:00+01:00"), acct("b", "2026-01-01T00:20:00+01:00")],
      [inc("x", "b", "2026-01-01T00:00:00+01:00", "2026-01-01", { fx: { statutory: cbn("1500", "2026-01-01", { retrievedAt: "2026-01-01T00:10:00+01:00" }), economic: null } })],
      { asOf: "2026-01-01T00:30:00+01:00" },
    ));
    expect(r.status === "refused" || (r.status === "ok" && r.grossIncomeNgn === "0.00")).toBe(true);
    if (r.status === "ok") {
      expect(r.historyComplete.until).toBe("2026-01-01T00:00:00+01:00");
      expect(r.grossIncomeNgn).toBe("0.00");
    }
  });
});
