import { describe, expect, it } from "vitest";
import { estimate, getRules } from "../src";
import type { Account, EstimateInput, Rules } from "../src";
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

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id, accountId: "a", txHash: "tx-self", transferIndex: 0, occurredAt: "2026-06-15T10:00:00Z", direction: "in", kind: "income",
  asset: "USDC", amount: "100", fx: { statutory: cbn("1500", "2026-06-15"), economic: null },
  ...over,
});

describe("adversary taxr2 r15", () => {
  // README `estimate(input, rulesOverride?)`: a rules copy "whose time zone offset (such as +01:00) ... is missing" is
  // refused, and "Each such refusal says the tax rules could not be used." README Input: an offset is valid only "up to
  // +/-14:00", and `us()` refuses +14:30. A rules copy whose time zone offset is +14:30 passes the rules check (its pattern
  // allows 14:59) but no instant can be built with it, so the refusal says "The tax year 2026 is outside the years an
  // estimate can cover", which is untrue (2026 is fine) and blames the input, not the unusable rules.
  it("a rules copy with a time zone offset past +14:00 is refused as unusable rules, not as a bad tax year", () => {
    const rules = structuredClone(getRules("NG", 2026)) as unknown as Rules;
    rules.timezoneOffset = "+14:30";
    const r = estimate(input(), rules);
    expect(r.status).toBe("refused");
    if (r.status !== "refused") return;
    const text = r.reasons.join(" ");
    expect(text).not.toContain("outside the years");
    expect(text).toContain("tax rules could not be used");
  });

  // Task spec: "Money moving between the person's own linked accounts is never income." README Input: "A transfer has one
  // sender and one receiver ... When the two accounts differ, its `in` entry is never income". Here the `out` entry leaves
  // linked account `a` and the `in` entry lands on the same linked account `a`: the person's own money going back to
  // themselves. The own-transfer check requires the two accounts to differ, so the `in` entry marked income is counted and
  // 150,000 naira of the person's own money becomes taxable income. (Arguable reading: the README only forbids it when the
  // accounts differ. The spec sentence has no such exception.)
  it("an out entry and an in entry of one transfer on the same linked account do not make income", () => {
    const e = [entry("in1"), entry("out1", { direction: "out", kind: "own_transfer" })];
    const r = estimate(input({ entries: e as never }));
    if (r.status === "refused") return; // refusing is acceptable
    expect(r.grossIncomeNgn).toBe("0.00");
  });

  // README Output: "If that sync is before the year began, `until` is the start of the year and no income is counted at
  // all, since that account's history proves nothing about the year; the note says so." and the note reads "This estimate
  // counts no income yet". But declared income (README: "Income the user declares through `incomeScope` ... is added to
  // gross income") is still counted, so the note says something untrue: the result's gross income is 1,000,000.00.
  it("the nothing-proven note does not say no income is counted when declared income is counted", () => {
    const old = acct("a", "2025-12-31T20:00:00Z");
    const r = estimate(input({
      asOf: "2026-01-01T10:00:00Z",
      accounts: [old],
      profile: { incomeScope: { allIncomeInLinkedAccounts: false, otherIncomeNgn: "1000000" } },
    }));
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.grossIncomeNgn).toBe("1000000.00");
    const note = r.informational.find((n) => n.kind === "history_cutoff")?.message ?? "";
    expect(note).not.toMatch(/counts no income/);
  });
});
