import { readFileSync } from "node:fs";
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

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id, accountId: "acc", txHash: `H${id}`, transferIndex: 0, occurredAt: "2026-03-05T10:00:00Z", direction: "in", kind: "income",
  asset: "USDC", amount: "10", fx: { statutory: cbn("1500", "2026-03-05"), economic: null }, ...over,
}) as never;

const reasonsOf = (r: ReturnType<typeof estimate>): string => (r.status === "refused" ? r.reasons.join(" | ") : "");

describe("adversary taxr2 r11", () => {
  // README Refusal rules: "A transfer's `in` entry is marked `income` while its `out` entry sits on another linked
  // account: money between the person's own accounts." and the task goal "A note or reason that says something untrue".
  // Here the `out` entry sits on "ghost", which is NOT a linked account (the same refusal says so in its own reason).
  // The estimate is rightly refused, but one reason claims the transfer "leaves your linked account" and is money
  // "moved between your own accounts", which contradicts the other reason that ghost is not one of the linked accounts.
  it("an income entry whose out twin sits on an account that is not linked is not called money between your own accounts", () => {
    const r = estimate(input({
      entries: [
        entry("in1", { txHash: "T1", direction: "in", kind: "income" }),
        entry("out1", { accountId: "ghost", txHash: "T1", direction: "out", kind: "cashout", fx: { statutory: null, economic: null } }),
      ],
    }));
    expect(r.status).toBe("refused");
    const why = reasonsOf(r);
    expect(why).toMatch(/ghost/);
    expect(why).not.toMatch(/leaves your linked account/);
    expect(why).not.toMatch(/between your own accounts/);
  });

  // README Refusal rules: "An account has a gap that overlaps the tax year". The reason must be true: a gap from 2025
  // to 2027 does not lie "inside 2026", it overlaps it. The reason says "inside 2026".
  it("a gap that only partly overlaps the year is not described as inside it", () => {
    const r = estimate(input({
      accounts: [acct("acc", "2026-12-01T11:00:00Z", { gaps: [{ from: "2025-06-01T00:00:00Z", to: "2026-02-01T00:00:00Z" }] })],
    }));
    expect(r.status).toBe("refused");
    expect(reasonsOf(r)).not.toMatch(/inside 2026/);
  });

  // Task goal: "Any README or comment claim the code contradicts." The doc comment that describes how an input value is
  // shown inside a reason ("text as is ... anything else by its kind only") describes `shown`, but it sits above a second
  // doc comment, so it is attached to nothing and `shown` has no doc.
  it("the doc comment about showing an input value in a reason sits directly above the function it describes", () => {
    const src = readFileSync(new URL("../src/estimate.ts", import.meta.url), "utf8");
    const at = src.indexOf("An input value inside a reason");
    expect(at).toBeGreaterThan(-1);
    const after = src.slice(at);
    const next = after.search(/\n(const|function) /);
    expect(after.slice(next + 1)).toMatch(/^const shown\b/);
  });
});
