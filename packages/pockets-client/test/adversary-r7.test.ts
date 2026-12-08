// Adversary round 7: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { initProfile, validShares, validSplit } from "../src/index";

describe("validSplit answers false (as validShares does) for an order that is not a list, instead of throwing", () => {
  const shares = [1000, 1000, 1000, 1000];
  const bad: [string, unknown][] = [
    ["null", null],
    ["undefined", undefined],
    ["a list-shaped object", { length: 4, 0: 0, 1: 1, 2: 2, 3: 3 }],
  ];
  for (const [label, order] of bad) {
    it(`order as ${label}: the builder refuses it, and so must the validator, without a TypeError`, () => {
      const k = Keypair.generate().publicKey;
      expect(() => initProfile({ payer: k, owner: k, cluster: "devnet", shares: shares as never, order: order as never })).toThrow();
      expect(validShares(null as never)).toBe(false); // the same class of input, for shares
      expect(validSplit(shares, order as number[])).toBe(false);
    });
  }
});
