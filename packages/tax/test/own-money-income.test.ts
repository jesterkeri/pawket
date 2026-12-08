// Money moved between the person's own linked accounts is never income.
import { describe, expect, it } from "vitest";
import { cbn } from "./helpers";
import { estimate } from "../src";
import type { Account, EstimateInput, LedgerEntry } from "../src";

const acct = (id: string): Account => ({ id, label: id, lastSyncedAt: "2026-12-01T11:00:00Z", coverageFrom: "2020-01-01T00:00:00Z", gaps: [] });
const entry = (id: string, accountId: string, direction: "in" | "out", kind: LedgerEntry["kind"]): LedgerEntry => ({
  id, accountId, txHash: "tx-1", transferIndex: 0, occurredAt: "2026-03-10T10:00:00Z", direction, kind,
  asset: "USDC", amount: "100", fx: { statutory: cbn("1500", "2026-03-10"), economic: null },
});
const input = (entries: LedgerEntry[]): EstimateInput => ({
  country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries, accounts: [acct("a"), acct("b")],
  profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
});

describe("a transfer between linked accounts", () => {
  it("whose in entry is marked income is refused, naming both entries", () => {
    const r = estimate(input([entry("out1", "a", "out", "own_transfer"), entry("in1", "b", "in", "income")]));
    expect(r.status).toBe("refused");
    if (r.status === "refused") expect(r.reasons.join(" ")).toMatch(/in1.*out1/);
  });
  it("marked as an own transfer on both ends is fine and counts nothing", () => {
    const r = estimate(input([entry("out1", "a", "out", "own_transfer"), entry("in1", "b", "in", "own_transfer")]));
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.incomeLines).toHaveLength(0);
  });
  it("income from outside (no out entry) still counts", () => {
    const r = estimate(input([entry("in1", "b", "in", "income")]));
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.incomeLines).toHaveLength(1);
  });
});
