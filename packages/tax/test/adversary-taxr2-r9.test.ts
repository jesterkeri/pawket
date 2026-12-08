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

describe("adversary taxr2 r9", () => {
  // README Design: "never hangs"; task spec: each call finishes in under 1 second on any input within the documented
  // limits. README Input, size limits: "1,000,000 values in all ... no string longer than 512 characters ... nested
  // no more than 5 levels". A `taxYear` that is a list of 990,000 strings of 512 characters is within every limit
  // (990,001 values, depth 1). The "taxYear must be a whole number, got ..." reason runs JSON.stringify on it, one
  // 510 MB string, so one refusal takes over a second. (`asOf` and the rest go through `shown`, which never
  // stringifies a list; this line and the country line do not.)
  it("a taxYear that is a list of 990,000 strings of 512 characters is refused with a short reason, in under a second", () => {
    const s = "x".repeat(512);
    const i = input({ taxYear: new Array(990_000).fill(s) as never });
    const t0 = performance.now();
    const r = estimate(i);
    const ms = performance.now() - t0;
    expect(r.status).toBe("refused");
    // deterministic: the reason must not repeat the input (it is hundreds of MB)
    if (r.status === "refused") expect(r.reasons.join("").length).toBeLessThan(10_000);
    // machine dependent: about 1.0 to 1.3 s here
    expect(ms).toBeLessThan(1000);
  }, 60_000);

  // Same README lines, the country line: "country must be a string, got <JSON of country>".
  it("a country that is a list of 990,000 strings of 512 characters is refused with a short reason, in under a second", () => {
    const s = "x".repeat(512);
    const i = input({ country: new Array(990_000).fill(s) as never });
    const t0 = performance.now();
    const r = estimate(i);
    const ms = performance.now() - t0;
    expect(r.status).toBe("refused");
    // deterministic: the reason must not repeat the input (it is hundreds of MB)
    if (r.status === "refused") expect(r.reasons.join("").length).toBeLessThan(10_000);
    // machine dependent: about 1.0 to 1.3 s here
    expect(ms).toBeLessThan(1000);
  }, 60_000);

  // Minor. Task spec: "a refusal reason that says the wrong thing". The taxYear reason is "taxYear must be a whole
  // number, got <JSON.stringify(taxYear)>", and JSON.stringify(NaN) is "null". A taxYear of NaN (what Number("abc")
  // gives) is reported as "got null", which names a value the caller did not send.
  it("a NaN taxYear is refused with a reason that does not call it null", () => {
    const r = estimate(input({ taxYear: Number.NaN }));
    expect(r.status).toBe("refused");
    if (r.status === "refused") expect(r.reasons.join(" ")).not.toMatch(/got null/);
  });
});
