// Adversary round 2: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  EVENT_IX_TAG, cancelInvoice, decodeEventData, decodeInvoice, discriminator, initProfile, invoicePda, openInvoice, previewSplit, profilePda, setSplit,
  validShares, validSplit,
} from "../src/index";
import { Chain, USDC } from "./harness";

describe("decoders return values the caller owns", () => {
  it("an invoice id decoded from an RPC-style Buffer does not alias the account data", () => {
    const chain = new Chain();
    const owner = Keypair.generate();
    const id = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
    chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [1000, 1000, 1000, 1000], order: [0, 1, 2, 3] }), [owner]);
    chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id, amount: 1n * USDC }), [owner]);
    const profile = profilePda(owner.publicKey)[0];
    // web3.js getAccountInfo returns account data as a Buffer
    const data = Buffer.from(chain.data(invoicePda(profile, id)[0])!);
    const before = Buffer.from(data);
    const inv = decodeInvoice(data);
    expect([...inv.id]).toEqual([...id]);
    inv.id[0] = 0xee; // the caller edits the value it was given
    expect(data.equals(before)).toBe(true);
  });

  it("an event's invoice id does not alias the instruction data it was read from", () => {
    const profile = Keypair.generate().publicKey;
    const id = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
    const data = Buffer.from([...EVENT_IX_TAG, ...discriminator("event:InvoiceCancelled"), ...profile.toBytes(), ...id]);
    const before = Buffer.from(data);
    const ev = decodeEventData(data);
    if (ev.name !== "InvoiceCancelled") throw new Error("wrong event");
    ev.id[0] = 0xee;
    expect(data.equals(before)).toBe(true);
  });
});

describe("validSplit and previewSplit agree with what the builders will encode", () => {
  // eslint-disable-next-line no-sparse-arrays
  const sparse = [1000, , 3000, 4000] as unknown as [number, number, number, number];
  it("a sparse shares array is not valid", () => {
    expect(validShares(sparse)).toBe(false);
    expect(validSplit(sparse, [0, 1, 2, 3])).toBe(false);
  });
  it("previewSplit refuses a sparse shares array", () => {
    expect(() => previewSplit(1000n, sparse, [1n << 63n, 1n << 63n, 1n << 63n, 1n << 63n])).toThrow();
  });
  it("setSplit throws for the same input (so a UI that checked validSplit would have been wrong)", () => {
    expect(() => setSplit({ owner: Keypair.generate().publicKey, shares: sparse, order: [0, 1, 2, 3] })).toThrow();
  });
});

describe("invoice ids that are not 16 bytes of 0..255 are refused by every builder that names an invoice", () => {
  it("cancelInvoice does not wrap 300 to 44", () => {
    const owner = Keypair.generate().publicKey;
    const bad = Array.from({ length: 16 }, () => 300) as unknown as Uint8Array;
    expect(() => cancelInvoice({ owner, id: bad })).toThrow();
  });
});
