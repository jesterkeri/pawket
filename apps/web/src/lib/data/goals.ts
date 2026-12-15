import type { Goal, GoalInput } from "@/lib/mock";
import { dbReason, fail, isIsoDate, isMoney, ok, session, type Result } from "./shared";

/** The stored fields of a Goal. Saved amounts come from the chain; shortfall, weeks left and status are worked out. */
export type StoredGoal = Pick<Goal, "id" | "name" | "icon" | "targetLocal" | "currency" | "dueDate" | "startDate" | "lock"> & {
  onchainGoalId: string | null;
};

/** How a row names its goal: ids start at 0 in every wallet, so one from an account's earlier wallet must not match. */
export const goalKey = (wallet: string, id: number) => `${wallet}:${id}`;

export type GoalRow = {
  id: string; name: string; icon: Goal["icon"]; target_local: number; currency: Goal["currency"];
  due_date: string; start_date: string; lock: Goal["lock"]; onchain_goal_id: string | null;
};

export const goalFromRow = (r: GoalRow): StoredGoal => ({
  id: r.id, name: r.name, icon: r.icon, targetLocal: r.target_local, currency: r.currency,
  dueDate: r.due_date, startDate: r.start_date, lock: r.lock, onchainGoalId: r.onchain_goal_id,
});

export type SaveGoalInput = Omit<GoalInput, "coveredUsdc"> & { currency: Goal["currency"]; startDate?: string; onchainGoalId?: string | null };

export async function listGoals(): Promise<Result<StoredGoal[]>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("goals").select("*").order("due_date");
  if (error) return fail(dbReason(error, "loaded"));
  return ok((data as GoalRow[]).map(goalFromRow));
}

/** Add a goal, or change one when `input.id` is given. `coveredUsdc` is not stored: it is on chain. */
export async function saveGoal(input: SaveGoalInput): Promise<Result<StoredGoal>> {
  if (!input.name.trim()) return fail("Give the goal a name.");
  if (!isMoney(input.targetLocal) || input.targetLocal === 0) return fail("Enter a target above zero.");
  if (!isIsoDate(input.dueDate)) return fail("Choose a date.");
  const s = await session();
  if (!s.ok) return s;
  const row = {
    name: input.name.trim(), icon: input.icon, target_local: input.targetLocal, currency: input.currency,
    due_date: input.dueDate, lock: input.lock ?? "flexible",
    ...(input.startDate ? { start_date: input.startDate } : {}),
    ...(input.onchainGoalId !== undefined ? { onchain_goal_id: input.onchainGoalId } : {}),
  };
  const q = input.id
    ? s.data.db.from("goals").update(row).eq("id", input.id)
    : s.data.db.from("goals").insert({ ...row, user_id: s.data.userId });
  const { data, error } = await q.select("*").maybeSingle();
  if (error) return fail(error.code === "23514" ? "The date has to be on or after the start date." : dbReason(error, "saved"));
  if (!data) return fail("We couldn't find that goal.");
  return ok(goalFromRow(data as GoalRow));
}

export async function deleteGoal(id: string): Promise<Result<{ id: string }>> {
  const s = await session();
  if (!s.ok) return s;
  const { data, error } = await s.data.db.from("goals").delete().eq("id", id).select("id");
  if (error) return fail(dbReason(error, "saved"));
  if (!data?.length) return fail("We couldn't find that goal.");
  return ok({ id });
}
