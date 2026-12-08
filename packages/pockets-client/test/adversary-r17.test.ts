// Adversary round 17.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { EVENT_IX_TAG, PROGRAM_ID, U64_MAX, discriminator, eventAuthorityPda, eventFromInstruction, previewSplit, type InnerIx } from "../src/index";

describe("eventFromInstruction over an instruction resolved from hostile RPC JSON", () => {
  // events.ts doc on eventFromInstruction: "Returns the event if `ix` is this program's own event CPI (program id
  // matches, the only account is the event authority) and decodes; otherwise null."
  // Spec: "Event parsing over hostile RPC JSON never throws and never accepts a foreign event."
  // A caller resolving `programIdIndex` and `accounts` against the account list with an index the JSON made up
  // (out of range) gets `undefined` where a key should be. That is not this program's event CPI, so the answer is
  // null, not a TypeError.
  const profile = Keypair.generate().publicKey;
  const authority = eventAuthorityPda()[0];
  const data = Uint8Array.from([...EVENT_IX_TAG, ...discriminator("event:GoalClosed"), ...profile.toBytes(), 1, 0, 0, 0]);
  const ix = (over: Partial<Record<keyof InnerIx, unknown>>) => ({ programId: PROGRAM_ID, accounts: [authority], data, ...over }) as unknown as InnerIx;

  it("control: the genuine instruction is read", () => {
    expect(eventFromInstruction(ix({}))?.name).toBe("GoalClosed");
  });

  it("an account that resolved to undefined is not an event, and does not throw", () => {
    expect(eventFromInstruction(ix({ accounts: [undefined] }))).toBeNull();
  });

  it("a program id that resolved to undefined is not an event, and does not throw", () => {
    expect(eventFromInstruction(ix({ programId: undefined }))).toBeNull();
  });

  it("an account list that is missing is not an event, and does not throw", () => {
    expect(eventFromInstruction(ix({ accounts: undefined }))).toBeNull();
  });
});

describe("previewSplit validates the shares it then uses", () => {
  // split.ts doc: "Mirrors allocate.rs `split`", and Spec: "Inputs that cannot be encoded faithfully are refused
  // with an error, never silently turned into something else."
  // `validShares` reads the shares by index, `previewSplit` then reads them with Array.from, which uses the
  // array's iterator. For an array whose iterator disagrees with its elements the checked values are not the
  // used ones: four shares of 25% by index preview as a split of nothing (all of it to Spend).
  it("an array whose iterator disagrees with its elements is refused, or previewed by its elements", () => {
    const shares = [2500, 2500, 2500, 2500];
    Object.defineProperty(shares, Symbol.iterator, {
      value: function* () {
        yield 0;
        yield 0;
        yield 0;
        yield 0;
      },
    });
    const rooms = [U64_MAX, U64_MAX, U64_MAX, U64_MAX];
    let got;
    try {
      got = previewSplit(10_000n, shares, rooms);
    } catch {
      return; // refusing is fine
    }
    expect(got.parts).toEqual([2500n, 2500n, 2500n, 2500n]);
  });
});
