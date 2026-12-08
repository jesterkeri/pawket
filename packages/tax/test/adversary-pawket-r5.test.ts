import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("adversary pawket r5", () => {
  // The doc comment that says stampDutyNotice is information only and never deducts
  // anything must sit directly above stampDutyNotice. pctDp was inserted between them,
  // so the comment now documents pctDp and stampDutyNotice has no doc at all.
  it("the stampDutyNotice doc comment is attached to stampDutyNotice, not to pctDp", () => {
    const src = readFileSync(new URL("../src/estimate.ts", import.meta.url), "utf8");
    const doc = src.indexOf("Stamp duty notice for the cash-out screen");
    const fn = src.indexOf("export function stampDutyNotice");
    expect(doc).toBeGreaterThan(0);
    expect(fn).toBeGreaterThan(doc);
    expect(src.slice(doc, fn)).not.toMatch(/function pctDp/);
  });
});
