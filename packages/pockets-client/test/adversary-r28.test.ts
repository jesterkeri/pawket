// Adversary round 28: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { EVENT_IX_TAG, PROGRAM_ID, discriminator, eventAuthorityPda, eventFromInstruction, eventsFromInnerInstructions } from "../src/index";

// Spec: "Where its doc says it skips, it never throws." events.ts, eventsFromInnerInstructions: "RPC JSON can hold anything:
// a group, instruction or field of the wrong shape is skipped, never thrown on, so one bad entry cannot hide a genuine
// event next to it." The group's `instructions` field is read inside try/catch (a field that throws is skipped), but the
// instruction's own fields (programIdIndex, accounts, data) are read bare, so one instruction whose field throws when read
// aborts the whole call and hides every genuine event in the transaction. eventFromInstruction's doc says "otherwise null".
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
const good = { programIdIndex: 0, accounts: [1], data: genuine };
const boom = () => {
  throw new Error("field read failed");
};

describe("a hostile instruction next to a genuine event cannot hide it", () => {
  it("control: the genuine event is read", () => {
    const events = eventsFromInnerInstructions([{ index: 0, instructions: [good] }], keys);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ name: "Reconciled", amount: 7n });
  });

  it("an instruction whose programIdIndex throws when read is skipped, not thrown on", () => {
    const bad = { get programIdIndex(): number { return boom(); }, accounts: [1], data: genuine };
    const events = eventsFromInnerInstructions([{ index: 0, instructions: [bad, good] }] as never, keys);
    expect(events).toHaveLength(1);
  });

  it("an instruction whose accounts throws when read is skipped, not thrown on", () => {
    const bad = { programIdIndex: 0, get accounts(): number[] { return boom(); }, data: genuine };
    const events = eventsFromInnerInstructions([{ index: 0, instructions: [bad, good] }] as never, keys);
    expect(events).toHaveLength(1);
  });

  it("an instruction whose data throws when read is skipped, not thrown on", () => {
    const bad = { programIdIndex: 0, accounts: [1], get data(): string { return boom(); } };
    const events = eventsFromInnerInstructions([{ index: 0, instructions: [bad, good] }] as never, keys);
    expect(events).toHaveLength(1);
  });

  it("eventFromInstruction answers null (its doc: otherwise null) for an instruction whose accounts throws when read", () => {
    const bad = { programId: PROGRAM_ID, get accounts(): never { return boom(); }, data: genuine };
    expect(eventFromInstruction(bad as never)).toBeNull();
  });
});
