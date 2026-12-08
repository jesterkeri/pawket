import { describe, expect, it } from "vitest";
import { estimate, getRules } from "../src";
import type { Account, EstimateInput } from "../src";

const acct = (id: string, lastSyncedAt: string): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2020-01-01T00:00:00Z", gaps: [],
});

function input(): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries: [], accounts: [acct("acc", "2026-12-01T11:00:00Z")],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
  };
}

describe("adversary taxr2 r14", () => {
  // README Input, `estimate(input, rulesOverride?)`: "A rules copy whose cited source lacks an id, a citation, an https
  // link or a valid `confidence` ... is refused ... Each such refusal says the tax rules could not be used." A copy with a
  // cited rule missing altogether lacks all of those. The check is `cited.find(bad)` followed by `badSource !== undefined`,
  // so a missing rule (undefined) is found but reads as "nothing found". With no income on chain the estimate then
  // comes back "ok" with a rules copy that has no income rule; the other four missing rules throw inside and are refused
  // as an unreadable INPUT ("The input could not be read (TypeError)"), which blames the person's data for a rules fault.
  it("a rules copy with no virtualAssetIncome rule is refused as unusable rules, not given an estimate", () => {
    const rules = structuredClone(getRules("NG", 2026)) as Record<string, unknown>;
    delete rules.virtualAssetIncome;
    const r = estimate(input(), rules as never);
    expect(r.status).toBe("refused");
    if (r.status === "refused") expect(r.reasons.join(" ")).toMatch(/tax rules could not be used/);
  });

  it.each(["virtualAssetIncome", "valuation", "pit", "rentRelief", "stampDuty"])(
    "a rules copy with no %s rule says the tax rules could not be used, not that the input could not be read",
    (key) => {
      const rules = structuredClone(getRules("NG", 2026)) as Record<string, unknown>;
      delete rules[key];
      const r = estimate(input(), rules as never);
      expect(r.status).toBe("refused");
      if (r.status === "refused") {
        expect(r.reasons.join(" ")).toMatch(/tax rules could not be used/);
        expect(r.reasons.join(" ")).not.toMatch(/input could not be read/);
      }
    },
  );
});
