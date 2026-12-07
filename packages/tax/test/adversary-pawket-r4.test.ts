import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("adversary pawket r4", () => {
  // Solana signatures are case-sensitive, so the duplicate check compares the hash
  // trimmed but not lowercased (README, "Two income entries share ..."). The comment
  // above the check still says the hash is compared "ignoring hex case", which the
  // code contradicts.
  it("the duplicate-check comment does not claim the hash is compared ignoring case", () => {
    const src = readFileSync(new URL("../src/estimate.ts", import.meta.url), "utf8");
    const idx = src.indexOf("paymentKeys.set(k, e.id)");
    expect(idx).toBeGreaterThan(0);
    const block = src.slice(src.lastIndexOf("const paymentKeys"), idx);
    expect(block).not.toMatch(/hex case|ignoring (hex )?case/i);
    expect(block).not.toMatch(/toLowerCase/);
  });
});
