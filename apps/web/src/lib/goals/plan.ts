import type { Goal } from "@/lib/mock";

// A goal's display fields from what is stored and what it holds. Pure: the server, the form's preview line and the
// sample data all use it.

const r2 = (n: number) => Math.round(n * 100) / 100;
const MONTH = 30.44;
const noon = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const daysBetween = (a: string, b: string) => Math.round((noon(b) - noon(a)) / 86_400_000);

export type GoalFacts = Omit<Goal, "coveredLocal" | "shortfallLocal" | "usdcToClose" | "monthlyLocal" | "weeksLeft" | "status"> & {
  /** it holds all the network asks of it: priced when it was last set, so a small move in the rate does not un-reach it */
  full?: boolean;
};

export function goalView({ full, ...g }: GoalFacts, today: string, rate: number): Goal {
  const coveredLocal = r2(g.coveredUsdc * rate);
  const gap = Math.max(0, r2(g.targetLocal - coveredLocal));
  const reached = !!g.reachedAt || gap === 0 || (!!full && gap <= g.targetLocal / 100);
  const short = reached ? 0 : gap;
  const days = g.dueDate ? Math.max(0, daysBetween(today, g.dueDate)) : 0;
  // behind the plan: what the whole months gone by should have saved, spread evenly up to the date
  const span = g.dueDate ? daysBetween(g.startDate, g.dueDate) : 0;
  const gone = g.dueDate && today > g.dueDate ? 1 : span > 0 ? Math.min(1, (Math.floor(Math.max(0, daysBetween(g.startDate, today)) / MONTH) * MONTH) / span) : 0;
  const behind = reached ? 0 : (g.behindByLocal ?? Math.max(0, r2(g.targetLocal * gone - coveredLocal)));
  return {
    ...g,
    coveredLocal,
    shortfallLocal: short,
    usdcToClose: r2(short / rate),
    // whole units: what to put aside, not an accounting figure
    monthlyLocal: short && g.dueDate ? Math.ceil(short / Math.max(1, days / MONTH)) : 0,
    weeksLeft: Math.floor(days / 7),
    behindByLocal: behind || undefined,
    status: reached ? "reached" : behind ? "behind" : "on-track",
  };
}

/** What a goal would ask for, before it is saved. */
export const goalPlan = (targetLocal: number, dueDate: string, coveredUsdc: number, today: string, rate: number) =>
  goalView({ id: "preview", name: "", icon: "spark", targetLocal, currency: "USD", dueDate, startDate: today, coveredUsdc, lock: "flexible" }, today, rate);
