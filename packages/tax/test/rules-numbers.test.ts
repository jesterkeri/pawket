// A rules copy (rulesOverride) whose numbers or band ids are bad is refused for that reason.
import { expect, it } from "vitest";
import { estimate, getRules } from "../src";
import type { EstimateInput } from "../src";

const input: EstimateInput = {
  country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries: [],
  accounts: [{ id: "acc", label: "acc", lastSyncedAt: "2026-12-01T11:00:00Z", coverageFrom: "2020-01-01T00:00:00Z", gaps: [] }],
  profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
};
const copy = () => structuredClone(getRules("NG", 2026)!) as any;

it.each([
  ["a band with no id", (r: any) => (r.pit.bands[1].id = ""), "an income tax band"],
  ["a band rate that is not a decimal", (r: any) => (r.pit.bands[0].rate = 0.15), "an income tax band"],
  ["bands that are not a list", (r: any) => (r.pit.bands = {}), "the income tax bands"],
  ["a rent relief cap that is not a decimal", (r: any) => (r.rentRelief.capNgn = "lots"), "rent relief"],
  ["a stamp duty rate that is not a decimal", (r: any) => (r.stampDuty.rate = null), "stamp duty"],
  ["a stamp duty rule that does not say who bears it", (r: any) => (r.stampDuty.borneBy = "someone"), "who bears the duty"],
])("%s is refused by name", (_, spoil, what) => {
  const r = copy();
  spoil(r);
  const out = estimate(input, r);
  expect(out.status).toBe("refused");
  expect(out.status === "refused" && out.reasons[0]).toContain(what);
});

it("the registry's own rules pass the check", () => {
  expect(estimate(input, copy()).status).not.toBe("refused");
});
