// Drives the real pockets.so in LiteSVM through the package's builders. Every expected value below
// is worked out by hand, never read back from the program.
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  BUFFER, GOALS, INVOICE_CANCELLED, INVOICE_OPEN, INVOICE_PAID, SPEND, U64_MAX,
  cancelInvoice, closeGoal, createGoal, decodeGoal, decodeInvoice, decodeProfile, deposit, fundGoal, goalPda, initProfile,
  invoicePda, mintFor, moveBetween, openInvoice, payInvoice, profilePda, reconcile, releaseGoal, setInvoiceAmount, setSplit, setTargets,
  updateGoal, vaultPda, withdraw, type PocketsEvent,
} from "../src/index";
import { Chain, USDC } from "./harness";

const U = USDC;
const SHARES = [4000, 1500, 1000, 500] as const;
const ORDER = [0, 1, 2, 3] as const;

const chain = new Chain();
const owner = Keypair.generate(); // holds no SOL: the sponsor pays all fees and rent
const stranger = Keypair.generate();
const [profile] = profilePda(owner.publicKey);
const [vault] = vaultPda(profile);
const ownerToken = chain.tokenAccount(owner.publicKey, 100n * U);
const strangerToken = chain.tokenAccount(stranger.publicKey, 5000n * U);

const prof = () => decodeProfile(chain.data(profile)!);
const goal = (id: number) => decodeGoal(chain.data(goalPda(profile, id)[0])!);
const inv = (id: Uint8Array) => decodeInvoice(chain.data(invoicePda(profile, id)[0])!);
const id16 = (n: number) => Uint8Array.from({ length: 16 }, (_, i) => (i === 0 ? n : 0xa0 + i));
const only = (events: PocketsEvent[]) => {
  expect(events).toHaveLength(1);
  return events[0]!;
};
const bals = (...usdc: number[]) => usdc.map((x) => BigInt(Math.round(x * 1e6)));

