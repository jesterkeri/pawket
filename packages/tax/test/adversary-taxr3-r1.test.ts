import { describe, expect, it } from "vitest";
import { estimate } from "../src";
import type { Account, EstimateInput } from "../src";
import { cbn, mkt } from "./helpers";

const acct = (id: string, lastSyncedAt: string): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2020-01-01T00:00:00Z", gaps: [],
});

function input(over: Partial<EstimateInput> = {}): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries: [], accounts: [acct("a", "2026-12-01T11:00:00Z")],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
    ...over,
  };
}

describe("adversary taxr3 r1", () => {
  // AGENTS.md Code Review Rules: "each warm call finishes in under 1 second on any input within the documented
  // limits." README Size limits: at most 20,000 entries and no string longer than 512 characters. A market quote's
  // sourceUrl may be "any https URL", and isHttps() runs `new URL` on it for every counted entry. A 481 character
  // URL of 240 CJK host labels is within every documented limit but costs milliseconds per parse, so 20,000 entries
  // that carry one take several seconds (1.2 s to 4.5 s on the machine this was written on, against a 1 s rule).
  it("20,000 income entries with a long internationalised market sourceUrl are estimated in under a second", () => {
    // changed with the fix: checked URLs are printable ASCII (README), so the long host is given in its xn-- form,
    // the most labels that fit in 512 characters; the Unicode form is refused, as the last lines check.
    const unicode = `https://${"é.".repeat(240)}`;
    const url = `https://${"xn--9ca.".repeat(63)}`;
    expect(url.length).toBeLessThanOrEqual(512);
    const entries = Array.from({ length: 20_000 }, (_, i) => ({
      id: `e${i}${"i".repeat(400)}`, accountId: "a", txHash: `tx${i}${"h".repeat(400)}`, transferIndex: 0, occurredAt: "2026-06-15T10:00:00Z", direction: "in", kind: "income",
      asset: "USDC", amount: "100.123456", fx: { statutory: cbn("1500.123456789012345678", "2026-06-15"), economic: mkt("1600.123456789012345678", "2026-06-15", { sourceUrl: url }) },
    }));
    // a warm call: the module, the regexes and the URL parser have all run once already
    estimate(input({ entries: entries as never }));
    const t0 = performance.now();
    const r = estimate(input({ entries: entries as never }));
    const ms = performance.now() - t0;
    expect(r.status).toBe("ok");
    expect(ms).toBeLessThan(1000);
    const t1 = performance.now();
    const refused = estimate(input({ entries: entries.map((e) => ({ ...e, fx: { ...e.fx, economic: { ...e.fx.economic, sourceUrl: unicode } } })) as never }));
    expect(performance.now() - t1).toBeLessThan(1000);
    expect(refused.status).toBe("refused");
  });
});
