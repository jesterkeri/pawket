import { describe, expect, it } from "vitest";
import { estimate } from "../src";
import type { EstimateInput } from "../src";

function input(lastSyncedAt: string, staleAfterHours: number): EstimateInput {
  return {
    country: "NG",
    taxYear: 2026,
    asOf: "2026-12-01T12:00:00Z",
    entries: [],
    accounts: [{ id: "a1", label: "Main", lastSyncedAt, coverageFrom: "2025-01-01T00:00:00Z", gaps: [] }],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
    staleAfterHours,
  };
}

describe("adversary pawket r6", () => {
  // README: refuse when lastSyncedAt "is older than staleAfterHours". A sync exactly
  // 2.3 hours (138 minutes) old is not older than 2.3 hours. The code computes
  // 2.3 * 3_600_000 = 8279999.999999999 in floating point, so the exact boundary is refused.
  it("accepts a sync exactly staleAfterHours old when the hours are fractional (2.3h = 138 min)", () => {
    const r = estimate(input("2026-12-01T09:42:00Z", 2.3));
    expect(r.status).toBe("ok");
  });
});
