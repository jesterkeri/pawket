import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  EVENT_IX_TAG, PROGRAM_ID, deposit, discriminator, eventAuthorityPda, eventFromInstruction, eventsFromInnerInstructions, goalPda,
  profilePda, type CompiledInner,
} from "../src/index";

describe("event data given as a plain number array", () => {
  const profile = Keypair.generate().publicKey;
  const goalClosed = Uint8Array.from([...EVENT_IX_TAG, ...discriminator("event:GoalClosed"), ...profile.toBytes(), 7, 0, 0, 0]);
  const authority = eventAuthorityPda()[0];

  // Spec (task brief): "It throws, quickly, on inputs it cannot encode or decode" and "returns garbage instead of
  // throwing" is a win. The accounts of the same instruction may be a typed array (adversary-r6 made that work);
  // its data as number[] (what `Array.from(c.data())` gives, as the harness does for accounts) was dropped without a word.
  it("eventsFromInnerInstructions does not silently drop a genuine event whose data is a number[]", () => {
    const inner = [
      { index: 0, instructions: [{ programIdIndex: 0, accounts: [1], data: Array.from(goalClosed) as unknown as Uint8Array }] },
    ] as CompiledInner[];
    let events;
    try {
      events = eventsFromInnerInstructions(inner, [PROGRAM_ID, authority]);
    } catch {
      return; // refusing is fine
    }
    expect(events).toHaveLength(1);
  });

  it("eventFromInstruction does not turn a genuine event with number[] data into null", () => {
    let ev;
    try {
      ev = eventFromInstruction({ programId: PROGRAM_ID, accounts: [authority], data: Array.from(goalClosed) as unknown as Uint8Array });
    } catch {
      return;
    }
    expect(ev).not.toBeNull();
  });
});

describe("keys that are not 32 bytes", () => {
  // instructions.ts `key()` doc: "Only a key is a key ... a short buffer [must not become] some other, valid-looking key."
  // Spec: "It never builds an instruction that silently means something other than what the caller asked."
  // profileOwner is never passed through key(): only its toBytes() reaches profilePda, which takes any seed up to 32 bytes.
  const short = { toBytes: () => new Uint8Array(31).fill(9) } as unknown as import("@solana/web3.js").PublicKey;

  it("deposit refuses a profileOwner whose bytes are 31, not 32", () => {
    const payer = Keypair.generate().publicKey;
    expect(() =>
      deposit({ payer, payerToken: payer, profileOwner: short, cluster: "devnet", goalIds: [], amount: 1n, useSplit: true }),
    ).toThrow();
  });

  it("profilePda refuses an owner whose bytes are 31, not 32", () => {
    expect(() => profilePda(short)).toThrow();
  });

  it("goalPda refuses a profile whose bytes are 31, not 32", () => {
    expect(() => goalPda(short, 0)).toThrow();
  });
});
