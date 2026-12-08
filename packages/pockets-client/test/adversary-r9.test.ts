// Adversary round 9. Goal ids are bounded by the program (MAX_GOALS), so a builder given far more of them is
// hostile input of the wrong size; and previewSplit must handle the Goals room the program computes.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  MAX_GOALS, U64_MAX, createGoal, decodeProfile, deposit, goalPda, initProfile, payInvoice, previewSplit, profilePda, vaultPda,
} from "../src/index";
import { Chain, USDC } from "./harness";

describe("goal ids beyond what the program can hold are refused or cheap, not 130 microseconds each", () => {
  const k = Keypair.generate().publicKey;
  const ids = Array.from({ length: 20_000 }, (_, i) => i);

  it("deposit with 20000 goal ids returns or throws in well under a second", () => {
    const t = performance.now();
    try {
      deposit({ payer: k, payerToken: k, profileOwner: k, cluster: "devnet", goalIds: ids, amount: 1n, useSplit: true });
    } catch {
      /* refusing is fine */
    }
    expect(performance.now() - t).toBeLessThan(500);
  });

  it("payInvoice with 20000 goal ids returns or throws in well under a second", () => {
    const t = performance.now();
    try {
      payInvoice({ payer: k, payerToken: k, profileOwner: k, cluster: "devnet", goalIds: ids, amount: 1n, id: new Uint8Array(16) });
    } catch {
      /* refusing is fine */
    }
    expect(performance.now() - t).toBeLessThan(500);
  });

  it("MAX_GOALS is the number the program allows", () => expect(MAX_GOALS).toBe(16));
});

describe("previewSplit takes the Goals room the way the doc says (the sum of the goals' rooms)", () => {
  it("two goals with no limit (target U64_MAX): the program pays, and previewSplit must not throw on their summed room", () => {
    const chain = new Chain();
    const owner = Keypair.generate();
    const payer = Keypair.generate();
    const payerToken = chain.tokenAccount(payer.publicKey, 1_000n * USDC);
    const shares = [4000, 1500, 1000, 500] as const;
    chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares, order: [0, 1, 2, 3] }), [owner]);
    for (let id = 0; id < 2; id++) {
      chain.send(createGoal({ payer: chain.sponsor.publicKey, owner: owner.publicKey, goalId: id, target: U64_MAX, unlockAt: 0n }), [owner]);
    }
    const [profile] = profilePda(owner.publicKey);
    expect(decodeProfile(chain.data(profile)!).goalCount).toBe(2);
    void vaultPda;
    void goalPda;
    const { events } = chain.send(
      deposit({ payer: payer.publicKey, payerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 1], amount: 100n * USDC, useSplit: true }),
      [payer],
    );
    const ev = events[0]!;
    if (ev.name !== "PaymentSplit") throw new Error("expected PaymentSplit");
    // the documented Goals room: the sum of the two goals' rooms (each is U64_MAX - 0)
    const goalsRoom = U64_MAX + U64_MAX;
    const p = previewSplit(100n * USDC, shares, [U64_MAX, U64_MAX, goalsRoom, U64_MAX]);
    expect(p.parts).toEqual([ev.bills, ev.tax, ev.goals, ev.buffer]);
    expect(p.spend).toBe(ev.spend);
  });
});
