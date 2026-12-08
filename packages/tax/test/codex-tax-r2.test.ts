import { describe, expect, it } from "vitest";
import { estimate, getRules } from "../src";
import type { Account, EstimateInput, Rules } from "../src";
import { cbn } from "./helpers";

const acct = (id: string): Account => ({ id, label: id, lastSyncedAt: "2026-12-01T11:00:00Z", coverageFrom: "2020-01-01T00:00:00Z", gaps: [] });

const input = (entries: unknown[]): EstimateInput => ({
  country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries: entries as never, accounts: [acct("a")],
  profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
});

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id, accountId: "a", txHash: "tx-1", transferIndex: 0, occurredAt: "2026-06-15T10:00:00Z", direction: "in", kind: "income",
  asset: "USDC", amount: "100", fx: { statutory: cbn("1500", "2026-06-15"), economic: null },
  ...over,
});

const rulesWith = (edit: (r: Rules) => void): Rules => {
  const r = structuredClone(getRules("NG", 2026)) as unknown as Rules;
  edit(r);
  return r;
};

describe("Codex tax review round 2", () => {
  it("same_transfer_with_conflicting_instants_is_refused_before_self_transfer_classification", () => {
    const r = estimate(input([entry("in1"), entry("out1", { direction: "out", kind: "own_transfer", occurredAt: "2025-06-15T10:00:00Z" })]));
    expect(r.status).toBe("refused");
    if (r.status !== "refused") return;
    expect(r.reasons.join(" ")).toContain("disagree on when it happened");
  });

  it("the same instant written with another offset is one transfer", () => {
    const r = estimate(input([entry("in1"), entry("out1", { direction: "out", kind: "own_transfer", occurredAt: "2026-06-15T11:00:00+01:00" })]));
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.grossIncomeNgn).toBe("0.00");
  });

  it("sub_kobo_gap_or_overlap_in_band_rules_is_refused", () => {
    for (const to of ["800000.004", "800000.006"]) {
      const r = estimate(input([]), rulesWith((x) => { (x.pit.bands[0] as { to: string | null }).to = to; }));
      expect(r.status).toBe("refused");
      if (r.status === "refused") expect(r.reasons.join(" ")).toContain("tax rules could not be used");
    }
  });

  it("sparse_band_override_is_refused_as_unusable_rules", () => {
    const r = estimate(input([]), rulesWith((x) => {
      const b = x.pit.bands as unknown[];
      const sparse: unknown[] = new Array(b.length + 1); // a hole at index 1
      b.forEach((v, i) => { sparse[i === 0 ? 0 : i + 1] = v; });
      (x.pit as { bands: unknown[] }).bands = sparse;
    }));
    expect(r.status).toBe("refused");
    if (r.status !== "refused") return;
    const text = r.reasons.join(" ");
    expect(text).toContain("tax rules could not be used");
    expect(text).not.toContain("input could not be read");
  });
});
