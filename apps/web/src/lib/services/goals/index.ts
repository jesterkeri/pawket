// Goals, browser side: each change is signed with the passkey and made on the network first, then its name and date are
// stored. Devnet only. A send that reports a failure may still have landed, so the network is read again before saying so.
import { MAX_GOALS, SPEND, closeGoal, createGoal, fundGoal, releaseGoal, updateGoal } from "@pawket/pockets-client";
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import type { Goal } from "@/lib/mock";
import { ownWallet, startAccount } from "@/lib/services/account";
import { signAndSend } from "@/lib/wallet";
import { forgetGoal, readGoalsNow, storeGoal, type GoalsNow } from "./actions";

/** `made`: the goal is on the network but its details are not stored, so trying again must finish that one, not make another. */
export type GoalResult = { ok: true } | { ok: false; reason: string; made?: number };
export type GoalDetails = Pick<Goal, "name" | "icon" | "targetLocal" | "currency" | "dueDate" | "lock">;

const no = (reason: string) => ({ ok: false as const, reason });
const GONE = "That goal isn’t there any more. Reload the page to see your goals.";
const OFFLINE = "The connection dropped, so we can’t tell if that went through. Reload the page to check.";
const VAULT_DATE = "A locked vault needs a later date: that one has already started.";
const CENT = 10_000n;
const base = (usdc: number) => BigInt(Math.round(usdc * 1e6));
/** The target as the network holds it: USDC at today's rate, rounded up so reaching it covers the local price. */
const targetBase = (targetLocal: number, rate: number) => BigInt(Math.ceil((targetLocal / rate) * 1e6));
const unlockOf = (g: Pick<Goal, "lock" | "dueDate">) => (g.lock === "vault" ? BigInt(Date.parse(`${g.dueDate}T00:00:00Z`) / 1000) : 0n);

// What an attempt that was not seen to land would have done. It may land after we looked, and pressing the button again
// must then finish that one, not do it twice. (While it is unresolved, LazorKit itself refuses to sign another.)
let lateGoal: { me: string; id: number; name: string; price: string } | null = null;
let lateMove: { me: string; goal: number; asked: number; before: GoalsNow; into: bigint } | null = null;

type Start = { me: string; owner: PublicKey; now: GoalsNow };

/** One change: who and which wallet, the network as it is, the signature, and whether it landed. */
async function change(plan: (s: Start) => TransactionInstruction[] | string, landed: (after: GoalsNow) => boolean, then?: (s: Start) => Promise<GoalResult>): Promise<GoalResult> {
  try {
    const me = await startAccount();
    if (!me.ok) return me;
    const w = await ownWallet();
    if (!w.ok) return no(w.reason);
    const now = await readGoalsNow();
    if (!now.ok) return no(now.reason);
    if (!now.data) return no("Your pockets aren’t set up on the network yet. Finish setting up your wallet first.");
    const s = { me: me.id, owner: w.owner, now: now.data };
    const ix = plan(s);
    if (typeof ix === "string") return no(ix);
    if (ix.length) {
      const sent = await signAndSend(ix);
      if (!sent.ok) {
        const after = await readGoalsNow();
        if (!(after.ok && after.data && landed(after.data))) return no(sent.reason);
      }
    }
    return then ? await then(s) : { ok: true };
  } catch {
    return no(OFFLINE);
  }
}

