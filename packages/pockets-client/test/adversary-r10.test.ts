// Adversary round 10. A refused value must be refused cheaply: the error message must not format a huge
// BigInt (decimal conversion costs seconds) when the caller passed one of the wrong size.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { createGoal, deposit, moveBetween, setTargets } from "../src/index";

const k = Keypair.generate().publicKey;
// 2.5 MB of 1 bits: far beyond any u64 or i64, and building it is cheap (a shift and a subtraction)
const huge = (1n << 20_000_000n) - 1n;

function ms(fn: () => unknown): number {
  const t = performance.now();
  try {
    fn();
  } catch {
    /* refusing is fine */
  }
  return performance.now() - t;
}

describe("a huge BigInt where a u64, i64, u8 or bool is expected is refused in well under a second", () => {
  it("setTargets bills (u64)", () => {
    expect(ms(() => setTargets({ owner: k, bills: huge, buffer: 0n }))).toBeLessThan(500);
  });
  it("createGoal unlockAt (i64)", () => {
    expect(ms(() => createGoal({ payer: k, owner: k, goalId: 0, target: 0n, unlockAt: huge }))).toBeLessThan(500);
  });
  it("moveBetween from (u8)", () => {
    expect(ms(() => moveBetween({ owner: k, from: huge as unknown as number, to: 1, amount: 1n }))).toBeLessThan(500);
  });
  it("deposit useSplit (bool)", () => {
    expect(ms(() => deposit({ payer: k, payerToken: k, profileOwner: k, cluster: "devnet", goalIds: [], amount: 1n, useSplit: huge as unknown as boolean }))).toBeLessThan(500);
  });
});
