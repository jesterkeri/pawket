import "server-only";
import { PROGRAM_ID, decodeGoal, goalPda, type Goal as ChainGoal } from "@pawket/pockets-client";
import { goalKey, type StoredGoal } from "@/lib/data/goals";
import { goalView } from "@/lib/goals/plan";
import type { GoalsPage } from "@/lib/mock";
import { currencyOf, usdc, type Context } from "./build";
import { ChainReadError, NETWORK_DOWN, type ChainReader, type PocketsRead } from "./chain";

// Goals: which there are, what each holds and whether it is locked come from the network. The name, picture, date and
// local target come from the account. A row whose goal is gone from the network is not shown.

const WAVE = 20;
// shortcut: goals are found by reading ids newest first, at most this many; a longer history of deleted ones needs an index
const MAX_READS = 200;

/** Every goal the profile has, by id. Closed ones leave gaps in the ids and are passed over. */
export async function readGoals(conn: Pick<ChainReader, "getAccountInfo">, p: PocketsRead): Promise<ChainGoal[]> {
  const { goalCount, nextGoalId } = p.profile;
  const out: ChainGoal[] = [];
  for (let next = nextGoalId - 1; out.length < goalCount && next >= 0; next -= WAVE) {
    if (nextGoalId - 1 - next >= MAX_READS) throw new ChainReadError("This account has too many past goals for Pawket to read just now.");
    const ids = Array.from({ length: Math.min(WAVE, next + 1) }, (_, i) => next - i);
    let found: Awaited<ReturnType<ChainReader["getAccountInfo"]>>[];
    try {
      found = await Promise.all(ids.map((id) => conn.getAccountInfo(goalPda(p.profileKey, id)[0])));
    } catch {
      throw new ChainReadError(NETWORK_DOWN);
    }
    for (const a of found) {
      // a closed goal's address can be sent SOL by anyone: an account the program does not own is no goal
      if (!a || !a.owner.equals(PROGRAM_ID)) continue;
      try {
        const g = decodeGoal(a.data);
        if (g.profile.equals(p.profileKey)) out.push(g);
      } catch {
        throw new ChainReadError("One of your goals isn’t one Pawket can read on the network.");
      }
    }
  }
  // read between two changes: a goal is missing, so nothing is shown rather than too little
  if (out.length !== goalCount) throw new ChainReadError(NETWORK_DOWN);
  return out.sort((a, b) => a.id - b.id);
}

/** What the goals can still take from the Goals share. With none, the program sends that share to Spend. */
export const goalsRoom = (goals: ChainGoal[]) => goals.reduce((a, g) => a + (g.target > g.saved ? g.target - g.saved : 0n), 0n);

/** What locked vaults hold: not the owner's to use before their dates. */
export const goalsLocked = (goals: ChainGoal[], now: Date) => goals.reduce((a, g) => a + (g.unlockAt > BigInt(Math.floor(now.getTime() / 1000)) ? g.saved : 0n), 0n);

export function buildGoals(c: Context, stored: StoredGoal[], chain: ChainGoal[]): GoalsPage {
  const rate = c.rate.usdcToLocal;
  const today = c.now.toISOString().slice(0, 10);
  const now = BigInt(Math.floor(c.now.getTime() / 1000));
  const rows = new Map(stored.map((s) => [s.onchainGoalId, s]));
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const all = chain.map((g) => {
    const s = rows.get(goalKey(c.wallet ?? "", g.id));
    const until = g.unlockAt > 0n ? new Date(Number(g.unlockAt) * 1000).toISOString().slice(0, 10) : "";
    return goalView(
      {
        id: s?.id ?? `goal_${g.id}`,
        onchainId: g.id,
        name: s?.name ?? `Goal ${g.id + 1}`,
        icon: s?.icon ?? "spark",
        // a target from before a change of country is what the network holds, in today's currency
        targetLocal: s && s.currency === currencyOf(c) ? s.targetLocal : r2(usdc(g.target) * rate),
        currency: currencyOf(c),
        // no row: made on the network, but its name and date were not saved. The screen asks for them
        unnamed: s ? undefined : true,
        dueDate: until || (s?.dueDate ?? ""),
        startDate: s?.startDate ?? today,
        coveredUsdc: usdc(g.saved),
        lock: g.unlockAt > 0n ? "vault" : "flexible",
        locked: g.unlockAt > now,
        full: g.saved >= g.target,
      },
      today,
      rate,
    );
  });
  const b = c.pockets?.profile.balances;
  const held = b ? usdc(b[2]) : 0;
  const spend = b ? usdc(b[4]) : 0;
  return {
    currency: currencyOf(c),
    rate: c.rate,
    savedUsdc: held,
    savedLocal: r2(held * rate),
    sharePercent: c.pockets ? r2(c.pockets.profile.sharesBps[2] / 100) : 0,
    shareToSpend: goalsRoom(chain) === 0n,
    spendUsdc: spend,
    spendLocal: r2(spend * rate),
    goals: all.filter((g) => g.status !== "reached"),
    reached: all.filter((g) => g.status === "reached"),
  };
}
