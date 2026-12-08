// Adversary round 11.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { PROGRAM_ID, deposit, eventAuthorityPda, eventsFromInnerInstructions, initProfile } from "../src/index";
import { Chain, USDC } from "./harness";

describe("eventsFromInnerInstructions refuses data no transaction can carry, instead of decoding it quadratically", () => {
  // README: "They accept only this program's self-CPI whose only account is the event authority."
  // Spec: "Any input that makes a client function hang, run for more than 0.5 seconds ... or that returns garbage instead of throwing."
  // A transaction is at most 1232 bytes, so an instruction's data is under 1700 base58 characters. bs58 decode is
  // quadratic: 40000 'z' characters take about 0.9 s, 100000 take about 5 s, and this instruction has the program id and
  // the event authority, so the guard that skips other programs' data does not apply.
  it("a 40000 character base58 data string on a matching instruction is refused or skipped in under 0.5 s", () => {
    const authority = eventAuthorityPda()[0];
    const keys = [Keypair.generate().publicKey, authority, PROGRAM_ID];
    const inner = [{ index: 0, instructions: [{ programIdIndex: 2, accounts: [1], data: "z".repeat(40_000) }] }];
    const t = performance.now();
    try {
      eventsFromInnerInstructions(inner, keys);
    } catch {
      /* refusing is fine */
    }
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("deposit does not build an instruction that means something other than useSplit", () => {
  // deposit's own doc: "`useSplit: false` only works when the payer is the owner; for anyone else the program splits anyway."
  // Spec: "It never builds an instruction that silently means something other than what the caller asked."
  // Both payer and profileOwner are arguments, so the builder knows the caller's request cannot be honoured.
  it("useSplit false from a payer who is not the profile owner is refused, or really skips the split", () => {
    const chain = new Chain();
    const owner = Keypair.generate();
    const payer = Keypair.generate();
    const payerToken = chain.tokenAccount(payer.publicKey, 100n * USDC);
    chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
    let ix;
    try {
      ix = deposit({ payer: payer.publicKey, payerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [], amount: 10n * USDC, useSplit: false });
    } catch {
      return; // refusing is fine
    }
    const { events } = chain.send(ix, [payer]);
    const ev = events[0]!;
    if (ev.name !== "PaymentSplit") throw new Error("expected PaymentSplit");
    // useSplit false means: everything to Spend
    expect(ev.spend).toBe(10n * USDC);
  });
});
