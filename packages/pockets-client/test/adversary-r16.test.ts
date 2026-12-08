import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { EVENT_IX_TAG, PROGRAM_ID, discriminator, eventAuthorityPda, eventsFromInnerInstructions, type CompiledInner } from "../src/index";

// Spec (task brief): "Event parsing over hostile RPC JSON never throws and never accepts a foreign event."
// events.ts: "`data` may be base58 (RPC JSON) or bytes", and keyAt's comment: "an index from RPC JSON can be anything".
// eventsFromInnerInstructions walks `group.instructions`, `ix.programIdIndex`, `ix.data.length` with no guard, so a group
// or instruction of the wrong shape is a TypeError instead of a skip. Only the indexes and `accounts` are guarded.
describe("eventsFromInnerInstructions over hostile RPC JSON", () => {
  const profile = Keypair.generate().publicKey;
  const goalClosed = Uint8Array.from([...EVENT_IX_TAG, ...discriminator("event:GoalClosed"), ...profile.toBytes(), 7, 0, 0, 0]);
  const keys = [PROGRAM_ID, eventAuthorityPda()[0]];
  const genuine = { programIdIndex: 0, accounts: [1], data: goalClosed };

  it("control: a genuine event is read", () => {
    const inner = [{ index: 0, instructions: [genuine] }] as CompiledInner[];
    expect(eventsFromInnerInstructions(inner, keys)).toHaveLength(1);
  });

  const shapes: Record<string, unknown> = {
    "a group that is null": [null],
    "a group with no instructions field": [{ index: 0 }],
    "a group whose instructions is null": [{ index: 0, instructions: null }],
    "an instruction that is null": [{ index: 0, instructions: [null] }],
    "an instruction with no data": [{ index: 0, instructions: [{ programIdIndex: 0, accounts: [1] }] }],
    "an instruction whose data is null": [{ index: 0, instructions: [{ programIdIndex: 0, accounts: [1], data: null }] }],
    "inner as a string": "abc",
    "inner as a plain object": { instructions: [] },
  };
  for (const [name, inner] of Object.entries(shapes)) {
    it(`does not throw for ${name}`, () => {
      expect(() => eventsFromInnerInstructions(inner as CompiledInner[], keys)).not.toThrow();
    });
  }

  it("a hostile group does not hide the genuine event after it", () => {
    const inner = [null, { index: 1 }, { index: 2, instructions: [null, { programIdIndex: 0, accounts: [1] }, genuine] }];
    let events;
    try {
      events = eventsFromInnerInstructions(inner as unknown as CompiledInner[], keys);
    } catch {
      throw new Error("threw instead of skipping the malformed entries");
    }
    expect(events).toHaveLength(1);
  });
});
