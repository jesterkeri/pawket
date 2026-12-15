"use server";
import { deleteGoal, listGoals, saveGoal, type SaveGoalInput } from "@/lib/data/goals";
import { getWalletAddress } from "@/lib/data/wallet";
import { fail, ok, session, type Result } from "@/lib/data/shared";
import { ACCOUNT_CHANGED } from "@/lib/services/account/messages";
import { ChainReadError, defaultReader, readPockets } from "@/lib/services/read/chain";
import { readGoals } from "@/lib/services/read/goals";

// Server side of changing goals: the network's state before and after a change, and the stored name, picture and date.

/** Amounts in USDC base units, as text (they can pass what a number holds exactly). */
export type GoalsNow = { nextGoalId: number; spend: string; goals: { id: number; target: string; saved: string; unlockAt: string; rentPayer: string }[] };

/** The signed-in account's own goals and Spend on the network; null when its pockets are not set up yet. */
export async function readGoalsNow(): Promise<Result<GoalsNow | null>> {
  const w = await getWalletAddress();
  if (!w.ok) return w;
  if (!w.data) return ok(null);
  try {
    const reader = defaultReader();
    const p = await readPockets(reader, w.data);
    if (!p) return ok(null);
    const goals = await readGoals(reader, p);
    return ok({
      nextGoalId: p.profile.nextGoalId,
      spend: String(p.profile.balances[4]),
      goals: goals.map((g) => ({ id: g.id, target: String(g.target), saved: String(g.saved), unlockAt: String(g.unlockAt), rentPayer: g.rentPayer.toBase58() })),
    });
  } catch (e) {
    return fail(e instanceof ChainReadError ? e.message : "We can't reach the network right now. Try again in a moment.");
  }
}

/** The row stored for a goal on the network, for the account it was made for only. */
async function rowOf(goal: unknown, account: string): Promise<Result<string | null>> {
  if (!Number.isInteger(goal) || (goal as number) < 0) return fail("We couldn't find that goal.");
  const s = await session();
  if (!s.ok) return s;
  if (s.data.userId !== account) return fail(ACCOUNT_CHANGED);
  const rows = await listGoals();
  if (!rows.ok) return rows;
  return ok(rows.data.find((r) => r.onchainGoalId === String(goal))?.id ?? null);
}

/** Stores a goal's name, picture, date and local target, after the network took it. Safe to repeat. */
export async function storeGoal(goal: number, input: Omit<SaveGoalInput, "id" | "onchainGoalId" | "startDate">, account: string): Promise<Result<null>> {
  try {
    const row = await rowOf(goal, account);
    if (!row.ok) return row;
    const { name, icon, targetLocal, currency, dueDate, lock } = input;
    const r = await saveGoal({ id: row.data ?? undefined, name, icon, targetLocal, currency, dueDate, lock, onchainGoalId: String(goal) });
    return r.ok ? ok(null) : r;
  } catch {
    return fail("We couldn't save that. Try again in a moment.");
  }
}

/** Forgets a deleted goal's row. One left behind is never shown: its goal is gone from the network, and ids are not used twice. */
export async function forgetGoal(goal: number, account: string): Promise<void> {
  try {
    const row = await rowOf(goal, account);
    if (row.ok && row.data) await deleteGoal(row.data);
  } catch {}
}
