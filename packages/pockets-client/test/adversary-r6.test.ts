// Adversary round 6: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import {
  EVENT_IX_TAG, MAX_GOALS, PROGRAM_ID, deposit, discriminator, eventAuthorityPda, eventsFromInnerInstructions, fillGoals, payInvoice,
  type CompiledInner,
} from "../src/index";

describe("goalIds that are not an array are refused, not encoded as no goals", () => {
  const k = Keypair.generate().publicKey;
  const base = { payer: k, payerToken: k, profileOwner: k, cluster: "devnet" as const, amount: 1n };
  const notArrays: [string, unknown][] = [
    ["a DataView", new DataView(new ArrayBuffer(8))],
    ["a plain object", {}],
    ["a string", "01"],
  ];
  for (const [label, goalIds] of notArrays) {
    it(`deposit with goalIds as ${label}`, () => {
      expect(() => deposit({ ...base, goalIds: goalIds as number[], useSplit: true })).toThrow();
    });
    it(`payInvoice with goalIds as ${label}`, () => {
      expect(() => payInvoice({ ...base, id: new Uint8Array(16), goalIds: goalIds as number[] })).toThrow();
    });
  }
});

describe("fillGoals refuses rooms that are not a list of u64", () => {
  it("an object without entries is not an empty list of rooms", () => {
    expect(() => fillGoals(5n, {} as unknown as bigint[])).toThrow();
  });
});

describe("event reading from compiled instructions whose account list is a typed array", () => {
  it("does not silently drop the event", () => {
    const profile = Keypair.generate().publicKey;
    const goalClosed = Uint8Array.from([...EVENT_IX_TAG, ...discriminator("event:GoalClosed"), ...profile.toBytes(), 7, 0, 0, 0]);
    const keys: PublicKey[] = [PROGRAM_ID, eventAuthorityPda()[0]];
    const inner = [
      { index: 0, instructions: [{ programIdIndex: 0, accounts: Uint8Array.from([1]) as unknown as number[], data: bs58.encode(Buffer.from(goalClosed)) }] },
    ] as CompiledInner[];
    let events;
    try {
      events = eventsFromInnerInstructions(inner, keys);
    } catch {
      return;
    }
    expect(events).toHaveLength(1);
  });
});

describe("a payment naming the maximum goals fits in one transaction (lib.rs MAX_GOALS comment)", () => {
  it("pay_invoice with MAX_GOALS goals from a stranger, fee paid by a sponsor, serializes within 1232 bytes", () => {
    const sponsor = Keypair.generate().publicKey;
    const stranger = Keypair.generate().publicKey;
    const owner = Keypair.generate().publicKey;
    const ix = payInvoice({
      payer: stranger, payerToken: Keypair.generate().publicKey, profileOwner: owner, cluster: "devnet", id: new Uint8Array(16), amount: 1n,
      goalIds: Array.from({ length: MAX_GOALS }, (_, i) => i),
    });
    const tx = new Transaction({ feePayer: sponsor, recentBlockhash: PublicKey.default.toBase58() }).add(ix);
    tx.signatures = [{ publicKey: sponsor, signature: null }, { publicKey: stranger, signature: null }];
    const size = tx.serializeMessage().length + 1 + 64 * 2;
    expect(size).toBeLessThanOrEqual(1232);
  });
});

// Added with the round-6 fix: the same rule ("throws on values that are not arrays") for every list input.
import { previewSplit as _ps, validShares as _vs } from "../src/split";
import { Writer as _W } from "../src/borsh";
describe("(added with the fix) objects shaped like lists are refused everywhere", () => {
  const fake = { length: 4, 0: 2500, 1: 2500, 2: 2500, 3: 2500 } as unknown as number[];
  it("validShares", () => expect(_vs(fake)).toBe(false));
  it("previewSplit rooms", () => expect(() => _ps(1n, [2500, 2500, 2500, 2500], { length: 4, 0: 1n, 1: 1n, 2: 1n, 3: 1n } as unknown as bigint[])).toThrow());
  it("the shares and order writers", () => {
    expect(() => new _W().u16Array(fake, 4)).toThrow();
    expect(() => new _W().u8Array(new DataView(new ArrayBuffer(4)) as unknown as number[], 4)).toThrow();
  });
});