describe("the pockets program through @pawket/pockets-client", () => {
  it("init_profile makes the profile and vault", () => {
    const { events } = chain.send(
      initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [1000, 1000, 1000, 1000], order: [3, 2, 1, 0] }),
      [owner],
    );
    // init_profile records ProfileCreated (Joshua, 8 Dec: settings show in Activity)
    expect(events).toEqual([{ name: "ProfileCreated", profile: profilePda(owner.publicKey)[0], owner: owner.publicKey, mint: mintFor("devnet"), sharesBps: [1000, 1000, 1000, 1000], order: [3, 2, 1, 0] }]);
    const p = prof();
    expect(p.owner.equals(owner.publicKey)).toBe(true);
    expect(p.vault.equals(vault)).toBe(true);
    expect(p.sharesBps).toEqual([1000, 1000, 1000, 1000]);
    expect(p.order).toEqual([3, 2, 1, 0]);
    expect(p.targets).toEqual([U64_MAX, U64_MAX, U64_MAX, U64_MAX]);
    expect(p.balances).toEqual([0n, 0n, 0n, 0n, 0n]);
    expect([p.nextGoalId, p.goalCount]).toEqual([0, 0]);
    expect(chain.tokenBalance(vault)).toBe(0n);
  });

  it("set_split changes shares and order and emits SplitChanged", () => {
    const { events } = chain.send(setSplit({ owner: owner.publicKey, shares: SHARES, order: ORDER }), [owner]);
    const e = only(events);
    expect(e).toMatchObject({ name: "SplitChanged", sharesBps: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] });
    expect(prof().sharesBps).toEqual([4000, 1500, 1000, 500]);
    expect(prof().order).toEqual([0, 1, 2, 3]);
  });

  it("set_split refuses shares over 100%", () => {
    const r = chain.trySend(setSplit({ owner: owner.publicKey, shares: [10000, 1, 0, 0], order: ORDER }), [owner]);
    expect(r.error).toContain("custom program error: 0x1770"); // 6000 BadSplit
  });

  it("set_targets sets Bills 300 and Buffer 20", () => {
    const { events } = chain.send(setTargets({ owner: owner.publicKey, bills: 300n * U, buffer: 20n * U }), [owner]);
    expect(events).toEqual([{ name: "TargetsChanged", profile: profilePda(owner.publicKey)[0], bills: 300n * U, buffer: 20n * U }]);
    expect(prof().targets).toEqual([300n * U, U64_MAX, U64_MAX, 20n * U]);
  });

  it("create_goal makes a flexible goal 0 and a locked goal 1", () => {
    chain.setTime(1_000_000n);
    const p = prof();
    chain.send(createGoal({ payer: chain.sponsor.publicKey, owner: owner.publicKey, goalId: p.nextGoalId, target: 50n * U, unlockAt: 0n }), [owner]);
    const { events } = chain.send(createGoal({ payer: chain.sponsor.publicKey, owner: owner.publicKey, goalId: 1, target: 20n * U, unlockAt: 1_005_000n }), [owner]);
    expect(events).toEqual([{ name: "GoalCreated", profile: profilePda(owner.publicKey)[0], goal: 1, target: 20n * U, unlockAt: 1_005_000n }]);
    const g0 = goal(0);
    const g1 = goal(1);
    expect([g0.id, g0.target, g0.saved, g0.unlockAt]).toEqual([0, 50n * U, 0n, 0n]);
    expect(g0.rentPayer.equals(chain.sponsor.publicKey)).toBe(true);
    expect(g0.profile.equals(profile)).toBe(true);
    expect([g1.id, g1.target, g1.saved, g1.unlockAt]).toEqual([1, 20n * U, 0n, 1_005_000n]);
    expect([prof().nextGoalId, prof().goalCount]).toEqual([2, 2]);
  });

  it("a stranger's deposit is split: Bills 300 (capped), Tax 150, Goals 70 (capped), Buffer 20 (capped), Spend 460", () => {
    // 1000 USDC at 40/15/10/5 %: Bills wants 400 but room is 300; Goals wants 100 but rooms are 50+20;
    // Buffer wants 50 but room is 20. Spend takes the rest: 1000 - 300 - 150 - 70 - 20.
    const { events } = chain.send(
      deposit({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 1], amount: 1000n * U, useSplit: true }),
      [stranger],
    );
    const e = only(events);
    expect(e).toMatchObject({
      name: "PaymentSplit",
      invoice: null,
      amount: 1000n * U,
      bills: 300n * U, tax: 150n * U, goals: 70n * U, buffer: 20n * U, spend: 460n * U,
      goalFills: [{ goal: 0, amount: 50n * U }, { goal: 1, amount: 20n * U }],
    });
    expect((e as { payer: PublicKey }).payer.equals(stranger.publicKey)).toBe(true);
    expect(prof().balances).toEqual(bals(300, 150, 70, 20, 460));
    expect([goal(0).saved, goal(1).saved]).toEqual([50n * U, 20n * U]);
    expect(chain.tokenBalance(vault)).toBe(1000n * U);
    expect(chain.tokenBalance(strangerToken)).toBe(4000n * U);
  });

  it("deposit without a split by the owner puts everything in Spend", () => {
    const { events } = chain.send(
      deposit({ payer: owner.publicKey, payerToken: ownerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [], amount: 100n * U, useSplit: false }),
      [owner],
    );
    expect(only(events)).toMatchObject({ name: "PaymentSplit", amount: 100n * U, bills: 0n, tax: 0n, goals: 0n, buffer: 0n, spend: 100n * U, goalFills: [] });
    expect(prof().balances).toEqual(bals(300, 150, 70, 20, 560));
    expect(chain.tokenBalance(vault)).toBe(1100n * U);
    expect(chain.tokenBalance(ownerToken)).toBe(0n);
  });

  it("a stranger cannot skip the split: useSplit false is split anyway (Tax 1.5, Spend 8.5; others are full)", () => {
    // The builder refuses useSplit false from a non-owner, so the program's own guard is tested with the flag
    // flipped by hand: the last data byte is the bool.
    const ix = deposit({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 1], amount: 10n * U, useSplit: true });
    ix.data[ix.data.length - 1] = 0;
    expect(() => deposit({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 1], amount: 10n * U, useSplit: false })).toThrow(/profile owner/);
    const { events } = chain.send(ix, [stranger]);
    expect(only(events)).toMatchObject({ name: "PaymentSplit", amount: 10n * U, bills: 0n, tax: 1_500_000n, goals: 0n, buffer: 0n, spend: 8_500_000n, goalFills: [] });
    expect(prof().balances).toEqual(bals(300, 151.5, 70, 20, 568.5));
  });

  it("a split deposit that leaves a goal out is refused (MissingGoals)", () => {
    const r = chain.trySend(
      deposit({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0], amount: 1n * U, useSplit: true }),
      [stranger],
    );
    expect(r.error).toContain("custom program error: 0x1779"); // 6009 MissingGoals
  });

  it("open_invoice without its own shares, paid by a stranger: Tax 30, Spend 170", () => {
    const A = id16(1);
    const { events } = chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: A, amount: 200n * U }), [owner]);
    expect(only(events)).toMatchObject({ name: "InvoiceOpened", id: A, amount: 200n * U, sharesBps: null });
    expect(inv(A)).toMatchObject({ amount: 200n * U, status: INVOICE_OPEN, sharesBps: null });

    const wrong = chain.trySend(
      payInvoice({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 1], id: A, amount: 199n * U }),
      [stranger],
    );
    expect(wrong.error).toContain("custom program error: 0x1775"); // 6005 WrongAmount

    const pay = chain.send(
      payInvoice({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 1], id: A, amount: 200n * U }),
      [stranger],
    );
    const e = only(pay.events);
    expect(e).toMatchObject({ name: "PaymentSplit", invoice: A, amount: 200n * U, bills: 0n, tax: 30n * U, goals: 0n, buffer: 0n, spend: 170n * U });
    expect(inv(A).status).toBe(INVOICE_PAID);
    expect(prof().balances).toEqual(bals(300, 181.5, 70, 20, 738.5));

    const again = chain.trySend(
      payInvoice({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 1], id: A, amount: 200n * U }),
      [stranger],
    );
    expect(again.error).toContain("custom program error: 0x1774"); // 6004 InvoiceNotOpen
  });

  it("open_invoice with its own shares, repriced, then paid: Tax 50% of 100 = 50, Spend 50", () => {
    const B = id16(2);
    const open = chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: B, amount: 80n * U, shares: [0, 5000, 0, 0] }), [owner]);
    expect(only(open.events)).toMatchObject({ name: "InvoiceOpened", id: B, amount: 80n * U, sharesBps: [0, 5000, 0, 0] });
    expect(inv(B).sharesBps).toEqual([0, 5000, 0, 0]);

    const re = chain.send(setInvoiceAmount({ owner: owner.publicKey, id: B, amount: 100n * U }), [owner]);
    expect(only(re.events)).toMatchObject({ name: "InvoiceRepriced", id: B, amount: 100n * U });
    expect(inv(B).amount).toBe(100n * U);

    const pay = chain.send(
      payInvoice({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 1], id: B, amount: 100n * U }),
      [stranger],
    );
    expect(only(pay.events)).toMatchObject({ name: "PaymentSplit", invoice: B, amount: 100n * U, bills: 0n, tax: 50n * U, spend: 50n * U });
    expect(prof().balances).toEqual(bals(300, 231.5, 70, 20, 788.5));
    expect(chain.tokenBalance(vault)).toBe(1410n * U);
    // The profile's own split is unchanged by the invoice's.
    expect(prof().sharesBps).toEqual([4000, 1500, 1000, 500]);
  });

  it("cancel_invoice closes an open invoice to payment", () => {
    const C = id16(3);
    chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: C, amount: 5n * U }), [owner]);
    const { events } = chain.send(cancelInvoice({ owner: owner.publicKey, id: C }), [owner]);
    expect(only(events)).toMatchObject({ name: "InvoiceCancelled", id: C });
    expect(inv(C).status).toBe(INVOICE_CANCELLED);
    const r = chain.trySend(
      payInvoice({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 1], id: C, amount: 5n * U }),
      [stranger],
    );
    expect(r.error).toContain("custom program error: 0x1774");
  });

  it("withdraw moves Spend out to the owner's token account", () => {
    const { events } = chain.send(withdraw({ owner: owner.publicKey, cluster: "devnet", to: ownerToken, pocket: SPEND, amount: 88_500_000n }), [owner]);
    const e = only(events);
    expect(e).toMatchObject({ name: "Withdrawn", pocket: SPEND, amount: 88_500_000n });
    expect((e as { to: PublicKey }).to.equals(ownerToken)).toBe(true);
    expect(prof().balances).toEqual(bals(300, 231.5, 70, 20, 700));
    expect(chain.tokenBalance(ownerToken)).toBe(88_500_000n);
    expect(chain.tokenBalance(vault)).toBe(1_321_500_000n);
  });

  it("withdraw from Goals is refused (BadPocket)", () => {
    const r = chain.trySend(withdraw({ owner: owner.publicKey, cluster: "devnet", to: ownerToken, pocket: GOALS, amount: 1n }), [owner]);
    expect(r.error).toContain("custom program error: 0x1772"); // 6002 BadPocket
  });

  it("move_between Spend to Buffer", () => {
    const { events } = chain.send(moveBetween({ owner: owner.publicKey, from: SPEND, to: BUFFER, amount: 5n * U }), [owner]);
    expect(only(events)).toMatchObject({ name: "Moved", from: SPEND, to: BUFFER, amount: 5n * U });
    expect(prof().balances).toEqual(bals(300, 231.5, 70, 25, 695));
  });

  it("fund_goal and release_goal, with the lock refusing early release", () => {
    const f = chain.send(fundGoal({ owner: owner.publicKey, goalId: 0, from: SPEND, amount: 10n * U }), [owner]);
    expect(only(f.events)).toMatchObject({ name: "GoalMoved", goal: 0, pocket: SPEND, amount: 10n * U, intoGoal: true });
    expect(goal(0).saved).toBe(60n * U);
    expect(prof().balances).toEqual(bals(300, 231.5, 80, 25, 685));

    const r = chain.send(releaseGoal({ owner: owner.publicKey, goalId: 0, amount: 5n * U }), [owner]);
    expect(only(r.events)).toMatchObject({ name: "GoalMoved", goal: 0, pocket: SPEND, amount: 5n * U, intoGoal: false });
    expect(goal(0).saved).toBe(55n * U);
    expect(prof().balances).toEqual(bals(300, 231.5, 75, 25, 690));

    const locked = chain.trySend(releaseGoal({ owner: owner.publicKey, goalId: 1, amount: 20n * U }), [owner]);
    expect(locked.error).toContain("custom program error: 0x1777"); // 6007 GoalLocked

    chain.setTime(1_006_000n); // past goal 1's unlock time
    const r1 = chain.send(releaseGoal({ owner: owner.publicKey, goalId: 1, amount: 20n * U }), [owner]);
    expect(only(r1.events)).toMatchObject({ name: "GoalMoved", goal: 1, amount: 20n * U, intoGoal: false });
    expect(goal(1).saved).toBe(0n);
    expect(prof().balances).toEqual(bals(300, 231.5, 55, 25, 710));
  });

  it("update_goal changes target and date", () => {
    const { events } = chain.send(updateGoal({ owner: owner.publicKey, goalId: 0, target: 60n * U, unlockAt: 0n }), [owner]);
    expect(events).toEqual([{ name: "GoalUpdated", profile: profilePda(owner.publicKey)[0], goal: 0, target: 60n * U, unlockAt: 0n }]);
    expect([goal(0).target, goal(0).unlockAt]).toEqual([60n * U, 0n]);
  });

  it("close_goal returns rent to its payer and sends savings to Spend", () => {
    const g1 = goalPda(profile, 1)[0];
    const g0 = goalPda(profile, 0)[0];
    const rentBefore = chain.lamports(chain.sponsor.publicKey);
    const goalRent = chain.lamports(g1);
    expect(goalRent).toBeGreaterThan(0n);

    // Goal 1 holds nothing: only GoalClosed is emitted.
    const c1 = chain.send(closeGoal({ owner: owner.publicKey, goalId: 1, rentPayer: chain.sponsor.publicKey }), [owner]);
    expect(only(c1.events)).toMatchObject({ name: "GoalClosed", goal: 1 });
    expect(chain.data(g1)).toBeNull();
    expect(chain.lamports(chain.sponsor.publicKey) - rentBefore).toBe(goalRent - 10_000n); // rent back, less the fee (two signatures)
    expect([prof().goalCount, prof().nextGoalId]).toEqual([1, 2]);

    // Goal 0 holds 55: GoalMoved to Spend, then GoalClosed.
    const c0 = chain.send(closeGoal({ owner: owner.publicKey, goalId: 0, rentPayer: chain.sponsor.publicKey }), [owner]);
    expect(c0.events).toHaveLength(2);
    expect(c0.events[0]).toMatchObject({ name: "GoalMoved", goal: 0, pocket: SPEND, amount: 55n * U, intoGoal: false });
    expect(c0.events[1]).toMatchObject({ name: "GoalClosed", goal: 0 });
    expect(chain.data(g0)).toBeNull();
    expect(prof().balances).toEqual(bals(300, 231.5, 0, 25, 765));
    expect(prof().goalCount).toBe(0);
  });

  it("reconcile books money sent straight to the vault into Spend, once", () => {
    chain.send(chain.splTransfer(strangerToken, vault, stranger.publicKey, 7n * U), [stranger]);
    expect(chain.tokenBalance(vault)).toBe(1328_500_000n);
    expect(prof().balances).toEqual(bals(300, 231.5, 0, 25, 765)); // the books do not know yet

    const { events } = chain.send(reconcile({ owner: owner.publicKey }), [owner]);
    expect(only(events)).toMatchObject({ name: "Reconciled", amount: 7n * U });
    expect(prof().balances).toEqual(bals(300, 231.5, 0, 25, 772));

    const again = chain.send(reconcile({ owner: owner.publicKey }), [owner]);
    expect(again.events).toEqual([]); // nothing left to book, no event
    expect(prof().balances).toEqual(bals(300, 231.5, 0, 25, 772));
  });

  it("with no goals left a stranger's deposit needs no goal accounts: Tax 15, Spend 85", () => {
    const { events } = chain.send(
      deposit({ payer: stranger.publicKey, payerToken: strangerToken, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [], amount: 100n * U, useSplit: true }),
      [stranger],
    );
    expect(only(events)).toMatchObject({ name: "PaymentSplit", bills: 0n, tax: 15n * U, goals: 0n, buffer: 0n, spend: 85n * U, goalFills: [] });
    const p = prof();
    expect(p.balances).toEqual(bals(300, 246.5, 0, 25, 857));
    // The books and the vault agree: 300 + 246.5 + 25 + 857 = 1428.5 USDC.
    expect(chain.tokenBalance(vault)).toBe(1_428_500_000n);
    expect(p.balances.reduce((a, b) => a + b, 0n)).toBe(chain.tokenBalance(vault));
  });
});
