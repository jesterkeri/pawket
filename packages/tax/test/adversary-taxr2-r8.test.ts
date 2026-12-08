import { describe, expect, it } from "vitest";
import { estimate } from "../src";
import type { Account, EstimateInput } from "../src";
import { cbn } from "./helpers";

const acct = (id: string, lastSyncedAt: string, over: Partial<Account> = {}): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2020-01-01T00:00:00Z", gaps: [], ...over,
});

function input(over: Partial<EstimateInput> = {}): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries: [], accounts: [acct("acc", "2026-12-01T11:00:00Z")],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } }, ...over,
  };
}

describe("adversary taxr2 r8", () => {
  // README Input, size limits: "at most ... 1,000,000 values in all (a list counts by its length, filled or not)".
  // An unknown extra list of 600,000 filled numbers is 600,000 values by its length, well inside the limit. The walk
  // counts the list by its length and then counts every element again as it visits it, so a filled list is counted
  // twice and this valid input is refused as "more than 1000000 values".
  it("a filled list of 600,000 values is within the 1,000,000 value limit and is not refused", () => {
    const i: any = input();
    i.extra = new Array(600_000).fill(0);
    const r = estimate(i);
    expect(r.status).toBe("ok");
  });

  // README Refusal rules: "a `sourceUrl` that is not an https URL without spaces or is outside that provider's
  // `urlPrefix`". A URL that starts with the CBN prefix but contains a space is refused for the space, yet the reason
  // says only that it "must start with" the prefix, which it does. The reason says the wrong thing.
  it("a CBN sourceUrl with a space is refused with a reason that mentions the space", () => {
    const e = {
      id: "e1", accountId: "acc", txHash: "h1", transferIndex: 0, occurredAt: "2026-06-01T10:00:00Z", direction: "in" as const,
      kind: "income" as const, asset: "USDC", amount: "10",
      fx: { statutory: cbn("1500", "2026-06-01", { sourceUrl: "https://www.cbn.gov.ng/rates/Exch Rate.html" }), economic: null },
    };
    const r = estimate(input({ entries: [e] }));
    expect(r.status).toBe("refused");
    if (r.status === "refused") expect(r.reasons.join(" ")).toMatch(/space/i);
  });
});
