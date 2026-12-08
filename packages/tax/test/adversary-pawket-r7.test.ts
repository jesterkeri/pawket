import { describe, expect, it } from "vitest";
import { cbn } from "./helpers";
import { estimate } from "../src";
import type { Account, EstimateInput, LedgerEntry } from "../src";

const ASOF = "2026-12-01T12:00:00Z";
const acct: Account = { id: "a1", label: "Main", lastSyncedAt: "2026-12-01T06:00:00Z", coverageFrom: "2025-01-01T00:00:00Z", gaps: [] };

function inc(id: string, over: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id, accountId: "a1", txHash: `tx-${id}`, transferIndex: 0, occurredAt: "2026-05-10T10:00:00Z", direction: "in", kind: "income",
    asset: "USDC", amount: "100", fx: { statutory: cbn("1500", "2026-05-10"), economic: null }, ...over,
  };
}
function input(entries: LedgerEntry[], over: Partial<EstimateInput> = {}): EstimateInput {
  return { country: "NG", taxYear: 2026, asOf: ASOF, entries, accounts: [acct], profile: { incomeScope: { allIncomeInLinkedAccounts: true } }, ...over };
}

describe("adversary pawket r7", () => {
  it("duplicate check ignores an income entry with direction out, which never counts as income", () => {
    const r = estimate(input([inc("1", { txHash: "sig" }), inc("2", { txHash: "sig", direction: "out" })]));
    expect(r.status).toBe("ok");
  });
  it("a sync 24h + 0.4ms old is older than 24h, fractional ms are not floored", () => {
    const r = estimate(input([], { asOf: "2026-12-01T12:00:00.0004Z", accounts: [{ ...acct, lastSyncedAt: "2026-11-30T12:00:00.0000Z" }] }));
    expect(r.status).toBe("refused");
  });
  it("a 1ms lag is older than staleAfterHours 2e-7 (0.72 ms)", () => {
    const r = estimate(input([], { asOf: "2026-12-01T12:00:00.001Z", accounts: [{ ...acct, lastSyncedAt: "2026-12-01T12:00:00.000Z" }], staleAfterHours: 2e-7 }));
    expect(r.status).toBe("refused");
  });
});
