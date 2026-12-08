// Adversary round 15: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { runInNewContext } from "node:vm";
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  DEVNET_MINT, EVENT_IX_TAG, PROGRAM_ID, associatedTokenAddress, deposit, discriminator, eventAuthorityPda, eventsFromInnerInstructions, fillGoals,
  type CompiledInner,
} from "../src/index";

describe("associatedTokenAddress given a key that is not 32 bytes", () => {
  // adversary-r13 / instructions.ts `key()` doc: "Only a key is a key ... a short buffer [must not become] some other, valid-looking key."
  // Spec (task brief): "Inputs that cannot be encoded faithfully are refused with an error ... a non-key, a wrong length."
  // associatedTokenAddress is exported from index.ts and feeds toBytes() straight into findProgramAddressSync, which takes any
  // seed up to 32 bytes, so a 31-byte "owner" yields a valid-looking token address that belongs to no key.
  const short = { toBytes: () => new Uint8Array(31).fill(9) } as unknown as PublicKey;

  it("refuses an owner whose bytes are 31, not 32", () => {
    expect(() => associatedTokenAddress(short, DEVNET_MINT)).toThrow();
  });

  it("refuses a mint whose bytes are 31, not 32", () => {
    expect(() => associatedTokenAddress(Keypair.generate().publicKey, short)).toThrow();
  });
});

describe("eventsFromInnerInstructions given indexes that are not indexes into accountKeys", () => {
  // events.ts doc: "Skip everything but this program's event CPI ... before decoding anything" and "Undecodable data is skipped too";
  // Spec (task brief): "A throw, a hang or unbounded work on hostile input" is a win.
  // programIdIndex and accounts come from RPC JSON. An index that is a property name ("length", "__proto__", "map") reads a
  // property of the accountKeys array that is not a PublicKey, and the code calls .equals on it: a TypeError, instead of skipping.
  const authority = eventAuthorityPda()[0];
  const profile = Keypair.generate().publicKey;
  const goalClosed = Uint8Array.from([...EVENT_IX_TAG, ...discriminator("event:GoalClosed"), ...profile.toBytes(), 7, 0, 0, 0]);
  const run = (ix: { programIdIndex: unknown; accounts: unknown[] }) => {
    const inner = [{ index: 0, instructions: [{ ...ix, data: goalClosed }] }] as unknown as CompiledInner[];
    try {
      return eventsFromInnerInstructions(inner, [PROGRAM_ID, authority]);
    } catch (e) {
      return e; // a deliberate refusal would be an Error, not a TypeError from the code's own property access
    }
  };

  for (const name of ["length", "__proto__", "constructor", "map"]) {
    it(`programIdIndex "${name}" is skipped, not a TypeError`, () => {
      const r = run({ programIdIndex: name, accounts: [1] });
      expect(r).not.toBeInstanceOf(TypeError);
    });
    it(`an account index "${name}" is skipped, not a TypeError`, () => {
      const r = run({ programIdIndex: 0, accounts: [name] });
      expect(r).not.toBeInstanceOf(TypeError);
    });
  }
});

describe("a list from another realm that is a DataView", () => {
  // split.ts `isList` doc: "A real list: an array or a typed array (not a DataView ...)". The DataView is excluded with `instanceof`,
  // the very test adversary-r14 replaced for bytes because it fails across realms. A DataView made in a vm context gets through,
  // has no length, and Array.from turns it into [] : goalIds silently names no goal, fillGoals returns no fills.
  // Spec (task brief): "Inputs that cannot be encoded faithfully are refused with an error, never silently turned into something else."
  const foreignView = runInNewContext("new DataView(new ArrayBuffer(8))") as DataView;
  const payer = Keypair.generate().publicKey;

  it("control: a DataView of this realm is refused as goalIds", () => {
    const dv = new DataView(new ArrayBuffer(8));
    expect(() => deposit({ payer, payerToken: payer, profileOwner: payer, cluster: "devnet", goalIds: dv as never, amount: 1n, useSplit: true })).toThrow();
    expect(foreignView instanceof DataView).toBe(false); // really another realm
  });

  it("deposit refuses the other realm's DataView as goalIds", () => {
    expect(() => deposit({ payer, payerToken: payer, profileOwner: payer, cluster: "devnet", goalIds: foreignView as never, amount: 1n, useSplit: true })).toThrow();
  });

  it("fillGoals refuses the other realm's DataView as rooms", () => {
    expect(() => fillGoals(5n, foreignView as never)).toThrow();
  });
});
