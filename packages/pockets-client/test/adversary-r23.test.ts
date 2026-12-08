// Adversary round 23.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { PROGRAM_ID, decodeEventData, discriminator, setSplit, EVENT_IX_TAG } from "../src/index";

const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => Array.from(x)));

describe("decodeEventData on a Uint8Array whose own length property lies", () => {
  // Spec: "It decodes Profile, Goal and Invoice accounts and every emitted event to exactly the stored or emitted
  // values, or throws. It never returns garbage." and "Inputs that cannot be encoded faithfully are refused ...
  // an object faking its type". Reader.need() trusts data.length, but Reader.bytes() reads through subarray(),
  // which clamps to the real end. A Uint8Array with an own `length` larger than its bytes therefore passes need()
  // and returns a short slice. InvoiceCancelled ends in a 16-byte id read by bytes(16): the id comes back 10 bytes
  // long, and end() is satisfied because pos equals the forged length.
  it("an InvoiceCancelled cut inside its id, with a forged length, throws or returns a 16-byte id", () => {
    const profile = Keypair.generate().publicKey.toBytes();
    const full = cat(EVENT_IX_TAG, discriminator("event:InvoiceCancelled"), profile, new Uint8Array(16).fill(7));
    const cut = Uint8Array.from(full.subarray(0, full.length - 6)); // 10 of the 16 id bytes are really there
    Object.defineProperty(cut, "length", { value: full.length });
    let ev;
    try {
      ev = decodeEventData(cut);
    } catch {
      return; // refusing is a faithful outcome
    }
    if (ev.name !== "InvoiceCancelled") throw new Error("wrong event");
    expect(ev.id.length).toBe(16);
  });
});

describe("a builder given arguments whose fields are inherited", () => {
  // Spec: "An instruction the program would read differently from what the caller asked for." once() copies the
  // arguments with {...a}, which drops inherited properties, so an inherited programId is silently replaced by the
  // default PROGRAM_ID (a plain `a.programId` read, as before once(), would have seen it).
  it("setSplit with programId on the prototype is built for that program, or refused", () => {
    const other = Keypair.generate().publicKey;
    const base = { programId: other };
    const args = Object.assign(Object.create(base), {
      owner: Keypair.generate().publicKey,
      shares: [1000, 1000, 1000, 1000],
      order: [0, 1, 2, 3],
    });
    expect(args.programId.equals(other)).toBe(true); // what the caller asked for
    let ix;
    try {
      ix = setSplit(args);
    } catch {
      return;
    }
    expect(ix.programId.equals(other)).toBe(true);
    expect(ix.programId.equals(PROGRAM_ID)).toBe(false);
  });
});
