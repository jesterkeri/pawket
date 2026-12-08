// Adversary round 20.
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { PROGRAM_ID, eventAuthorityPda, eventsFromInnerInstructions, profilePda, setSplit } from "../src/index";

describe("eventsFromInnerInstructions bounds the cost of base58 data it only has to skip", () => {
  // Spec: "Hostile input never causes a hang or unbounded work", "More than 1 s on hostile input of realistic RPC
  // size". events.ts doc: "A transaction is at most 1232 bytes, so longer data is not from one (base58 of 1232 bytes is
  // under 1700 characters); decoding it would cost time quadratic in its length." The code caps at MAX_TX_BYTES * 2 =
  // 2464 characters, not the 1700 its own comment names, and bs58.decode of 2464 characters costs about 3.5 ms. A
  // hostile RPC answer of about 1 MB (400 instructions of this program, the event authority and 2464 characters of
  // base58) therefore takes over a second, where the same 1 MB of other programs' instructions takes a few ms. Nothing
  // this program emits is longer than about 470 characters (PaymentSplit with 16 goals is 341 bytes).
  it("400 candidates (this program, the authority, 2464 base58 characters each, about 1 MB) take under a second", () => {
    const keys = [PROGRAM_ID, eventAuthorityPda()[0]];
    const data = "z".repeat(2464);
    const instructions = Array.from({ length: 400 }, () => ({ programIdIndex: 0, accounts: [1], data }));
    const t = Date.now();
    expect(eventsFromInnerInstructions([{ index: 0, instructions }], keys)).toEqual([]);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe("a builder reads each key once", () => {
  // Spec: "Inputs that cannot be encoded faithfully are refused with an error ... an object faking its type"; "An
  // instruction the program would read differently from what the caller asked for". instructions.ts key() accepts any
  // object whose toBytes() gives 32 bytes ("a PublicKey (from any copy of web3.js)"). setSplit reads `owner` twice,
  // once for the signer meta and once, through profilePda, for the profile address. An object whose toBytes answers
  // differently on each call gives an instruction whose signer is one key and whose profile belongs to another, so
  // the program (seeds [profile, owner]) would read it as a different request than any single owner.
  it("setSplit does not build a signer and a profile that belong to different owners", () => {
    const a = Keypair.generate().publicKey;
    const b = Keypair.generate().publicKey;
    let calls = 0;
    const owner = { toBytes: () => (calls++ === 0 ? a.toBytes() : b.toBytes()) } as unknown as PublicKey;
    let ix: ReturnType<typeof setSplit> | undefined;
    try {
      ix = setSplit({ owner, shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] });
    } catch {
      return; // refusing the object is a faithful outcome
    }
    const signer = ix.keys[0]!.pubkey;
    expect(ix.keys[1]!.pubkey.equals(profilePda(signer)[0])).toBe(true);
  });
});
