// Adversary round 5: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { closeGoal, deposit, goalPda, openInvoice, profilePda, withdraw } from "../src/index";

describe("builders refuse values that are not keys instead of turning them into some other key", () => {
  const k = Keypair.generate().publicKey;
  const base = { payer: k, payerToken: k, profileOwner: k, cluster: "devnet" as const, goalIds: [], amount: 1n, useSplit: true };
  const bad: [string, unknown][] = [
    ["undefined", undefined],
    ["null", null],
    ["the number 0", 0],
    ["a 31-byte key (one byte short)", new Uint8Array(31).fill(7)],
    ["an empty array", []],
  ];
  for (const [label, v] of bad) {
    it(`deposit with payerToken ${label}`, () => {
      expect(() => deposit({ ...base, payerToken: v as PublicKey })).toThrow();
    });
    it(`deposit with payer ${label}`, () => {
      expect(() => deposit({ ...base, payer: v as PublicKey })).toThrow();
    });
    it(`withdraw with to ${label}`, () => {
      expect(() => withdraw({ owner: k, cluster: "devnet", to: v as PublicKey, pocket: 0, amount: 1n })).toThrow();
    });
    it(`closeGoal with rentPayer ${label}`, () => {
      expect(() => closeGoal({ owner: k, goalId: 0, rentPayer: v as PublicKey })).toThrow();
    });
    it(`openInvoice with payer ${label}`, () => {
      expect(() => openInvoice({ payer: v as PublicKey, owner: k, id: new Uint8Array(16), amount: 1n })).toThrow();
    });
  }
});

describe("goalIds that are not an array", () => {
  const k = Keypair.generate().publicKey;
  const base = { payer: k, payerToken: k, profileOwner: k, cluster: "devnet" as const, amount: 1n };
  it("a Set of goal ids out of order is refused, not encoded unordered", () => {
    const goalIds = new Set([2, 1]) as unknown as number[];
    let ix;
    try {
      ix = deposit({ ...base, goalIds, useSplit: true });
    } catch {
      return;
    }
    const profile = profilePda(k)[0];
    const goalKeys = ix.keys.slice(8).map((x) => x.pubkey.toBase58());
    expect(goalKeys).toEqual([goalPda(profile, 1)[0].toBase58(), goalPda(profile, 2)[0].toBase58()]);
  });
});
