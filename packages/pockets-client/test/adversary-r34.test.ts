// Adversary round 34: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { EVENT_IX_TAG, PROGRAM_ID, discriminator, eventAuthorityPda, eventsFromInnerInstructions } from "../src/index";

// Spec: events.ts eventsFromInnerInstructions: "a group, instruction or field of the wrong shape is skipped, never thrown
// on, so one bad entry cannot hide a genuine event next to it", and the comment in its loop: "anything that throws when
// read (a key, an account list entry, a getter) skips this instruction only". The spec also says a genuine event is never
// skipped or hidden.
// `readList(ixs, MAX_TRACE) ?? []` and `readList(inner, MAX_TRACE)` return null for a list with ONE element defined by a
// getter, so every genuine event in that list is dropped with it, not only the bad entry.
//
// The genuine event is built with the repo's own pieces: EVENT_IX_TAG, discriminator("event:Reconciled") and Borsh
// (profile: 32 bytes, amount: u64 little endian), the layout of lib.rs `Reconciled`.
const profile = Keypair.generate().publicKey;
const genuine = (() => {
  const d = new Uint8Array(16 + 32 + 8);
  d.set(EVENT_IX_TAG, 0);
  d.set(discriminator("event:Reconciled"), 8);
  d.set(profile.toBytes(), 16);
  new DataView(d.buffer).setBigUint64(48, 7n, true);
  return d;
})();
const authority = eventAuthorityPda()[0];
const keys = [PROGRAM_ID, authority];
const goodIx = { programIdIndex: 0, accounts: [1], data: genuine };

describe("one badly shaped list entry does not hide the genuine event next to it", () => {
  it("control: the genuine instruction alone is read", () => {
    expect(eventsFromInnerInstructions([{ index: 0, instructions: [goodIx] }] as never, keys)).toHaveLength(1);
  });

  it("an instruction slot defined by a getter does not hide the genuine instruction after it", () => {
    const instructions: unknown[] = [null, goodIx];
    Object.defineProperty(instructions, 0, { get: () => null, enumerable: true });
    expect(eventsFromInnerInstructions([{ index: 0, instructions }] as never, keys)).toHaveLength(1);
  });

  it("an instruction slot whose getter throws does not hide the genuine instruction after it", () => {
    const instructions: unknown[] = [null, goodIx];
    Object.defineProperty(instructions, 0, {
      get: () => {
        throw new Error("slot read failed");
      },
      enumerable: true,
    });
    expect(eventsFromInnerInstructions([{ index: 0, instructions }] as never, keys)).toHaveLength(1);
  });

  it("a group slot defined by a getter does not hide the genuine group after it", () => {
    const inner: unknown[] = [null, { index: 1, instructions: [goodIx] }];
    Object.defineProperty(inner, 0, { get: () => null, enumerable: true });
    expect(eventsFromInnerInstructions(inner as never, keys)).toHaveLength(1);
  });
});
