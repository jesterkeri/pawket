import { createHash } from "node:crypto";
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  DEVNET_MINT, EVENT_IX_TAG, MAINNET_USDC_MINT, PROGRAM_ID, U64_MAX, decodeEventData, decodeGoal, decodeInvoice, decodeProfile,
  discriminator, eventAuthorityPda, eventFromInstruction, fillGoals, goalPda, instructionDiscriminator, invoicePda, mintFor, openInvoice,
  payInvoice, previewSplit, profilePda, sha256, validSplit, vaultPda,
} from "../src/index.js";

const hexOf = (b: Uint8Array) => Buffer.from(b).toString("hex");

describe("sha256 and discriminators", () => {
  it("matches node:crypto on several lengths", () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
      const data = Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff);
      expect(hexOf(sha256(data))).toBe(createHash("sha256").update(data).digest("hex"));
    }
  });
  it("discriminators are the first 8 bytes of sha256", () => {
    expect(hexOf(instructionDiscriminator("init_profile"))).toBe(createHash("sha256").update("global:init_profile").digest("hex").slice(0, 16));
    expect(hexOf(discriminator("account:Profile"))).toBe(createHash("sha256").update("account:Profile").digest("hex").slice(0, 16));
  });
  it("the event-CPI tag is 0x1d9acb512ea545e4 little endian", () => {
    expect(hexOf(EVENT_IX_TAG)).toBe("e445a52e51cb9a1d");
  });
});

describe("constants and PDAs", () => {
  it("names the mint by cluster", () => {
    expect(mintFor("devnet").toBase58()).toBe("7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z");
    expect(mintFor("mainnet").toBase58()).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    expect(() => mintFor("testnet" as never)).toThrow();
    expect(DEVNET_MINT.equals(MAINNET_USDC_MINT)).toBe(false);
  });
  it("derives each PDA from the seeds in lib.rs", () => {
    const owner = Keypair.generate().publicKey;
    const enc = new TextEncoder();
    const profile = PublicKey.findProgramAddressSync([enc.encode("profile"), owner.toBytes()], PROGRAM_ID)[0];
    expect(profilePda(owner)[0].equals(profile)).toBe(true);
    expect(vaultPda(profile)[0].equals(PublicKey.findProgramAddressSync([enc.encode("vault"), profile.toBytes()], PROGRAM_ID)[0])).toBe(true);
    // goal id 258 = 0x102, little endian 02 01 00 00
    const g = PublicKey.findProgramAddressSync([enc.encode("goal"), profile.toBytes(), Uint8Array.from([2, 1, 0, 0])], PROGRAM_ID)[0];
    expect(goalPda(profile, 258)[0].equals(g)).toBe(true);
    const id = new Uint8Array(16).fill(9);
    expect(invoicePda(profile, id)[0].equals(PublicKey.findProgramAddressSync([enc.encode("invoice"), profile.toBytes(), id], PROGRAM_ID)[0])).toBe(true);
    expect(eventAuthorityPda()[0].equals(PublicKey.findProgramAddressSync([enc.encode("__event_authority")], PROGRAM_ID)[0])).toBe(true);
    expect(() => invoicePda(profile, new Uint8Array(15))).toThrow();
  });
});

describe("instruction layout", () => {
  const owner = Keypair.generate().publicKey;
  const payer = Keypair.generate().publicKey;
  it("open_invoice: discriminator, Borsh args, account order and flags", () => {
    const id = new Uint8Array(16).fill(1);
    const ix = openInvoice({ payer, owner, id, amount: 5n, shares: [1, 2, 3, 4] });
    const profile = profilePda(owner)[0];
    expect(hexOf(ix.data)).toBe(
      hexOf(instructionDiscriminator("open_invoice")) + "01".repeat(16) + "0500000000000000" + "01" + "0100" + "0200" + "0300" + "0400",
    );
    expect(ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable])).toEqual([
      [payer.toBase58(), true, true],
      [owner.toBase58(), true, false],
      [profile.toBase58(), false, false],
      [invoicePda(profile, id)[0].toBase58(), false, true],
      ["11111111111111111111111111111111", false, false],
      [eventAuthorityPda()[0].toBase58(), false, false],
      [PROGRAM_ID.toBase58(), false, false],
    ]);
    expect(hexOf(openInvoice({ payer, owner, id, amount: 5n }).data).endsWith("0500000000000000" + "00")).toBe(true);
  });
  it("pay_invoice puts goals after the event accounts as writable non-signers, and rejects unordered goals", () => {
    const base = { payer, payerToken: payer, profileOwner: owner, cluster: "devnet" as const, id: new Uint8Array(16), amount: 1n };
    const ix = payInvoice({ ...base, goalIds: [0, 3] });
    const profile = profilePda(owner)[0];
    expect(ix.keys).toHaveLength(6 + 1 + 2 + 2);
    expect(ix.keys[0]).toMatchObject({ isSigner: true, isWritable: false }); // payer signs, is not the fee payer
    expect(ix.keys.slice(9).map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable])).toEqual([
      [goalPda(profile, 0)[0].toBase58(), false, true],
      [goalPda(profile, 3)[0].toBase58(), false, true],
    ]);
    expect(() => payInvoice({ ...base, goalIds: [3, 0] })).toThrow();
    expect(() => payInvoice({ ...base, goalIds: [1, 1] })).toThrow();
  });
  it("rejects out-of-range arguments", () => {
    expect(() => openInvoice({ payer, owner, id: new Uint8Array(16), amount: -1n })).toThrow();
    expect(() => openInvoice({ payer, owner, id: new Uint8Array(16), amount: U64_MAX + 1n })).toThrow();
    expect(() => openInvoice({ payer, owner, id: new Uint8Array(16), amount: 1n, shares: [70000, 0, 0, 0] })).toThrow();
  });
});

