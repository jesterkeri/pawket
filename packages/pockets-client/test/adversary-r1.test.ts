// Adversary round 1: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import {
  EVENT_IX_TAG, PROGRAM_ID, closeGoal, createGoal, decodeGoal, decodeProfile, deposit, discriminator, eventAuthorityPda,
  eventsFromInnerInstructions, goalPda, initProfile, openInvoice, payInvoice, profilePda, setSplit, vaultPda,
  type CompiledInner,
} from "../src/index";
import { Chain, USDC } from "./harness";

describe("event reading under hostile third-party inner instructions", () => {
  it("does not spend seconds base58-decoding other programs' instructions before checking the program id", () => {
    const profile = Keypair.generate().publicKey;
    const goalClosed = Uint8Array.from([...EVENT_IX_TAG, ...discriminator("event:GoalClosed"), ...profile.toBytes(), 7, 0, 0, 0]);
    const ea = eventAuthorityPda()[0];
    const other = Keypair.generate().publicKey;
    const keys: PublicKey[] = [PROGRAM_ID, ea, other];
    // A CPI may carry up to 10240 bytes of instruction data; any program can send them to any other.
    const junk = Uint8Array.from({ length: 10240 }, (_, i) => (i * 37 + 11) & 0xff);
    junk[0] = 0xff; // no leading zeros: worst case for base58
    const junkB58 = bs58.encode(Buffer.from(junk));
    const hostile = Array.from({ length: 40 }, () => ({ programIdIndex: 2, accounts: [] as number[], data: junkB58 }));
    const inner: CompiledInner[] = [
      { index: 0, instructions: [...hostile, { programIdIndex: 0, accounts: [1], data: bs58.encode(Buffer.from(goalClosed)) }] },
    ];
    const t = performance.now();
    const events = eventsFromInnerInstructions(inner, keys);
    const ms = performance.now() - t;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ name: "GoalClosed", goal: 7 });
    expect(ms).toBeLessThan(500);
  }, 120_000);
});

describe("builders refuse what they cannot encode as asked", () => {
  const owner = Keypair.generate().publicKey;
  const payer = Keypair.generate().publicKey;
  it("a sparse shares array is refused, not encoded with the holes dropped", () => {
    // eslint-disable-next-line no-sparse-arrays
    const sparse = [1000, , 3000, 4000] as unknown as [number, number, number, number];
    expect(() => setSplit({ owner, shares: sparse, order: [0, 1, 2, 3] })).toThrow();
    expect(() => openInvoice({ payer, owner, id: new Uint8Array(16), amount: 1n, shares: sparse })).toThrow();
    expect(() => initProfile({ payer, owner, cluster: "devnet", shares: sparse, order: [0, 1, 2, 3] })).toThrow();
  });
  it("a sparse goalIds array is refused", () => {
    // eslint-disable-next-line no-sparse-arrays
    const goalIds = [0, , 2] as number[];
    const base = { payer, payerToken: payer, profileOwner: owner, cluster: "devnet" as const, id: new Uint8Array(16), amount: 1n };
    expect(() => payInvoice({ ...base, goalIds })).toThrow();
    expect(() => deposit({ ...base, goalIds, useSplit: true })).toThrow();
  });
});

describe("the owner pays for everything herself (no sponsor)", () => {
  it("init, goal, invoice, deposit and close work with payer == owner and the owner as fee payer", () => {
    const chain = new Chain();
    const user = Keypair.generate();
    chain.svm.airdrop(user.publicKey.toBase58() as never, 10_000_000_000n as never);
    const own = chain.tokenAccount(user.publicKey, 10n * USDC);
    const send = (ix: Parameters<Chain["send"]>[0]) => {
      const sp = chain.sponsor;
      chain.sponsor = user; // the owner is the fee payer
      try {
        return chain.send(ix, [user]);
      } finally {
        chain.sponsor = sp;
      }
    };
    send(initProfile({ payer: user.publicKey, owner: user.publicKey, cluster: "devnet", shares: [1000, 1000, 1000, 1000], order: [0, 1, 2, 3] }));
    const profile = profilePda(user.publicKey)[0];
    send(createGoal({ payer: user.publicKey, owner: user.publicKey, goalId: 0, target: 5n * USDC, unlockAt: 0n }));
    send(openInvoice({ payer: user.publicKey, owner: user.publicKey, id: new Uint8Array(16).fill(4), amount: 1n * USDC }));
    send(deposit({ payer: user.publicKey, payerToken: own, profileOwner: user.publicKey, cluster: "devnet", goalIds: [0], amount: 10n * USDC, useSplit: true }));
    expect(decodeGoal(chain.data(goalPda(profile, 0)[0])!).saved).toBe(1n * USDC);
    expect(decodeProfile(chain.data(profile)!).balances).toEqual([1n * USDC, 1n * USDC, 1n * USDC, 1n * USDC, 6n * USDC]);
    send(closeGoal({ owner: user.publicKey, goalId: 0, rentPayer: user.publicKey }));
    expect(chain.data(vaultPda(profile)[0])).not.toBeNull();
  });
});
