import { describe, expect, it } from "vitest";
import { cbn } from "./helpers";
import { estimate, getRules, stampDutyNotice } from "../src";
import type { Account, EstimateInput, LedgerEntry } from "../src";

const acct = (id: string, lastSyncedAt: string, over: Partial<Account> = {}): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2025-01-01T00:00:00Z", gaps: [], ...over,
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

describe("adversary taxr2 r1", () => {
  // README "Output": "`until` is the earliest account's `lastSyncedAt` ... and an `informational` note of kind
  // `history_cutoff` says income after it is not counted yet." Account b's entry is dated after account a's sync
  // (the earliest), yet it is counted, so the stated span misstates what the estimate covers.
  it("income dated after historyComplete.until is not counted", () => {
    const r = estimate(
      input(
        [acct("a", "2026-12-01T06:00:00Z"), acct("b", "2026-12-01T11:00:00Z")],
        [inc("late", "b", "2026-12-01T09:00:00Z", "2026-12-01", { fx: { statutory: cbn("1500", "2026-12-01", { retrievedAt: "2026-12-01T10:00:00Z" }), economic: null } })],
      ),
    );
    if (r.status !== "ok") throw new Error(r.reasons.join("; "));
    expect(r.historyComplete.until).toBe("2026-12-01T06:00:00Z");
    expect(r.incomeLines.map((l) => l.entryId)).not.toContain("late");
  });

  // README "Output": `historyComplete` "is the span of history the estimate is proven complete for. `from` is the
  // start of the tax year." A span that ends before it starts proves nothing, yet the estimate is "ok" with zero tax.
  it("historyComplete never ends before it starts", () => {
    const r = estimate(
      input([acct("a", "2025-12-31T23:30:00+01:00", { coverageFrom: "2020-01-01T00:00:00Z" })], [], {
        asOf: "2026-01-01T10:00:00+01:00",
      }),
    );
    if (r.status === "refused") return; // refusing is a valid answer
    expect(Date.parse(r.historyComplete.until)).toBeGreaterThanOrEqual(Date.parse(r.historyComplete.from));
  });

  // README "Refusal rules": "`staleAfterHours` is not a number more than 0 and at most 72". null is not a number,
  // and "a malformed field" must not be "replaced by a default".
  it("staleAfterHours: null is refused, not replaced by 24", () => {
    const r = estimate(input([acct("a", "2026-12-01T06:00:00Z")], [], { staleAfterHours: null as unknown as number }));
    expect(r.status).toBe("refused");
  });

  // README API: stampDutyNotice returns a refusal "when the rules it is given cannot be read"; Output: sources carry
  // "citation, url and confidence" and the contract is an https url. A non-https url is passed straight through.
  it("stampDutyNotice refuses a source url that is not https", () => {
    const base = structuredClone(getRules("NG", 2026)!) as any;
    base.stampDuty.url = "javascript:alert(1)";
    const n = stampDutyNotice(base);
    expect(n.status).toBe("refused");
  });

  // README "Design": estimate "never hangs". A sparse gaps list passes the value count (Object.keys is empty) but
  // `every` and `for..of` then walk every index.
  it("a huge sparse gaps list is refused fast", () => {
    const a = acct("a", "2026-12-01T06:00:00Z");
    (a as any).gaps = new Array(400_000_000);
    const t = Date.now();
    estimate(input([a], []));
    expect(Date.now() - t).toBeLessThan(1000);
  }, 60_000);

  // README Input: "`otherIncomeNote` is text of at most 200 characters". 150 emoji are 150 characters
  // (300 UTF-16 units) and must be accepted.
  it("a 150-character emoji note is accepted", () => {
    const r = estimate(
      input([acct("a", "2026-12-01T06:00:00Z")], [], {
        profile: { incomeScope: { allIncomeInLinkedAccounts: false, otherIncomeNgn: "1000", otherIncomeNote: "😀".repeat(150) } },
      }),
    );
    expect(r.status).toBe("ok");
  });
});
