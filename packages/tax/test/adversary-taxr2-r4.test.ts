import { describe, expect, it } from "vitest";
import { cbn } from "./helpers";
import { estimate, getRules } from "../src";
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

const A = () => [acct("acc", "2026-12-01T11:00:00Z")];
const T = "2026-03-10T10:00:00Z";
const D = "2026-03-10";

describe("adversary taxr2 r4", () => {
  // README Refusal rules: "A statutory quote that is present but not an object is called malformed." In this README
  // a list is not an object ("`accounts` or `entries` is not a list, an account, gap or entry is not an object").
  // An empty list as the statutory quote is refused, but the reason says "has no provider", not "malformed".
  it("a statutory quote that is a list is called malformed", () => {
    const e = inc("x", "acc", T, D, { fx: { statutory: [] as never, economic: null } });
    const r = estimate(input(A(), [e]));
    expect(r.status).toBe("refused");
    if (r.status === "refused") expect(r.reasons.join(" ")).toContain("malformed");
  });

  // README Refusal rules: "`fx.economic` is present (anything other than `null` or missing ...) but malformed ... It is
  // never silently dropped." A list is not an object, so a list as the market quote is malformed; the reason must
  // say so rather than blame a missing provider.
  it("a market quote that is a list is called malformed", () => {
    const e = inc("x", "acc", T, D, { fx: { statutory: cbn("1500", D), economic: [] as never } });
    const r = estimate(input(A(), [e]));
    expect(r.status).toBe("refused");
    if (r.status === "refused") expect(r.reasons.join(" ")).toContain("malformed");
  });

  // README Input: "`otherIncomeNote` is text of at most 200 characters (Unicode code points)" and Refusal rules:
  // "`otherIncomeNote` is present but ... longer than 200 characters." A note of 200 letters plus 100 trailing
  // spaces is 300 characters long, but the length is measured after trimming, so it is accepted.
  it("a 300-character note (200 letters and 100 spaces) is refused", () => {
    const r = estimate(
      input(A(), [], {
        profile: { incomeScope: { allIncomeInLinkedAccounts: false, otherIncomeNgn: "5", otherIncomeNote: "a".repeat(200) + " ".repeat(100) } },
      }),
    );
    expect(r.status).toBe("refused");
  });

  // README Output: "Every legal note in `informational` ... has its id in `sources` too" and "`sources` lists the
  // citation, url and `confidence` of each rule used"; stampDutyNotice refuses a rule whose source "is not an https
  // link". estimate takes a rules copy too (README Design), yet it passes a non-https url and a made-up confidence
  // straight into `sources` and returns an estimate.
  it("estimate refuses rules whose source is not an https url with a known confidence", () => {
    const bad = structuredClone(getRules("NG", 2026)!) as any;
    bad.pit.url = "javascript:alert(1)";
    bad.pit.confidence = "certain";
    const r = estimate(input(A(), []), bad);
    if (r.status === "ok") {
      for (const s of r.sources) {
        expect(s.url).toMatch(/^https:\/\/\S+$/);
        expect(["primary", "secondary", "single_secondary"]).toContain(s.confidence);
      }
    }
  });

});
