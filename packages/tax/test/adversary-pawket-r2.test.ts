import { describe, expect, it } from "vitest";
import { cbn } from "./helpers";
import { estimate, getRules, stampDutyNotice } from "../src";
import type { EstimateInput, Rules } from "../src";

const rulesWith = (f: (r: any) => void): Rules => {
  const r = structuredClone(getRules("NG", 2026)!) as any;
  f(r);
  return r;
};

function input(profile: EstimateInput["profile"]): EstimateInput {
  return {
    country: "NG",
    taxYear: 2026,
    asOf: "2026-12-01T12:00:00Z",
    entries: [
      {
        id: "1",
        accountId: "a1",
        txHash: "tx-1", transferIndex: 0,
        occurredAt: "2026-05-10T10:00:00Z",
        direction: "in",
        kind: "income",
        asset: "USDC",
        amount: "1",
        fx: { statutory: cbn("1500", "2026-05-10"), economic: null },
      },
    ],
    accounts: [{ id: "a1", label: "Main", lastSyncedAt: "2026-12-01T06:00:00Z", coverageFrom: "2025-01-01T00:00:00Z", gaps: [] }],
    profile,
  };
}

describe("adversary pawket r2", () => {
  // Rules are data, currency included: the declared-income note must not
  // print a literal naira sign when the rules' currency is something else.
  it("declared income note takes its currency from the rules, not a literal N", () => {
    const rules = rulesWith((r) => {
      r.currency = "XXX";
    });
    const i = input({ incomeScope: { allIncomeInLinkedAccounts: false, otherIncomeNgn: "100" } });
    i.entries[0]!.fx.statutory = cbn("1500", "2026-05-10", { quote: "XXX" });
    const r = estimate(i, rules);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    const note = r.informational.find((n) => n.kind === "declared_income")!;
    expect(note.message).not.toMatch(/^N100\.00/);
  });

  // The stamp duty rate is law data. A rate of 0.125% (0.00125) must be shown
  // as 0.125, not rounded to 0.13, which states a different rate.
  it("stampDutyNotice shows a 0.00125 rate as 0.125 percent, not 0.13", () => {
    const n = stampDutyNotice(rulesWith((r) => {
      r.stampDuty.rate = "0.00125";
    }));
    // Setup change (tax r2 revision): the notice can now be a refusal, so narrow the type first.
    if (n.status !== "requires_review") throw new Error(n.reasons.join(" "));
    expect(n.ratePct).not.toBe("0.13");
    expect(Number(n.ratePct)).toBe(0.125);
  });
});
