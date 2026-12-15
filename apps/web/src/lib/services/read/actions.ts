"use server";
import bs58 from "bs58";
import { saveSortedAs } from "@/lib/data/activity-tags";
import { listBills } from "@/lib/data/bills";
import { listGoals } from "@/lib/data/goals";
import type { Twin } from "@/lib/afford/what-if";
import { ARRIVAL_INFO, type ActivityPage, type ArrivalKind, type BillsPage, type CurrencyCode, type GoalsPage, type HomeSummary, type MePage, type SplitPage, type TaxPage, type Transaction } from "@/lib/mock";
import { buildTwin } from "./afford";
import { buildBills, nextBillOf } from "./bills";
import { buildActivity, buildHome, buildMe, buildMore, buildSplit, currencyOf, usdc } from "./build";
import { ChainReadError, HISTORY_CAP } from "./chain";
import { realDeps } from "./deps";
import { buildGoals, goalsLocked, goalsRoom, readGoals } from "./goals";
import { loadContext, ReadError, type Need } from "./load";
import { buildTax } from "./tax";
import { officialRates } from "@/lib/tax/cbn-rates";
import type { Context } from "./build";

// Server side of the real getHome, getSplit, getActivity, getTax, getMe and mockSortPayment in lib/mock (./index.ts is the
// side screens import). Each returns a result instead of throwing, because Next hides the message of an error
// thrown out of a server action in production.

export type ReadResult<T> = { ok: true; data: T } | { ok: false; reason: string };

const READ_FAILED = "We couldn’t load this just now.";

async function read<T>(need: Need, build: (c: Context) => T | Promise<T>): Promise<ReadResult<T>> {
  try {
    return { ok: true, data: await build(await loadContext(realDeps(), need)) };
  } catch (e) {
    if (e instanceof ReadError || e instanceof ChainReadError) return { ok: false, reason: e.message };
    console.error("read: unexpected failure", e instanceof Error ? e.name : typeof e);
    return { ok: false, reason: READ_FAILED };
  }
}

/** The start of the month `back` months before now's, in unix seconds (UTC). */
const monthStart = (now: Date, back: number) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1) / 1000;
/** A page of Activity: a "See more" adds this many transactions. */
const PAGE = 20;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export async function loadHome(): Promise<ReadResult<HomeSummary>> {
  // Money in shows six months: this one and the five before it
  // shortcut: prices at the time are looked up for the newest 8 payment hours only (each is a CoinGecko call, on every
  // Home and bell load); older payments use today's rate, so with more, "This month" in local money can differ from
  // Activity's (40). Fix after 15 Dec with stored monthly totals.
  return read({ user: true, history: (now) => ({ since: monthStart(now, 5), min: PAGE, cap: HISTORY_CAP }), tags: true, invoices: true, lookup: { max: 8, names: ["PaymentSplit", "Withdrawn"] } }, async (c) => {
    const home = buildHome(c);
    // the next bill is one line in the bell: bills that cannot be read leave it out, and Home still opens
    try {
      return { ...home, ...nextBillOf(await billsOf(c), c.now) };
    } catch (e) {
      if (!(e instanceof ReadError)) throw e;
      return home;
    }
  });
}

/** The saved bills against the Bills pocket. A bill from before a change of country needs its own currency's rate. */
async function billsOf(c: Context): Promise<BillsPage> {
  const stored = await listBills();
  if (!stored.ok) throw new ReadError(stored.reason);
  const rates = new Map<CurrencyCode, number>([[currencyOf(c), c.rate.usdcToLocal], ["USD", 1]]);
  for (const cur of new Set(stored.data.map((b) => b.currency))) {
    if (rates.has(cur)) continue;
    const r = await realDeps().rate(cur);
    if (!r.ok) throw new ReadError(r.reason);
    rates.set(cur, r.data.usdcToLocal);
  }
  return buildBills(c, stored.data, (cur) => rates.get(cur)!);
}

export async function loadBills(): Promise<ReadResult<BillsPage>> {
  return read({}, billsOf);
}

