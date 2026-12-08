// Adversary round 3: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import {
  EVENT_IX_TAG, PROGRAM_ID, U64_MAX, createGoal, decodeGoal, decodeProfile, deposit, discriminator, eventAuthorityPda, eventsFromInnerInstructions,
  fillGoals, fundGoal, goalPda, initProfile, moveBetween, previewSplit, profilePda, setTargets, validShares, type CompiledInner,
} from "../src/index";
import { Chain } from "./harness";

describe("event reading under hostile instructions addressed to this program", () => {
  it("does not base58-decode big data of this program's own non-event instructions", () => {
    const profile = Keypair.generate().publicKey;
    const goalClosed = Uint8Array.from([...EVENT_IX_TAG, ...discriminator("event:GoalClosed"), ...profile.toBytes(), 7, 0, 0, 0]);
    const ea = eventAuthorityPda()[0];
    const other = Keypair.generate().publicKey;
    const keys: PublicKey[] = [PROGRAM_ID, ea, other];
    // Anyone may CPI `deposit` into this program with up to 10240 bytes of data (Anchor ignores trailing bytes).
    const junk = Uint8Array.from({ length: 10240 }, (_, i) => (i * 37 + 11) & 0xff);
    junk[0] = 0xff;
    const junkB58 = bs58.encode(Buffer.from(junk));
    const hostile = Array.from({ length: 40 }, () => ({ programIdIndex: 0, accounts: [2, 2, 2, 2, 2, 2, 1, 0], data: junkB58 }));
    const inner: CompiledInner[] = [
      { index: 0, instructions: [...hostile, { programIdIndex: 0, accounts: [1], data: bs58.encode(Buffer.from(goalClosed)) }] },
    ];
    const t = performance.now();
    const events = eventsFromInnerInstructions(inner, keys);
    const ms = performance.now() - t;
    expect(events).toHaveLength(1);
    expect(ms).toBeLessThan(500);
  }, 120_000);
});

describe("bool arguments", () => {
  it("deposit refuses a useSplit that is not a boolean", () => {
    const k = Keypair.generate().publicKey;
    const base = { payer: k, payerToken: k, profileOwner: k, cluster: "devnet" as const, goalIds: [], amount: 1n };
    expect(() => deposit({ ...base, useSplit: undefined as unknown as boolean })).toThrow();
  });
});

describe("previewSplit agrees with what the builders accept", () => {
  const none = U64_MAX;
  it("previewSplit refuses an amount the deposit builder cannot encode (over u64)", () => {
    const k = Keypair.generate().publicKey;
    expect(() => deposit({ payer: k, payerToken: k, profileOwner: k, cluster: "devnet", goalIds: [], amount: U64_MAX + 1n, useSplit: true })).toThrow();
    expect(() => previewSplit(U64_MAX + 1n, [1000, 1000, 1000, 1000], [none, none, none, none])).toThrow();
  });
  it("previewSplit works for every shares value validShares accepts (a typed array)", () => {
    const shares = Uint16Array.from([1000, 1000, 1000, 1000]) as unknown as number[];
    expect(validShares(shares)).toBe(true);
    expect(previewSplit(1000n, shares, [none, none, none, none]).spend).toBe(600n);
  });
});

describe("previewSplit and fillGoals against the real program (differential)", () => {
  it("agree with PaymentSplit for random shares, targets, goal rooms and amounts", () => {
    const chain = new Chain();
    let seed = 12345n;
    const rnd = (n: bigint) => {
      seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
      return (seed >> 11n) % n;
    };
    const pick = (xs: bigint[]) => xs[Number(rnd(BigInt(xs.length)))]!;
    const edge = [0n, 1n, 2n, 3n, 9999n, 10000n, 10001n, 123456789n, 1n << 40n];
    for (let it = 0; it < 60; it++) {
      const owner = Keypair.generate();
      const cuts = [rnd(10001n), rnd(10001n), rnd(10001n), rnd(10001n)].sort((a, b) => Number(a - b));
      let shares = [cuts[0]!, cuts[1]! - cuts[0]!, cuts[2]! - cuts[1]!, cuts[3]! - cuts[2]!].map(Number);
      if (rnd(4n) === 0n) shares = [10000, 0, 0, 0];
      if (rnd(4n) === 0n) shares = shares.reverse();
      chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: shares as never, order: [0, 1, 2, 3] }), [owner]);
      const ownerToken = chain.tokenAccount(owner.publicKey, 1n << 60n);
      chain.send(deposit({ payer: owner.publicKey, payerToken: ownerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [], amount: 1n << 50n, useSplit: false }), [owner]);
      const nGoals = Number(rnd(4n));
      for (let g = 0; g < nGoals; g++) {
        chain.send(createGoal({ payer: chain.sponsor.publicKey, owner: owner.publicKey, goalId: g, target: pick([...edge, U64_MAX]), unlockAt: 0n }), [owner]);
        chain.send(fundGoal({ owner: owner.publicKey, goalId: g, from: 4, amount: pick([1n, 2n, 5n, 1000n]) }), [owner]);
      }
      chain.send(setTargets({ owner: owner.publicKey, bills: pick([...edge, U64_MAX]), buffer: pick([...edge, U64_MAX]) }), [owner]);
      if (rnd(2n) === 0n) chain.send(moveBetween({ owner: owner.publicKey, from: 4, to: 0, amount: pick([1n, 7n, 500n]) }), [owner]);
      const profileKey = profilePda(owner.publicKey)[0];
      const prof = decodeProfile(chain.data(profileKey)!);
      const goals = Array.from({ length: nGoals }, (_, g) => decodeGoal(chain.data(goalPda(profileKey, g)[0])!));
      const sat = (a: bigint, b: bigint) => (a > b ? a - b : 0n);
      const goalRooms = goals.map((g) => sat(g.target, g.saved));
      const goalsRoom = goalRooms.reduce((a, b) => (a + b > U64_MAX ? U64_MAX : a + b), 0n);
      const rooms = [sat(prof.targets[0], prof.balances[0]), U64_MAX, goalsRoom, sat(prof.targets[3], prof.balances[3])];
      const amount = pick([1n, 2n, 3n, 99n, 10001n, 123456789n, 1n << 40n]);
      const stranger = Keypair.generate();
      const sToken = chain.tokenAccount(stranger.publicKey, amount);
      const { events } = chain.send(
        deposit({ payer: stranger.publicKey, payerToken: sToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: goals.map((g) => g.id), amount, useSplit: true }),
        [stranger],
      );
      const ev = events[0]!;
      if (ev.name !== "PaymentSplit") throw new Error("no event");
      const pv = previewSplit(amount, shares, rooms);
      expect([ev.bills, ev.tax, ev.goals, ev.buffer], `iter ${it} shares ${shares} rooms ${rooms}`).toEqual(pv.parts);
      expect(ev.spend).toBe(pv.spend);
      const fills = fillGoals(ev.goals, goalRooms);
      expect(ev.goalFills.map((f) => [f.goal, f.amount])).toEqual(fills.map((a, i) => [i, a] as const).filter(([, a]) => a > 0n));
    }
  }, 600_000);
});
