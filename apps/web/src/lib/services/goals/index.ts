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
const CENT = 10_000n;
const base = (usdc: number) => BigInt(Math.round(usdc * 1e6));
/** The target as the network holds it: USDC at today's rate, rounded up so reaching it covers the local price. */
const targetBase = (targetLocal: number, rate: number) => BigInt(Math.ceil((targetLocal / rate) * 1e6));
const unlockOf = (g: Pick<Goal, "lock" | "dueDate">) => (g.lock === "vault" ? BigInt(Date.parse(`${g.dueDate}T00:00:00Z`) / 1000) : 0n);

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
  const target = targetBase(g.targetLocal, rate);
  const unlockAt = unlockOf(g);
  let id = g.onchainId ?? -1;
  const same = (x: GoalsNow["goals"][number] | undefined) => !!x && BigInt(x.target) === target && BigInt(x.unlockAt) === unlockAt;
  return change(
    ({ owner, now }) => {
      if (g.onchainId === undefined) {
        if (now.goals.length >= MAX_GOALS) return `You can have ${MAX_GOALS} goals at a time. Delete one to add another.`;
        id = now.nextGoalId;
        return [createGoal({ payer: owner, owner, goalId: id, target, unlockAt })];
      }
      const old = now.goals.find((x) => x.id === id);
      if (!old) return GONE;
      if (BigInt(old.unlockAt) > BigInt(Math.floor(Date.now() / 1000)) && unlockAt < BigInt(old.unlockAt)) return "A locked vault’s date can only move later.";
      return same(old) ? [] : [updateGoal({ owner, goalId: id, target, unlockAt })];
    },
    (after) => same(after.goals.find((x) => x.id === id)),
    async ({ me }) => {
      const r = await storeGoal(id, { name: g.name, icon: g.icon, targetLocal: g.targetLocal, currency: g.currency, dueDate: g.dueDate, lock: g.lock }, me).catch(() => no(""));
      return r.ok ? { ok: true } : { ok: false, made: id, reason: "Your goal is made, but we couldn’t save its name and date. Press the button again to finish." };
    },
  );
}

/** Moves money from Spend into a goal. Never more than it still needs, and its target is set to today's price first. */
export async function moveIn(g: Goal, amountUsdc: number, rate: number): Promise<GoalResult> {
  let before: GoalsNow | null = null;
  let amount = 0n;
  return change(
    ({ owner, now }) => {
      const old = now.goals.find((x) => x.id === g.onchainId);
      if (!old) return GONE;
      const target = targetBase(g.targetLocal, rate);
      const room = target - BigInt(old.saved);
      const spend = BigInt(now.spend);
      if (room <= 0n) return "This goal already holds all it needs.";
      amount = base(amountUsdc);
      // within a cent of all it needs, or of all there is, means all of it
      if (amount > room - CENT) amount = room;
      if (amount > spend && amount - spend <= CENT) amount = spend;
      if (amount > spend) return "That’s more than you have in Spend.";
      if (amount <= 0n) return "Enter an amount above zero.";
      before = now;
      const reprice = BigInt(old.target) === target ? [] : [updateGoal({ owner, goalId: old.id, target, unlockAt: BigInt(old.unlockAt) })];
      return [...reprice, fundGoal({ owner, goalId: old.id, from: SPEND, amount })];
    },
    (after) => moved(before, after, g.onchainId, amount),
  );
}

/** Moves money from a goal back to Spend; a locked one refuses until its date. */
export async function moveOut(g: Goal, amountUsdc: number): Promise<GoalResult> {
  let before: GoalsNow | null = null;
  let amount = 0n;
  return change(
    ({ owner, now }) => {
      const old = now.goals.find((x) => x.id === g.onchainId);
      if (!old) return GONE;
      const saved = BigInt(old.saved);
      amount = base(amountUsdc);
      if (amount > saved - CENT && amount - saved <= CENT) amount = saved;
      if (amount > saved) return "That’s more than this goal holds.";
      if (amount <= 0n) return "Enter an amount above zero.";
      before = now;
      return [releaseGoal({ owner, goalId: old.id, amount })];
    },
    (after) => moved(before, after, g.onchainId, -amount),
  );
}

/** Both sides of the move show on the network: the goal and Spend. */
function moved(before: GoalsNow | null, after: GoalsNow, id: number | undefined, amount: bigint): boolean {
  const saved = (n: GoalsNow | null) => BigInt(n?.goals.find((x) => x.id === id)?.saved ?? -1);
  return !!before && saved(after) === saved(before) + amount && BigInt(after.spend) === BigInt(before.spend) - amount;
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
