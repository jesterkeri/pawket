import { describe, expect, it } from "vitest";
import { estimate, getRules } from "../src";
import type { Account, EstimateInput } from "../src";

const acct = (id: string, lastSyncedAt: string, over: Partial<Account> = {}): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2020-01-01T00:00:00Z", gaps: [], ...over,
});

function input(over: Partial<EstimateInput> = {}): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries: [], accounts: [acct("acc", "2026-12-01T11:00:00Z")],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } }, ...over,
  };
}

const rulesCopy = () => structuredClone(getRules("NG", 2026)!) as any;

describe("adversary taxr2 r5", () => {
  // README Input: "`estimate(input, rulesOverride?)`: ... A rules copy whose cited source lacks an id, a citation, an
  // https link or a valid `confidence` is refused." The valuation rule is a cited source of the rules copy, but its
  // source is only checked when the ledger has an income line, so a copy with a non-https valuation url is accepted on
  // an empty ledger.
  it("a rules copy whose valuation source is not an https link is refused, also on an empty ledger", () => {
    const rules = rulesCopy();
    rules.valuation.url = "http://example.com/not-https";
    expect(estimate(input(), rules).status).toBe("refused");
  });

  // Same README line. The virtual-asset income rule's source is only checked when there is an income line.
  it("a rules copy whose virtual asset income source has an invalid confidence is refused, also on an empty ledger", () => {
    const rules = rulesCopy();
    rules.virtualAssetIncome.confidence = "certain";
    expect(estimate(input(), rules).status).toBe("refused");
  });

  // Same README line. The rent relief source is only checked when the profile has a rent.
  it("a rules copy whose rent relief source has no citation is refused, also when the profile has no rent", () => {
    const rules = rulesCopy();
    rules.rentRelief.citation = "";
    expect(estimate(input(), rules).status).toBe("refused");
  });

  // README Design: estimate "never hangs"; the task brief: each call finishes in under 1 second on any input within the
  // documented limits. README Input limits: "1,000,000 values in all ... no field name longer than 64". One object with
  // 990,000 fields (64-character names) is within every limit. Contradictory scope fields make the refusal reason list
  // every field name, a 60 MB string, and the whole call takes over a second.
  it("an income scope with 990,000 extra fields is refused in under a second", () => {
    const scope: Record<string, unknown> = { allIncomeInLinkedAccounts: true };
    for (let i = 0; i < 990_000; i++) scope["k".repeat(57) + String(i).padStart(7, "0")] = 1;
    const t0 = performance.now();
    const r = estimate(input({ profile: { incomeScope: scope as never } }));
    const ms = performance.now() - t0;
    expect(r.status).toBe("refused");
    expect(ms).toBeLessThan(1000);
  });
});
