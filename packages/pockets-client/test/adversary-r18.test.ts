// Adversary round 18.
import { PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { PROFILE_DISCRIMINATOR, decodeProfile, eventsFromInnerInstructions, previewSplit } from "../src/index";

describe("previewSplit refuses a shares list of the wrong length before doing work on it", () => {
  // split.ts doc: "Mirrors allocate.rs `split`"; shares are "four basis-point values" (the error text), and the Spec
  // says hostile input must not cause "a throw, a hang or unbounded work". previewSplit copies `shares` by index
  // (byIndex) before validShares looks at its length, so the work is proportional to a length the caller does not
  // control: 30 million entries cost about 0.9 s, and a length near 2^32 costs minutes and gigabytes.
  it("a 30 million entry shares array is refused in well under a second", () => {
    const shares = new Uint8Array(30_000_000);
    const t = Date.now();
    // setup change (client r18 fix): cast for the typecheck; the call and assertions are unchanged
    expect(() => previewSplit(1n, shares as unknown as number[], [0n, 0n, 0n, 0n])).toThrow();
    expect(Date.now() - t).toBeLessThan(200);
  });
});

describe("decoders accept only real bytes", () => {
  // README: "`decodeProfile`, ... (wrong discriminator, short data, or data that is not a `Uint8Array` or `Buffer`
  // throws; a `Uint16Array` is not bytes)"; Spec: "Account and event decoders return exactly the stored or emitted
  // values, or throw. They never return garbage." borsh.ts isBytes decides by Object.prototype.toString, which a
  // Uint16Array can answer "[object Uint8Array]" to through its own Symbol.toStringTag. open() then checks the
  // discriminator on the ELEMENTS, while Reader reads the underlying buffer's bytes (two per element): the decoder
  // returns a Profile that is neither the elements nor an error.
  it("a Uint16Array claiming to be a Uint8Array throws, or decodes to the values its elements hold", () => {
    const owner = new PublicKey(new Uint8Array(32).fill(7));
    const elements = new Uint8Array(8 + 190);
    elements.set(PROFILE_DISCRIMINATOR, 0);
    elements.set(owner.toBytes(), 8);
    // shares_bps start after the three keys: bytes 100,0 200,0 44,1 144,1 read as 100, 200, 300, 400
    elements.set([100, 0, 200, 0, 44, 1, 144, 1], 8 + 96);
    const fake = Uint16Array.from(elements);
    Object.defineProperty(fake, Symbol.toStringTag, { value: "Uint8Array" });
    let got;
    try {
      got = decodeProfile(fake as unknown as Uint8Array);
    } catch {
      return; // refusing is fine
    }
    expect(got.owner.toBase58()).toBe(owner.toBase58());
    expect(got.sharesBps).toEqual([100, 200, 300, 400]);
  });
});

describe("eventsFromInnerInstructions with an account list that is not there", () => {
  // events.ts doc: "RPC JSON can hold anything: a group, instruction or field of the wrong shape is skipped, never
  // thrown on, so one bad entry cannot hide a genuine event next to it." and Spec: "Event parsing ... never throws
  // where its doc says it skips". With a missing accountKeys (a transaction whose keys did not resolve) every
  // instruction is unresolvable and so is not this program's event: the answer is [], not a TypeError.
  it("returns [] when accountKeys is undefined", () => {
    const inner = [{ index: 0, instructions: [{ programIdIndex: 0, accounts: [1], data: "" }] }];
    expect(eventsFromInnerInstructions(inner, undefined as never)).toEqual([]);
  });
});
