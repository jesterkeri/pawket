// Adversary round 21.
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { PROGRAM_ID, cancelInvoice, eventAuthorityPda, eventsFromInnerInstructions, profilePda, setInvoiceAmount } from "../src/index";

describe("eventsFromInnerInstructions does not spend seconds skipping empty instruction objects", () => {
  // Spec: "Hostile input never causes a hang or unbounded work", "More than 1 s on hostile input of realistic RPC size
  // (about 1 MB of JSON)". events.ts doc: "a group, instruction or field of the wrong shape is skipped, never thrown
  // on". An instruction object with no programIdIndex gives keyAt() undefined, and sameKey(undefined, ...) skips it by
  // throwing and catching a TypeError (about 8 us each), so 1 MB of "{}," (333,000 instructions) takes about 2.7 s,
  // where the same 1 MB of other programs' instructions takes a few hundred ms.
  it("1 MB of JSON holding 333,000 empty instruction objects is skipped in under a second", () => {
    const json = '[{"index":0,"instructions":[' + Array.from({ length: 333_333 }, () => "{}").join(",") + "]}]";
    expect(json.length).toBeGreaterThan(900_000);
    const inner = JSON.parse(json);
    const keys = [PROGRAM_ID, eventAuthorityPda()[0]];
    const t = Date.now();
    expect(eventsFromInnerInstructions(inner, keys)).toEqual([]);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe("every builder reads each caller key once (setInvoiceAmount and cancelInvoice do not use once())", () => {
  // Spec: "An instruction the program would read differently from what the caller asked for"; "Inputs that cannot be
  // encoded faithfully are refused with an error ... an object faking its type". The round-20 commit message says
  // "every builder reads each caller key once", but setInvoiceAmount and cancelInvoice skip once(): ownerInvoice()
  // reads `owner` through profilePda (the profile address) and again through m() (the signer meta), so a key whose
  // toBytes answers differently on each call gives a signer of one owner and a profile of another.
  const shape = (name: string, build: (owner: PublicKey) => { keys: { pubkey: PublicKey }[] }) =>
    it(`${name} does not build a signer and a profile that belong to different owners`, () => {
      const a = Keypair.generate().publicKey;
      const b = Keypair.generate().publicKey;
      let calls = 0;
      const owner = { toBytes: () => (calls++ === 0 ? a.toBytes() : b.toBytes()) } as unknown as PublicKey;
      let ix: { keys: { pubkey: PublicKey }[] } | undefined;
      try {
        ix = build(owner);
      } catch {
        return; // refusing the object is a faithful outcome
      }
      const signer = ix.keys[0]!.pubkey;
      expect(ix.keys[1]!.pubkey.equals(profilePda(signer)[0])).toBe(true);
    });
  const id = Uint8Array.from({ length: 16 }, (_, i) => i);
  shape("setInvoiceAmount", (owner) => setInvoiceAmount({ owner, id, amount: 5n }));
  shape("cancelInvoice", (owner) => cancelInvoice({ owner, id }));
});
