import { describe, expect, it } from "vitest";
import { cbn } from "./helpers";
import { estimate } from "../src";
import type { EstimateInput, LedgerEntry } from "../src";

function inc(id: string, txHash: string, amount = "100"): LedgerEntry {
  return {
    id,
    accountId: "a1",
    txHash,
    transferIndex: 0,
    occurredAt: "2026-05-10T10:00:00Z",
    direction: "in",
    kind: "income",
    asset: "USDC",
    amount,
    fx: { statutory: cbn("1500", "2026-05-10"), economic: null },
  };
}

function input(entries: LedgerEntry[]): EstimateInput {
  return {
    country: "NG",
    taxYear: 2026,
    asOf: "2026-12-01T12:00:00Z",
    entries,
    accounts: [{ id: "a1", label: "Main", lastSyncedAt: "2026-12-01T06:00:00Z", coverageFrom: "2025-01-01T00:00:00Z", gaps: [] }],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
  };
}

describe("adversary pawket r3", () => {
  // Solana transaction ids are base58 signatures and are case-sensitive: "5VER..."
  // and "5ver..." are two different transactions. The duplicate check lowercases the
  // hash (a rule for hex ids), so two real payments of the same amount to the same
  // account are refused as "the same payment listed twice".
  it("does not treat base58 signatures that differ only in case as the same payment", () => {
    const sigA = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
    const sigB = sigA.replace("5VER", "5ver");
    expect(sigA).not.toBe(sigB);
    const r = estimate(input([inc("1", sigA), inc("2", sigB)]));
    expect(r.status).toBe("ok");
  });
});
