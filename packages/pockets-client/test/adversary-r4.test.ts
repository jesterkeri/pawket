// Adversary round 4: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { U64_MAX, deposit, fillGoals, goalPda, payInvoice, previewSplit, profilePda, withdraw } from "../src/index";

describe("builders refuse goalIds they cannot encode as asked", () => {
  const k = Keypair.generate().publicKey;
  const base = { payer: k, payerToken: k, profileOwner: k, cluster: "devnet" as const, amount: 1n };
  it("a typed array of goal ids is encoded as the goals' addresses, not as zeros", () => {
    const goalIds = Uint32Array.from([0, 1]) as unknown as number[];
    const profile = profilePda(k)[0];
    let ix;
    try {
      ix = deposit({ ...base, goalIds, useSplit: true });
    } catch {
      return; // refusing is also faithful
    }
    const goalKeys = ix.keys.slice(8);
    expect(goalKeys.map((x) => (x.pubkey as unknown) instanceof PublicKey && x.pubkey.toBase58())).toEqual([
      goalPda(profile, 0)[0].toBase58(),
      goalPda(profile, 1)[0].toBase58(),
    ]);
  });
  it("same for payInvoice", () => {
    const goalIds = Uint32Array.from([3]) as unknown as number[];
    let ix;
    try {
      ix = payInvoice({ ...base, id: new Uint8Array(16), goalIds });
    } catch {
      return;
    }
    expect(ix.keys[ix.keys.length - 1]!.pubkey).toBeInstanceOf(PublicKey);
  });
});

describe("previewSplit and fillGoals agree with the program for rooms it can never see", () => {
  // The program's rooms are u64 (target.saturating_sub(saved)); a UI that computes target - balance
  // with BigInt gets a negative number when a pocket is over its target.
  it("previewSplit does not pay a negative part or give Spend more than the payment", () => {
    let r;
    try {
      r = previewSplit(1000n, [1000, 0, 0, 0], [-5n, U64_MAX, U64_MAX, U64_MAX]);
    } catch {
      return;
    }
    for (const p of r.parts) expect(p >= 0n).toBe(true);
    expect(r.spend <= 1000n).toBe(true);
  });
  it("fillGoals does not fill a goal with a negative amount", () => {
    let r;
    try {
      r = fillGoals(10n, [-3n, 5n]);
    } catch {
      return;
    }
    for (const p of r) expect(p >= 0n).toBe(true);
  });
});

describe("builders refuse wrong-typed addresses", () => {
  it("withdraw refuses a `to` that is not a PublicKey", () => {
    const k = Keypair.generate().publicKey;
    expect(() => withdraw({ owner: k, cluster: "devnet", to: "not a key" as unknown as PublicKey, pocket: 0, amount: 1n })).toThrow();
  });
});
