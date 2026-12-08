// Adversary round 19.
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { PROGRAM_ID, deposit, discriminator, eventAuthorityPda, eventFromInstruction, eventsFromInnerInstructions, fillGoals, payInvoice } from "../src/index";
import { EVENT_IX_TAG } from "../src/events";

/** A DataView that answers "[object Uint8Array]" to Object.prototype.toString through its own Symbol.toStringTag. */
const fakeList = () => {
  const dv = new DataView(new ArrayBuffer(8));
  Object.defineProperty(dv, Symbol.toStringTag, { value: "Uint8Array" });
  return dv as unknown as number[];
};

describe("a DataView claiming to be a typed array is not a list", () => {
  // split.ts isList doc: "A real list: an array or a typed array (not a DataView, a Set or a plain object, which have
  // no usable entries)". README/Spec: "Inputs that cannot be encoded faithfully are refused with an error ... an object
  // faking its type." isList tells a DataView apart with Object.prototype.toString, which a DataView can answer
  // "[object Uint8Array]" to (the same flaw round 18 fixed in isBytes). It then has no `length`, so every length guard
  // reads undefined and passes, byIndex gives [], and the builder emits an instruction naming NO goals.
  it("deposit refuses goalIds that is a DataView faking a typed array", () => {
    const owner = Keypair.generate().publicKey;
    const args = { payer: owner, payerToken: Keypair.generate().publicKey, profileOwner: owner, cluster: "devnet" as const, amount: 1n, useSplit: true };
    expect(() => deposit({ ...args, goalIds: fakeList() })).toThrow();
  });

  it("payInvoice refuses goalIds that is a DataView faking a typed array", () => {
    const owner = Keypair.generate().publicKey;
    const args = { payer: owner, payerToken: Keypair.generate().publicKey, profileOwner: owner, cluster: "devnet" as const, amount: 1n, id: new Uint8Array(16) };
    expect(() => payInvoice({ ...args, goalIds: fakeList() })).toThrow();
  });

  it("fillGoals refuses rooms that is a DataView faking a typed array", () => {
    // split.ts fillGoals doc: "amount and rooms must be u64 values"; the program's fill_goals gets one room per goal.
    expect(() => fillGoals(1n, fakeList() as unknown as bigint[])).toThrow();
  });
});

describe("eventFromInstruction does not take an object faking a PublicKey for the program or the authority", () => {
  // events.ts doc: "Returns the event if `ix` is this program's own event CPI (program id matches, the only account is
  // the event authority)"; README: "accept only this program's self-CPI whose only account is the event authority";
  // Spec: "never accepts a foreign event" and "an object faking its type". isKey() accepts anything with an `equals`
  // function, so `{ equals: () => true }` passes as both the program id and the event authority, although every
  // builder and PDA helper insists on a real 32-byte key.
  it("an instruction whose programId and account are { equals: () => true } is not this program's event", () => {
    const profile = Keypair.generate().publicKey;
    const data = new Uint8Array([...EVENT_IX_TAG, ...discriminator("event:GoalClosed"), ...profile.toBytes(), 5, 0, 0, 0]);
    // control: the same bytes from the real program and authority are an event
    const real = eventFromInstruction({ programId: PROGRAM_ID, accounts: [eventAuthorityPda()[0]], data });
    expect(real?.name).toBe("GoalClosed");
    const liar = { equals: () => true } as unknown as PublicKey;
    expect(eventFromInstruction({ programId: liar, accounts: [liar], data })).toBeNull();
  });
});

describe("eventsFromInnerInstructions does bounded work per instruction it only has to skip", () => {
  // Spec: "Hostile input never causes unbounded work." events.ts doc: "Skip everything but this program's event CPI ...
  // before decoding anything". An instruction that passes the program and authority checks but holds junk data costs a
  // fresh event-authority derivation (findProgramAddressSync, about 240 microseconds) in eventFromInstruction, although
  // `authority` is already computed once at the top of the loop: 20 000 such instructions (about 1 MB of RPC JSON)
  // take about 5 s, against 3 ms for the same count of instructions of another program.
  it("20 000 junk candidates (this program, the authority, empty data) take under a second", () => {
    const keys = [PROGRAM_ID, eventAuthorityPda()[0], Keypair.generate().publicKey];
    const instructions = Array.from({ length: 20_000 }, () => ({ programIdIndex: 0, accounts: [1], data: "" }));
    const t = Date.now();
    expect(eventsFromInnerInstructions([{ index: 0, instructions }], keys)).toEqual([]);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});
