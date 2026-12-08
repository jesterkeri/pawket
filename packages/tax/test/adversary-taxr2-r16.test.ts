import { describe, expect, it } from "vitest";
import { estimate } from "../src";
import type { Account, EstimateInput } from "../src";
import { cbn } from "./helpers";

const acct = (id: string, lastSyncedAt: string): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2020-01-01T00:00:00Z", gaps: [],
});

function input(over: Partial<EstimateInput> = {}): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries: [], accounts: [acct("a", "2026-12-01T11:00:00Z")],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
    ...over,
  };
}

describe("adversary taxr2 r16", () => {
  // README Output: "If that sync is before the year began, `until` is the start of the year and no income from the accounts
  // is counted at all ... the note says so (income the person declared is still counted, and the note says that too)."
  // and "Income the user declares through `incomeScope` ... is added to gross income". The same untruth exists in the
  // ordinary cutoff note (one account synced earlier than another): it says "This estimate counts income up to <sync>
  // ... Income after that is not counted yet", while the declared income (a figure for the whole year, not tied to any
  // sync) is counted in full in gross income. Pass 15 fixed only the nothing-proven branch of the note.
  it("the ordinary history cutoff note says declared income is still counted", () => {
    const e = {
      id: "e1", accountId: "a", txHash: "tx1", transferIndex: 0, occurredAt: "2026-06-15T10:00:00Z", direction: "in", kind: "income",
      asset: "USDC", amount: "100", fx: { statutory: cbn("1500", "2026-06-15"), economic: null },
    };
    const r = estimate(
      input({
        entries: [e] as never,
        accounts: [acct("a", "2026-12-01T11:00:00Z"), acct("b", "2026-11-30T20:00:00Z")],
        profile: { incomeScope: { allIncomeInLinkedAccounts: false, otherIncomeNgn: "1000000" } },
      }),
    );
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.historyComplete.wholeYear).toBe(false);
    expect(r.grossIncomeNgn).toBe("1150000.00");
    const note = r.informational.find((n) => n.kind === "history_cutoff")!;
    expect(note.message).toMatch(/declared/i);
  });
});
