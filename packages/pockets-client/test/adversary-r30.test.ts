// Adversary round 30: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { EVENT_IX_TAG, PROGRAM_ID, discriminator, eventAuthorityPda, eventFromInstruction, eventsFromInnerInstructions } from "../src/index";

// Spec: "Where its doc says it skips, it never throws." events.ts eventFromInstruction: "otherwise null";
// eventsFromInnerInstructions: "a group, instruction or field of the wrong shape is skipped, never thrown on, so one bad
// entry cannot hide a genuine event next to it"; AGENTS.md: "never throw on hostile transaction data".
// Round 28 made the instruction's own fields safe to read, but sameKey reads `k.toBytes` outside its try, and keyAt reads
// `keys[i]` bare, so a key object (or a list slot) that throws when read still aborts the call and hides the genuine
// event next to it.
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
const boom = (): never => {
  throw new Error("field read failed");
};
const hostileKey = {
  get toBytes(): never {
    return boom();
  },
};

describe("a key object that throws when read is not an event and hides nothing", () => {
  it("eventFromInstruction answers null for an ix.programId whose toBytes throws when read", () => {
    expect(eventFromInstruction({ programId: hostileKey as never, accounts: [authority], data: genuine })).toBeNull();
  });

  it("eventFromInstruction answers null for an account whose toBytes throws when read", () => {
    expect(eventFromInstruction({ programId: PROGRAM_ID, accounts: [hostileKey as never], data: genuine })).toBeNull();
  });

  it("eventsFromInnerInstructions skips an instruction whose program key throws when read, and still reads the genuine event after it", () => {
    const keys = [PROGRAM_ID, authority, hostileKey as never];
    const inner = [{ index: 0, instructions: [{ programIdIndex: 2, accounts: [1], data: genuine }, { programIdIndex: 0, accounts: [1], data: genuine }] }];
    expect(eventsFromInnerInstructions(inner, keys)).toHaveLength(1);
  });

  it("eventsFromInnerInstructions skips an instruction whose account key slot throws when read, and still reads the genuine event after it", () => {
    const keys: unknown[] = [PROGRAM_ID, authority, null];
    Object.defineProperty(keys, 2, { get: boom });
    const inner = [{ index: 0, instructions: [{ programIdIndex: 2, accounts: [1], data: genuine }, { programIdIndex: 0, accounts: [1], data: genuine }] }];
    expect(eventsFromInnerInstructions(inner, keys as never)).toHaveLength(1);
  });
});
