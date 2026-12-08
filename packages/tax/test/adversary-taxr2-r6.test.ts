import { describe, expect, it } from "vitest";
import { estimate } from "../src";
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

describe("adversary taxr2 r6", () => {
  // README Input, size limits: "at most ... 1,000,000 values in all (a list counts by its length, filled or not)".
  // Two unknown extra lists of 600,000 slots each are 1,200,000 values by length, but the walk counts only filled
  // slots and checks each list's length alone against the limit, so the input is accepted.
  it("two sparse lists of 600,000 slots exceed the 1,000,000 value limit and are refused", () => {
    const i: any = input();
    i.extraA = new Array(600_000);
    i.extraB = new Array(600_000);
    expect(estimate(i).status).toBe("refused");
  });

  // README Design: "never hangs"; task spec: each call finishes in under 1 second on any input within the documented
  // limits; README Input: "a list counts by its length, filled or not". Each entry's `kind` is a 1,000,000 slot list
  // (600,000,000 values by length in all). Nothing stops it, and every unknown-kind refusal reason stringifies the
  // list into a 1 MB string. 600 entries take over a second. One list is shared by every entry only so the test
  // itself does not need 4.8 GB for 600 separate lists; the walk's visited set also counts a shared list once.
  it("600 entries whose kind is a 1,000,000 slot list are refused in under a second", () => {
    const entries: any[] = [];
    const kind = new Array(1_000_000);
    for (let n = 0; n < 600; n++) {
      entries.push({
        id: `e${n}`, accountId: "acc", txHash: `h${n}`, transferIndex: 0, occurredAt: "2026-06-01T10:00:00Z", direction: "in",
        kind, asset: "USDC", amount: "1", fx: {},
      });
    }
    const i = input({ entries });
    const t0 = performance.now();
    const r = estimate(i);
    const ms = performance.now() - t0;
    expect(r.status).toBe("refused");
    expect(ms).toBeLessThan(1000);
  });
});
