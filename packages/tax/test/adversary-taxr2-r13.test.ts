import { describe, expect, it } from "vitest";
import { estimate, getRules } from "../src";
import type { Account, EstimateInput } from "../src";
import { cbn } from "./helpers";

const acct = (id: string, lastSyncedAt: string): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2020-01-01T00:00:00Z", gaps: [],
});

function input(withIncome: boolean): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z",
    entries: withIncome
      ? [{
          id: "e1", accountId: "acc", txHash: "H1", transferIndex: 0, occurredAt: "2026-03-05T10:00:00Z", direction: "in", kind: "income",
          asset: "USDC", amount: "10", fx: { statutory: cbn("1500", "2026-03-05"), economic: null },
        } as never]
      : [],
    accounts: [acct("acc", "2026-12-01T11:00:00Z")],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
  };
}

// Mutates a structured clone of the 2026 rules, as the README says a test does ("pass a copy ... as estimate's second argument").
const rulesWith = (mutate: (r: any) => void) => {
  const r: any = structuredClone(getRules("NG", 2026));
  mutate(r);
  return r;
};

describe("adversary taxr2 r13", () => {
  // README Refusal rules: "Anything it cannot prove is refused with plain, true and short reasons", and for `estimate`'s
  // second argument: "A rules copy whose cited source lacks an id ... is refused". A rules copy IS refused when it lacks
  // a source, but the reason is picked by where the code happens to throw. When the copy has no `notModelled` list (the
  // spread in the cited-source check throws), or `valuation.statutoryProviders` or `valuation.assetBase` is not usable,
  // the backstop answers "The input could not be read (TypeError). Check that it matches the documented structure."
  // The input is a valid empty or one-payment ledger; the fault is in the rules copy. The reason is untrue about the
  // person's input, and sends the caller to fix the wrong thing. Compare the sibling refusal for a bad rule source:
  // "The tax rules could not be used: ...".
  const cases: [string, boolean, (r: any) => void][] = [
    ["notModelled is missing", false, (r) => { delete r.notModelled; }],
    ["notModelled is not a list", false, (r) => { r.notModelled = null; }],
    ["valuation.statutoryProviders is not a list", true, (r) => { r.valuation.statutoryProviders = null; }],
    ["valuation.assetBase is missing", true, (r) => { delete r.valuation.assetBase; }],
  ];
  for (const [name, withIncome, mutate] of cases) {
    it(`a rules copy where ${name} is refused as a rules fault, not as unreadable input`, () => {
      const r = estimate(input(withIncome), rulesWith(mutate));
      expect(r.status).toBe("refused");
      const text = r.status === "refused" ? r.reasons.join(" | ") : "";
      expect(text).not.toMatch(/The input could not be read/);
      expect(text).toMatch(/tax rules/i);
    });
  }
});