describe("decoders refuse bad data", () => {
  it("wrong discriminator and short data", () => {
    const zeros = new Uint8Array(500);
    expect(() => decodeProfile(zeros)).toThrow(/discriminator/);
    expect(() => decodeGoal(zeros)).toThrow(/discriminator/);
    expect(() => decodeInvoice(zeros)).toThrow(/discriminator/);
    expect(() => decodeProfile(new Uint8Array(3))).toThrow(/short/);
    const good = new Uint8Array(500);
    good.set(discriminator("account:Goal"));
    expect(() => decodeProfile(good)).toThrow(/discriminator/); // a Goal is not a Profile
    expect(() => decodeGoal(good.slice(0, 40))).toThrow(/short/);
    const inv = new Uint8Array(8 + 32 + 16 + 8 + 1 + 1 + 1); // Option tag says Some but the shares are missing
    inv.set(discriminator("account:Invoice"));
    inv[inv.length - 1] = 1;
    expect(() => decodeInvoice(inv)).toThrow(/short/);
  });
});

describe("event decoding", () => {
  const profile = Keypair.generate().publicKey;
  const data = (body: number[], name = "GoalClosed") => Uint8Array.from([...EVENT_IX_TAG, ...discriminator(`event:${name}`), ...body]);
  const body = [...profile.toBytes(), 7, 0, 0, 0];
  it("decodes a hand-built GoalClosed", () => {
    const e = decodeEventData(data(body));
    expect(e).toMatchObject({ name: "GoalClosed", goal: 7 });
  });
  it("refuses a wrong tag, unknown event, short body and trailing bytes", () => {
    expect(() => decodeEventData(Uint8Array.from([...data(body)].map((b, i) => (i === 0 ? b ^ 1 : b))))).toThrow();
    expect(() => decodeEventData(data(body, "Nope"))).toThrow();
    expect(() => decodeEventData(data(body.slice(0, 35)))).toThrow();
    expect(() => decodeEventData(data([...body, 0]))).toThrow();
  });
  it("only accepts this program's self-CPI signed with the event authority", () => {
    const d = data(body);
    const ea = eventAuthorityPda()[0];
    expect(eventFromInstruction({ programId: PROGRAM_ID, accounts: [ea], data: d })).not.toBeNull();
    expect(eventFromInstruction({ programId: Keypair.generate().publicKey, accounts: [ea], data: d })).toBeNull();
    expect(eventFromInstruction({ programId: PROGRAM_ID, accounts: [Keypair.generate().publicKey], data: d })).toBeNull();
    expect(eventFromInstruction({ programId: PROGRAM_ID, accounts: [], data: d })).toBeNull();
  });
});

describe("previewSplit, by hand", () => {
  const shares = [4000, 1500, 1000, 500];
  const none = U64_MAX;
  it("plain shares", () => {
    expect(previewSplit(500_000_000n, shares, [none, none, none, none])).toEqual({
      parts: [200_000_000n, 75_000_000n, 50_000_000n, 25_000_000n],
      spend: 150_000_000n,
    });
  });
  it("a covered pocket sends its share to Spend", () => {
    expect(previewSplit(500_000_000n, shares, [0n, none, 380_000_000n, none])).toEqual({
      parts: [0n, 75_000_000n, 50_000_000n, 25_000_000n],
      spend: 350_000_000n,
    });
  });
  it("a nearly covered pocket takes only what it needs", () => {
    expect(previewSplit(1000n, shares, [120n, none, 30n, 0n])).toEqual({ parts: [120n, 150n, 30n, 0n], spend: 700n });
  });
  it("rounding goes to Spend and nothing is lost", () => {
    expect(previewSplit(1n, shares, [none, none, none, none])).toEqual({ parts: [0n, 0n, 0n, 0n], spend: 1n });
    expect(previewSplit(9_999n, shares, [none, none, none, none])).toEqual({ parts: [3999n, 1499n, 999n, 499n], spend: 3003n });
    const big = previewSplit(U64_MAX, [2500, 2500, 2500, 2500], [none, none, none, none]);
    expect(big.parts.reduce((a, b) => a + b, 0n) + big.spend).toBe(U64_MAX);
  });
  it("refuses shares over 100%", () => {
    expect(() => previewSplit(1n, [10000, 1, 0, 0], [none, none, none, none])).toThrow();
  });
  it("validSplit and fillGoals follow allocate.rs", () => {
    expect(validSplit(shares, [0, 1, 2, 3])).toBe(true);
    expect(validSplit(shares, [0, 0, 1, 2])).toBe(false);
    expect(validSplit(shares, [0, 1, 2, 4])).toBe(false);
    expect(validSplit([10000, 1, 0, 0], [0, 1, 2, 3])).toBe(false);
    expect(fillGoals(100n, [30n, 50n, none])).toEqual([30n, 50n, 20n]);
    expect(fillGoals(10n, [0n, 5n, 5n])).toEqual([0n, 5n, 5n]);
  });
});
