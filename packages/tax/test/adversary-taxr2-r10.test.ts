import { describe, expect, it } from "vitest";
import { estimate } from "../src";
import type { Account, EstimateInput } from "../src";
import { cbn, mkt } from "./helpers";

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

describe("adversary taxr2 r10", () => {
  // README Refusal rules: "A refusal reason that says the wrong thing" is a defect (task goals), and the same file says
  // taxYear and country of the wrong kind are "named by its kind". A taxYear that is the text "2026" (what a JSON API
  // or a form gives) is refused with "taxYear must be a whole number, got 2026." That sentence reads as if 2026 were
  // not a whole number. The reason must say the value is text.
  it("a taxYear given as the text 2026 is refused with a reason that says it is text, not 'got 2026'", () => {
    const r = estimate(input({ taxYear: "2026" as never }));
    expect(r.status).toBe("refused");
    const why = reasonsOf(r);
    expect(why).not.toMatch(/got 2026\b/);
    expect(why).toMatch(/text|string/i);
  });

  // README Input: "`staleAfterHours` defaults to 24 when it is missing and must otherwise be a number more than 0 and
  // at most 72". The text "24" is refused with "must be more than 0 and at most 72 hours, got 24.", which says that
  // 24 is outside 0 to 72. The reason must say it is text, not a number.
  it("staleAfterHours given as the text 24 is refused with a reason that says it is text, not 'got 24'", () => {
    const r = estimate(input({ staleAfterHours: "24" as never }));
    expect(r.status).toBe("refused");
    const why = reasonsOf(r);
    expect(why).not.toMatch(/got 24\b/);
    expect(why).toMatch(/text|string/i);
  });

  // README Refusal rules: "An in-year income entry's asset is not in `assetBase` (only USDC today)." and Output: "Any
  // other asset, such as SOL, refuses: only USDC can be valued today." An in-year SOL income entry dated after the
  // snapshot cutoff (the oldest account sync) is not refused: it is counted as "1 later payment is not included yet",
  // which promises that a later sync will include it, when in fact it will then refuse. Quotes are read only for
  // counted entries (README), but the asset check is not a quote check.
  it("an in-year SOL income entry dated after the cutoff is refused, not 'not included yet'", () => {
    const accounts = [acct("a", "2026-03-02T12:00:00Z"), acct("b", "2026-03-03T00:00:00Z")];
    const r = estimate(input({
      asOf: "2026-03-03T01:00:00Z",
      accounts,
      entries: [entry("s", { accountId: "b", asset: "SOL", occurredAt: "2026-03-02T20:00:00Z" })],
    }));
    expect(r.status).toBe("refused");
    expect(reasonsOf(r)).toContain("SOL");
  });

  // README Quote section: the market quote's "sourceUrl any https URL", and the task goal: no URL in the output that is
  // not an https link. "https://[" has no host (new URL throws). It passes the /^https:\/\/\S+$/ check and is echoed in
  // incomeLines[].economicQuote.sourceUrl for a UI to link to.
  it("a market quote sourceUrl that is not a parsable URL is refused, or never echoed", () => {
    const e = entry("a", { fx: { statutory: cbn("1500", "2026-03-05"), economic: mkt("1600", "2026-03-05", { sourceUrl: "https://[" }) } });
    const r = estimate(input({ entries: [e] }));
    if (r.status === "ok") {
      for (const l of r.incomeLines) {
        if (l.economicQuote) expect(() => new URL(l.economicQuote!.sourceUrl)).not.toThrow();
      }
    }
  });
});
