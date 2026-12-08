// Adversary round 24.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { deposit, fillGoals, invoicePda, openInvoice, previewSplit, setSplit } from "../src/index";

/** A typed array whose own `length` property says something other than its real element count. */
function lying<T extends ArrayBufferView>(t: T, length: number): T {
  Object.defineProperty(t, "length", { value: length });
  return t;
}

describe("a builder given a typed array whose own length property lies about its elements", () => {
  // Spec: "Inputs that cannot be encoded faithfully are refused with an error: wrong ranges, wrong lengths, sparse
  // arrays, an object faking its type." and, in split.ts, readList's doc: "A list's length and elements read exactly
  // once". readList takes `v.length` from the object, so an own `length` on a typed array replaces the engine's real
  // element count (round 23 closed the same hole in the decoders with `new Uint8Array(input)`). A 32-byte id with
  // own length 16 is encoded as its first 16 bytes, so the invoice the program opens is for an id the caller never
  // gave. The caller's array has 32 elements: there is no faithful 16-byte encoding, so it must be refused.
  const k = Keypair.generate().publicKey;

  it("openInvoice with a real 32-byte id that claims length 16 is refused", () => {
    const id = lying(new Uint8Array(32).fill(5), 16);
    expect(() => openInvoice({ payer: k, owner: k, id, amount: 1n })).toThrow();
  });

  it("invoicePda with a real 32-byte id that claims length 16 is refused", () => {
    const id = lying(new Uint8Array(32).fill(5), 16);
    expect(() => invoicePda(k, id)).toThrow();
  });

  it("setSplit with five real shares that claim length 4 is refused", () => {
    const shares = lying(new Uint16Array([1, 2, 3, 4, 5]), 4);
    expect(() => setSplit({ owner: k, shares: shares as never, order: [0, 1, 2, 3] })).toThrow();
  });

  it("deposit with three real goal ids that claim length 1 names three goals or is refused", () => {
    // Faithful outcomes: refuse, or name all three goals (6 pay-in accounts + 2 event accounts + 3 goals = 11).
    // Silently naming only goal 0 builds a payment the program rejects with MissingGoals, or worse, one for fewer goals.
    const goalIds = lying(new Uint32Array([0, 1, 2]), 1);
    let ix;
    try {
      ix = deposit({ payer: k, payerToken: k, profileOwner: k, cluster: "devnet", goalIds: goalIds as never, amount: 1n, useSplit: true });
    } catch {
      return;
    }
    expect(ix.keys.length).toBe(11);
  });

  it("fillGoals with three real rooms that claim length 1 fills three goals or is refused", () => {
    const rooms = lying(new BigUint64Array([5n, 5n, 5n]), 1);
    let out;
    try {
      out = fillGoals(10n, rooms as never);
    } catch {
      return;
    }
    expect(out).toEqual([5n, 5n, 0n]);
  });

  it("previewSplit with five real shares that claim length 4 is refused", () => {
    const shares = lying(new Uint16Array([1000, 1000, 1000, 1000, 9]), 4);
    const none = 18446744073709551615n;
    expect(() => previewSplit(1000n, shares as never, [none, none, none, none])).toThrow();
  });
});
