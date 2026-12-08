import { describe, expect, it } from "vitest";
import { cbn } from "./helpers";
import { estimate } from "../src";
import type { Account, EstimateInput, LedgerEntry } from "../src";

const acct = (id: string, lastSyncedAt: string, over: Partial<Account> = {}): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2020-01-01T00:00:00Z", gaps: [], ...over,
});

function inc(id: string, accountId: string, occurredAt: string, date: string, over: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id, accountId, txHash: `tx-${id}`, transferIndex: 0, occurredAt, direction: "in", kind: "income",
    asset: "USDC", amount: "100", fx: { statutory: cbn("1500", date), economic: null }, ...over,
  };
}

function input(accounts: Account[], entries: LedgerEntry[], over: Partial<EstimateInput> = {}): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries, accounts,
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } }, ...over,
  };
}

describe("adversary taxr2 r2", () => {
  // README Input: "Instants are compared exactly to the microsecond (the finest Postgres stores)". README Refusal
  // rules: "An account's `lastSyncedAt` is ... after `asOf`". Epoch microseconds are held in a double, which is
  // exact only until about the year 2255, so beyond it one microsecond vanishes and a sync 1 us after asOf passes.
  it("a sync 1 microsecond after asOf is refused, also far in the future", () => {
    const near = estimate(input([acct("a", "2026-12-01T12:00:00.000001Z")], [])); // control: exact today
    expect(near.status).toBe("refused");
    const far = estimate(
      input([acct("a", "3000-01-01T00:00:00.000001Z")], [], { asOf: "3000-01-01T00:00:00.000000Z" }),
    );
    expect(far.status).toBe("refused");
  });

  // README Refusal rules: "An account's `lastSyncedAt` is older than `staleAfterHours` ... before `asOf`", and
  // "`staleAfterHours` is taken as the exact decimal it is written as". A sync 72 hours and 1 microsecond old with a
  // 72 hour limit is stale, yet the lag is rounded to exactly 72 hours once instants pass the double's exact range.
  it("a sync 72h + 1 microsecond old is stale at staleAfterHours 72, also far in the future", () => {
    const near = estimate(
      input([acct("a", "2026-11-28T11:59:59.999999Z")], [], { staleAfterHours: 72 }), // control: exact today
    );
    expect(near.status).toBe("refused");
    const far = estimate(
      input([acct("a", "2999-12-29T00:00:00.000000Z")], [], { asOf: "3000-01-01T00:00:00.000001Z", staleAfterHours: 72 }),
    );
    expect(far.status).toBe("refused");
  });

  // README Design: estimate "never hangs"; the task brief: no input may make `estimate` run for more than 1 second.
  // Size limits allow 2,000,000 values, which is about 660,000 gaps ({ from, to } is 3 values). Each in-year gap
  // costs two instant parses and one refusal reason; the whole refusal takes well over a second.
  it("660,000 gaps inside the year are refused in under a second", () => {
    const gaps = Array.from({ length: 660_000 }, () => ({ from: "2026-03-01T00:00:00Z", to: "2026-04-01T00:00:00Z" }));
    // through JSON, as a real caller's input arrives (distinct objects, no shared references)
    const json = JSON.parse(JSON.stringify(input([acct("a", "2026-12-01T06:00:00Z", { gaps })], [])));
    const t = Date.now();
    const r = estimate(json);
    const ms = Date.now() - t;
    expect(r.status).toBe("refused");
    expect(ms).toBeLessThan(1000);
  }, 60_000);

  // Same bound, a valid ledger at the documented maximum, with strings long but within limits:
  // every entry is a distinct, fully valid in-year payment with both quotes.
  // Setup change (tax r2 revision): the limits were lowered to 20,000 entries and 512 characters, so the
  // maximum input is built at those; the assertions are unchanged.
  it("a valid 50,000 entry ledger with long ids and hashes is estimated in under a second", () => {
    const entries = Array.from({ length: 20_000 }, (_, i) =>
      inc(String(i).padStart(512, "e"), "a", "2026-06-01T10:00:00Z", "2026-06-01", {
        txHash: String(i).padStart(512, "t"),
        fx: { statutory: cbn("1500", "2026-06-01"), economic: cbn("1600", "2026-06-01", { provider: "m", sourceUrl: "https://rates.example.com/u" }) },
      }),
    );
    const json = JSON.parse(JSON.stringify(input([acct("a", "2026-12-01T06:00:00Z")], entries)));
    const t = Date.now();
    const r = estimate(json);
    const ms = Date.now() - t;
    expect(r.status).toBe("ok");
    expect(ms).toBeLessThan(1000);
  }, 60_000);
});
