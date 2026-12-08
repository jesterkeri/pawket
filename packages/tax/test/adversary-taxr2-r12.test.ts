import { describe, expect, it } from "vitest";
import { estimate } from "../src";
import type { Account, EstimateInput } from "../src";

const acct = (id: string, lastSyncedAt: string): Account => ({
  id, label: id, lastSyncedAt, coverageFrom: "2020-01-01T00:00:00Z", gaps: [],
});

function input(): EstimateInput {
  return {
    country: "NG", taxYear: 2026, asOf: "2026-12-01T12:00:00Z", entries: [], accounts: [acct("acc", "2026-12-01T11:00:00Z")],
    profile: { incomeScope: { allIncomeInLinkedAccounts: true } },
  };
}

describe("adversary taxr2 r12", () => {
  // README Refusal rules: "Malformed JSON is refused with a reason, never thrown." and the doc comment on `estimate`:
  // "Malformed JSON must be refused, never thrown. The checks below are meant to catch it first; this is the backstop for
  // anything they miss." The backstop is itself unsafe: it reads `err.name` of whatever was thrown. An input value that is
  // an accessor which throws an error object whose `name` getter also throws makes the backstop throw, so `estimate`
  // throws out of the catch block instead of returning a refusal.
  it("an input whose accessor throws an error with a throwing name is refused, not rethrown", () => {
    const hostile = input() as unknown as Record<string, unknown>;
    Object.defineProperty(hostile, "entries", {
      enumerable: true,
      get() {
        throw Object.create(Error.prototype, {
          name: {
            get() {
              throw new Error("name getter");
            },
          },
        });
      },
    });
    let result: ReturnType<typeof estimate> | undefined;
    let thrown: unknown;
    try {
      result = estimate(hostile as unknown as EstimateInput);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeUndefined();
    expect(result?.status).toBe("refused");
  });
});