/** Can I afford this?: the pockets, the bills, and this month's payments and the three months' before it. */
export async function loadTwin(): Promise<ReadResult<Twin>> {
  return read({ history: (now) => ({ since: monthStart(now, 3), min: 0, cap: HISTORY_CAP }), tags: true, lookup: { max: 40, names: ["PaymentSplit", "Withdrawn"] } }, async (c) => {
    const [bills, goals] = await Promise.all([billsOf(c), goalsOf(c)]);
    return buildTwin(c, bills, goalsRoom(goals) > BigInt(0), usdc(goalsLocked(goals, c.now)), usdc(goalsRoom(goals)));
  });
}

const goalsOf = (c: Context) => (c.pockets ? readGoals(realDeps().reader, c.pockets) : Promise.resolve([]));

export async function loadGoals(): Promise<ReadResult<GoalsPage>> {
  return read({}, async (c) => {
    const [stored, chain] = await Promise.all([listGoals(), goalsOf(c)]);
    if (!stored.ok) throw new ReadError(stored.reason);
    return buildGoals(c, stored.data, chain);
  });
}

export async function loadSplit(): Promise<ReadResult<SplitPage>> {
  return read({ history: true, invoices: true, lookup: { max: 1, names: ["PaymentSplit"] } }, async (c) => buildSplit(c, usdc(goalsRoom(await goalsOf(c)))));
}

const ACTIVITY_LOOKUP = { max: 40, names: ["PaymentSplit", "Withdrawn", "Moved", "GoalMoved"] } as const;

/** Activity: the same six months Home reads (so whatever Home or the bell names is here, and every Money in bar's month),
 *  at least a page, and back to `month` (YYYY-MM) when given. */
export async function loadActivity(month?: string): Promise<ReadResult<ActivityPage>> {
  const m = typeof month === "string" ? MONTH.exec(month) : null;
  const history = (now: Date) => {
    const asked = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, 1) / 1000 : Infinity;
    return { since: Math.min(monthStart(now, 5), asked), min: PAGE, cap: HISTORY_CAP };
  };
  return read({ history, tags: true, invoices: true, lookup: ACTIVITY_LOOKUP }, buildActivity);
}

/** The next page of Activity, older than `before` (the signature a page ended on). */
export async function loadMoreActivity(before: string): Promise<ReadResult<{ items: Transaction[]; next: string | null }>> {
  if (!isSignature(before)) return { ok: false, reason: READ_FAILED };
  return read({ history: () => ({ before, min: PAGE, cap: PAGE }), tags: true, invoices: true, lookup: ACTIVITY_LOOKUP }, buildMore);
}

export async function loadMe(): Promise<ReadResult<MePage>> {
  return read({ user: true, rate: false }, buildMe);
}

/** Tax: every payment there is, up to the cap (buildTax refuses past it, as a part of the year would be missing). */
export async function loadTax(): Promise<ReadResult<TaxPage>> {
  return read({ history: () => ({ min: HISTORY_CAP, cap: HISTORY_CAP }), tags: true, invoices: true, lookup: { max: 40, names: ["PaymentSplit"] } }, async (c) =>
    buildTax(c, c.stored?.country === "NG" ? await officialRates() : null));
}

const SORT_FAILED = "We couldn’t sort it just now. The money is safe in your wallet.";
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
/** A Solana transaction signature: base58 of exactly 64 bytes. */
const isSignature = (s: unknown): s is string => typeof s === "string" && SIGNATURE.test(s) && bs58.decode(s).length === 64;

/** Stores how the user sorted a payment that came straight to the address (keyed by its transaction). */
export async function sortPayment(t: Transaction, kind: ArrivalKind): Promise<{ ok: true; tx: Transaction } | { ok: false; reason: string }> {
  const signature = typeof t?.id === "string" ? t.id.split(":")[0] : "";
  if (!isSignature(signature) || typeof kind !== "string" || !Object.hasOwn(ARRIVAL_INFO, kind)) return { ok: false, reason: SORT_FAILED };
  const r = await saveSortedAs(signature, kind);
  if (!r.ok) return { ok: false, reason: r.reason };
  return { ok: true, tx: { ...t, unsorted: false, sortedAs: kind, detail: ARRIVAL_INFO[kind].label } };
}