/** Adds a goal, or changes the one with `onchainId`. */
export async function saveGoal(g: GoalDetails & { onchainId?: number }, rate: number): Promise<GoalResult> {
  if (!g.name.trim() || !(g.targetLocal > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(g.dueDate)) return no("Give the goal a name, a price and a date.");
  if (!(rate > 0) || g.targetLocal / rate > 1e9) return no("That price is more than a goal can hold.");
  let target = targetBase(g.targetLocal, rate);
  const unlockAt = unlockOf(g);
  const name = g.name.trim();
  const price = [g.targetLocal, g.currency, g.dueDate, g.lock].join();
  let id = g.onchainId ?? -1;
  const same = (x: GoalsNow["goals"][number] | undefined) => !!x && BigInt(x.target) === target && BigInt(x.unlockAt) === unlockAt;
  return change(
    ({ me, owner, now }) => {
      const ended = g.lock === "vault" && unlockAt <= BigInt(Math.floor(Date.now() / 1000));
      if (id < 0 && lateGoal?.me === me && (lateGoal.name === name || lateGoal.price === price) && now.goals.some((x) => x.id === lateGoal!.id)) id = lateGoal.id;
      if (id < 0) {
        if (ended) return VAULT_DATE;
        if (now.goals.length >= MAX_GOALS) return `You can have ${MAX_GOALS} goals at a time. Delete one to add another.`;
        id = now.nextGoalId;
        lateGoal = { me, id, name, price };
        return [createGoal({ payer: owner, owner, goalId: id, target, unlockAt })];
      }
      const old = now.goals.find((x) => x.id === id);
      if (!old) return GONE;
      if (BigInt(old.unlockAt) > BigInt(Math.floor(Date.now() / 1000)) && unlockAt < BigInt(old.unlockAt)) return "A locked vault’s date can only move later.";
      if (ended && BigInt(old.unlockAt) !== unlockAt) return VAULT_DATE;
      // the same price keeps the target it was given: today's rate would ask more of a goal that is already reached
      if (old.price?.local === g.targetLocal && old.price.currency === g.currency) target = BigInt(old.target);
      return same(old) ? [] : [updateGoal({ owner, goalId: id, target, unlockAt })];
    },
    (after) => same(after.goals.find((x) => x.id === id)),
    async ({ me }) => {
      // it is on the network: from here the form carries its number (`made`), and another form is another goal
      lateGoal = null;
      const r = await storeGoal(id, { name: g.name, icon: g.icon, targetLocal: g.targetLocal, currency: g.currency, dueDate: g.dueDate, lock: g.lock }, me).catch(() => no(""));
      return r.ok ? { ok: true } : { ok: false, made: id, reason: "Your goal is made, but we couldn’t save its name and date. Press the button again to finish." };
    },
  );
}

/** Moves money from Spend into a goal. Never more than it still needs, and its target is set to today's price first. */
export const moveIn = (g: Goal, amountUsdc: number, rate: number): Promise<GoalResult> =>
  move(g, amountUsdc, ({ owner, now }, old) => {
    const target = targetBase(g.targetLocal, rate);
    const room = target - BigInt(old.saved);
    const spend = BigInt(now.spend);
    if (room <= 0n) return "This goal already holds all it needs.";
    let amount = base(amountUsdc);
    // within a cent of all it needs, or of all there is, means all of it
    if (amount > room - CENT) amount = room;
    if (amount > spend && amount - spend <= CENT) amount = spend;
    if (amount > spend) return "That’s more than you have in Spend.";
    if (amount <= 0n) return "Enter an amount above zero.";
    const reprice = BigInt(old.target) === target ? [] : [updateGoal({ owner, goalId: old.id, target, unlockAt: BigInt(old.unlockAt) })];
    return { into: amount, ix: [...reprice, fundGoal({ owner, goalId: old.id, from: SPEND, amount })] };
  });

/** Moves money from a goal back to Spend; a locked one refuses until its date. */
export const moveOut = (g: Goal, amountUsdc: number): Promise<GoalResult> =>
  move(g, -amountUsdc, ({ owner }, old) => {
    const saved = BigInt(old.saved);
    let amount = base(amountUsdc);
    if (amount > saved - CENT && amount - saved <= CENT) amount = saved;
    if (amount > saved) return "That’s more than this goal holds.";
    if (amount <= 0n) return "Enter an amount above zero.";
    return { into: -amount, ix: [releaseGoal({ owner, goalId: old.id, amount })] };
  });

/** `asked`: the amount typed, below zero for one out of the goal; `into`: what the goal gains by the plan. */
async function move(g: Goal, asked: number, plan: (s: Start, old: GoalsNow["goals"][number]) => { into: bigint; ix: TransactionInstruction[] } | string): Promise<GoalResult> {
  const id = g.onchainId ?? -1;
  const r = await change(
    (s) => {
      const late = lateMove;
      // the same move again, from a screen that still shows what the goal held before it: it landed after all
      if (late?.me === s.me && late.goal === id && late.asked === asked && base(g.coveredUsdc) === savedIn(late.before, id) && moved(late.before, s.now, id, late.into)) return [];
      const old = s.now.goals.find((x) => x.id === id);
      if (!old) return GONE;
      const p = plan(s, old);
      if (typeof p === "string") return p;
      lateMove = { me: s.me, goal: id, asked, before: s.now, into: p.into };
      return p.ix;
    },
    (after) => !!lateMove && moved(lateMove.before, after, id, lateMove.into),
  );
  if (r.ok) lateMove = null;
  return r;
}

const savedIn = (n: GoalsNow, id: number) => BigInt(n.goals.find((x) => x.id === id)?.saved ?? -1);
/** The goal gained exactly this (and Spend went down: a payment that fills a goal by the same amount raises it); or, when a
 *  payment filled it in the same moment, at least this while Spend shows the move. */
function moved(before: GoalsNow, after: GoalsNow, id: number, into: bigint): boolean {
  const gained = savedIn(after, id) - savedIn(before, id);
  return (gained === into && (into < 0n || BigInt(after.spend) < BigInt(before.spend))) || (gained > into && BigInt(after.spend) === BigInt(before.spend) - into);
}

/** Deletes a goal; what it holds goes back to Spend. A locked one that holds money refuses until its date. */
export async function removeGoal(g: Goal): Promise<GoalResult> {
  const id = g.onchainId ?? -1;
  return change(
    ({ owner, now }) => {
      const old = now.goals.find((x) => x.id === id);
      // already gone (another tab, or a delete that was reported as failed)
      return old ? [closeGoal({ owner, goalId: id, rentPayer: new PublicKey(old.rentPayer) })] : [];
    },
    (after) => !after.goals.some((x) => x.id === id),
    async ({ me }) => {
      await forgetGoal(id, me).catch(() => {});
      return { ok: true };
    },
  );
}
