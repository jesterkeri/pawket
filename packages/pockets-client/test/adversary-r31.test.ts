// Adversary round 31: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { EVENT_IX_TAG, PROGRAM_ID, discriminator, eventAuthorityPda, eventsFromInnerInstructions, setTargets } from "../src/index";

// Spec: events.ts eventsFromInnerInstructions: "a group, instruction or field of the wrong shape is skipped, never
// thrown on, so one bad entry cannot hide a genuine event next to it"; AGENTS.md: "never throw on hostile transaction
// data". Rounds 28 and 30 made an instruction's own fields, a key and a key slot safe to read. A group's
// `instructions` list is still read bare: `Array.isArray(ixs)` and `readList(ixs, ...)` sit outside every try, so an
// `instructions` value that throws when inspected (a revoked Proxy, a Proxy whose descriptor trap throws) aborts the
// whole call and hides the genuine event in the next group.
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
const good = { index: 1, instructions: [{ programIdIndex: 0, accounts: [1], data: genuine }] };

describe("a group whose instructions list throws when inspected is skipped and hides nothing", () => {
  it("skips a group whose instructions is a revoked Proxy of an array, and reads the genuine event in the next group", () => {
    const { proxy, revoke } = Proxy.revocable([], {});
    revoke();
    const inner = [{ index: 0, instructions: proxy }, good];
    expect(eventsFromInnerInstructions(inner as never, keys)).toHaveLength(1);
  });

  it("skips a group whose instructions is a Proxy of an array with a throwing descriptor trap, and reads the genuine event in the next group", () => {
    const target = [{ programIdIndex: 0, accounts: [1], data: genuine }];
    const proxy = new Proxy(target, {
      getOwnPropertyDescriptor() {
        throw new Error("trap");
      },
    });
    const inner = [{ index: 0, instructions: proxy }, good];
    expect(eventsFromInnerInstructions(inner as never, keys)).toHaveLength(1);
  });
});

// instructions.ts `once`: "A value that cannot be read as a key or a list becomes INVALID, which the builder refuses
// only if it uses that field: a field a builder does not take (payer: null on setTargets) must not refuse the call."
// The key fields are guarded by a try, but the list fields are not: isList (Array.isArray) and readList run bare, so a
// list field that throws when inspected refuses a builder that never reads it.
describe("a list field that throws when inspected refuses only a builder that takes it", () => {
  it("setTargets ignores a shares field that is a revoked Proxy", () => {
    const { proxy, revoke } = Proxy.revocable([], {});
    revoke();
    const owner = Keypair.generate().publicKey;
    expect(() => setTargets({ owner, bills: 1n, buffer: 2n, shares: proxy } as never)).not.toThrow();
  });

  it("setTargets ignores a goalIds field that is a Proxy with a throwing descriptor trap", () => {
    const owner = Keypair.generate().publicKey;
    const goalIds = new Proxy([1, 2], {
      getOwnPropertyDescriptor() {
        throw new Error("trap");
      },
    });
    expect(() => setTargets({ owner, bills: 1n, buffer: 2n, goalIds } as never)).not.toThrow();
  });
});
