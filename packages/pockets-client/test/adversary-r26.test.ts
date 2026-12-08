// Adversary round 26: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import { EVENT_IX_TAG, PROGRAM_ID, discriminator, eventAuthorityPda, eventsFromInnerInstructions, setSplit, validShares, validSplit } from "../src/index";

/** A typed array whose own `length` property says something other than its real element count. */
function lying<T extends ArrayBufferView>(t: T, length: number): T {
  Object.defineProperty(t, "length", { value: length });
  return t;
}

describe("the pure validators given a typed array whose own length property lies about its elements", () => {
  // Spec: "Inputs that cannot be encoded faithfully are refused with an error: wrong ranges, wrong lengths, sparse
  // arrays, an object faking its type." and, in split.ts, validShares' doc: "allocate.rs `valid_shares`" over a
  // [u16; 4]. Round 24 made the builders and previewSplit read a typed array's length from the engine (typedArrayLength);
  // validShares and validSplit still read `.length`, so they say "valid" for a list the builders and previewSplit refuse.
  const k = Keypair.generate().publicKey;

  it("validShares is false for five real shares that claim length 4", () => {
    const shares = lying(new Uint16Array([1000, 1000, 1000, 1000, 9]), 4);
    expect(validShares(shares as never)).toBe(false);
  });

  it("validSplit is false for five real order entries that claim length 4", () => {
    const order = lying(new Uint8Array([0, 1, 2, 3, 3]), 4);
    expect(validSplit([1000, 1000, 1000, 1000], order as never)).toBe(false);
  });

  it("validSplit agrees with setSplit: a list setSplit refuses is not valid", () => {
    const shares = lying(new Uint16Array([1000, 1000, 1000, 1000, 9]), 4);
    const order = lying(new Uint8Array([0, 1, 2, 3, 3]), 4);
    let refused = false;
    try {
      setSplit({ owner: k, shares: shares as never, order: order as never });
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
    expect(validSplit(shares as never, order as never)).toBe(false);
  });
});

describe("event reading given a typed array whose own length property lies", () => {
  // Spec: "Event parsing accepts only this program's own self-CPI whose only account is the event authority" and
  // "never skips or hides a genuine event this program can emit". eventsFromInnerInstructions tests
  // `ix.accounts.length !== 1` and `ix.data.length > max` on the object's own `length`, not the engine's real count.
  const profile = Keypair.generate().publicKey;
  const goalClosed = Uint8Array.from([...EVENT_IX_TAG, ...discriminator("event:GoalClosed"), ...profile.toBytes(), 7, 0, 0, 0]);
  const keys: PublicKey[] = [PROGRAM_ID, eventAuthorityPda()[0], Keypair.generate().publicKey];

  it("an instruction with three real accounts that claims one is not accepted as an event", () => {
    const inner = [
      { index: 0, instructions: [{ programIdIndex: 0, accounts: lying(Uint8Array.from([1, 2, 2]), 1) as unknown as number[], data: bs58.encode(Buffer.from(goalClosed)) }] },
    ];
    expect(eventsFromInnerInstructions(inner, keys)).toHaveLength(0);
  });

  it("a genuine event in a typed array that claims a longer length is not hidden", () => {
    const data = lying(Uint8Array.from(goalClosed), 5000);
    const inner = [{ index: 0, instructions: [{ programIdIndex: 0, accounts: [1], data }] }];
    expect(eventsFromInnerInstructions(inner, keys).map((e) => e.name)).toEqual(["GoalClosed"]);
  });
});
