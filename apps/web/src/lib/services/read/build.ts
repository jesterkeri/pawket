import "server-only";
import { U64_MAX, type PocketsEvent } from "@pawket/pockets-client";
import type { ActivityTag } from "@/lib/data/activity-tags";
import type { StoredInvoice } from "@/lib/data/invoices";
import type { StoredProfile } from "@/lib/data/profile";
import {
  ARRIVAL_INFO,
  DEFAULT_FUNDING_ORDER,
  POCKET_INFO,
  type ActivityPage,
  type CurrencyCode,
  type FundedPocket,
  type HomeSummary,
  type MePage,
  type PocketKind,
  type SplitPage,
  type Transaction,
} from "@/lib/mock";
import type { HistoryItem, PocketsRead } from "./chain";

// Pure composition: real inputs in, the screens' types out. No network here, so every rule is testable.

export const KINDS: PocketKind[] = ["bills", "tax", "goals", "buffer", "spend"];
const FUNDED: FundedPocket[] = ["bills", "tax", "goals", "buffer"];

export type Rate = HomeSummary["rate"];

export type Context = {
  now: Date;
  user: { name: string | null; email: string; createdAt: string | null };
  stored: StoredProfile | null;
  /** The saved wallet address, or null before one is created. */
  wallet: string | null;
  /** The profile on chain, or null before one is set up. */
  pockets: PocketsRead | null;
  history: HistoryItem[];
  /** Where older history starts (a signature), null when all of it was read. */
  historyNext?: string | null;
  tags: ActivityTag[];
  invoices: StoredInvoice[];
  /** The rows marked waiting that the chain still has open (only those are waiting), each with the USDC amount (base
   *  units) it holds on chain: what the client pays, fixed when it was sent. */
  openInvoices: Map<string, bigint>;
  /** Today's rate in the account's currency (never read when the screen did not ask for it: see Need.rate). */
  rate: Rate;
  /** USDC price in the local currency at a time, by unix second, when CoinGecko had one. */
  rateAt: (unixSeconds: number) => number | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
export const usdc = (base: bigint): number => Number(base) / 1e6;
const money = (n: number) => r2(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const short = (a: string) => `${a.slice(0, 4)}...${a.slice(-4)}`;
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const iso = (sec: number) => new Date(sec * 1000).toISOString();
const monthKey = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
const monthName = (d: Date, style: "long" | "short") => d.toLocaleDateString("en-US", { month: style, timeZone: "UTC" });

export const currencyOf = (c: Context): CurrencyCode => c.stored?.currency ?? "USD";

/* ---------------------------------------------------------------- profile, shares, order */

function fundingOrder(c: Context): FundedPocket[] {
  const chain = c.pockets?.profile.order;
  if (chain && [...chain].sort().join() === "0,1,2,3") return chain.map((i) => FUNDED[i]);
  const s = c.stored?.fundingOrder;
  if (s && s.length === 4 && new Set(s).size === 4) return [...s];
  return [...DEFAULT_FUNDING_ORDER];
}

/** Percent of each payment per pocket. Spend is what is left. No saved split yet means everything to Spend. */
function shares(c: Context): Record<PocketKind, number> {
  const bps = c.pockets?.profile.sharesBps;
  const own = bps ? bps.map((b) => r2(b / 100)) : c.stored?.splitShares ? FUNDED.map((k) => c.stored!.splitShares![k]) : [0, 0, 0, 0];
  const spend = r2(100 - own.reduce((a, b) => a + b, 0));
  return { bills: own[0], tax: own[1], goals: own[2], buffer: own[3], spend };
}

function profileOf(c: Context): HomeSummary["profile"] {
  const country = c.stored?.country ?? "OTHER";
  const p: HomeSummary["profile"] = { country, currency: currencyOf(c), fundingOrder: fundingOrder(c) };
  if (c.stored?.taxPercentOverride != null) p.taxPercentOverride = c.stored.taxPercentOverride;
  return p;
}

/* ------------------------------------------------------------------------ transactions */

const invoiceByHex = (c: Context) => new Map(c.invoices.map((i) => [i.id.replace(/-/g, "").toLowerCase(), i]));
const kindOf = (i: number): PocketKind | undefined => KINDS[i];

/** Every money event as the Activity screen shows it, newest first. */
export function transactions(c: Context): Transaction[] {
  const owner = c.pockets?.profile.owner.toBase58() ?? null;
  const invs = invoiceByHex(c);
  const tags = new Map(c.tags.map((t) => [t.signature, t]));
  const out: Transaction[] = [];
  for (const h of c.history) {
    const t = toTransaction(h, c, owner, invs, tags.get(h.signature));
    if (t) out.push(t);
  }
  return out;
}

function toTransaction(h: HistoryItem, c: Context, owner: string | null, invs: Map<string, StoredInvoice>, tag: ActivityTag | undefined): Transaction | null {
  const e: PocketsEvent = h.event;
  const then = c.rateAt(h.blockTime);
  const rate = then ?? c.rate.usdcToLocal;
  const base = {
    id: `${h.signature}:${h.index}`,
    at: iso(h.blockTime),
    rateAtTime: rate,
    // no price for that hour (or past the lookups a screen makes): today's, and said so
    ...(then === null ? { rateIsToday: true as const } : {}),
    rateSource: "CoinGecko" as const,
    txUrl: `https://explorer.solana.com/tx/${h.signature}?cluster=devnet`,
  };
  switch (e.name) {
    case "PaymentSplit": {
      const amountUsdc = usdc(e.amount);
      const inv = e.invoice ? invs.get(hex(e.invoice)) : undefined;
      const payer = e.payer.toBase58();
      const sortedAs = tag?.sortedAs ?? undefined;
      // paid from the owner's own wallet (the sign-up test dollars, or their own invoice): theirs already, never income
      const own = payer === owner;
      const unsorted = !e.invoice && !sortedAs && !own;
      const split: Partial<Record<PocketKind, number>> = {};
      for (const [k, v] of [["bills", e.bills], ["tax", e.tax], ["goals", e.goals], ["buffer", e.buffer], ["spend", e.spend]] as const) if (v > 0n) split[k] = usdc(v);
      return {
        ...base,
        direction: "in",
        counterparty: inv ? inv.client.name : e.invoice ? "Invoice payment" : own ? "Your own wallet" : "An address Pawket doesn’t know",
        detail: inv ? `Invoice ${inv.number}` : e.invoice ? "Invoice payment" : sortedAs ? ARRIVAL_INFO[sortedAs].label : own ? "Moved into your pockets" : "Sent straight to your address",
        amountUsdc,
        localAtTime: r2(amountUsdc * rate),
        wallet: short(payer),
        split,
        ...(inv ? { invoiceId: inv.number } : {}),
        ...(e.invoice ? {} : { via: "address" as const }),
        ...(own ? { own: true as const } : {}),
        ...(unsorted ? { unsorted: true } : {}),
        ...(sortedAs ? { sortedAs } : {}),
      };
    }
    case "Withdrawn": {
      const amountUsdc = usdc(e.amount);
      const to = e.to.toBase58();
      const pocket = kindOf(e.pocket);
      return {
        ...base,
        direction: "out",
        counterparty: to === owner ? "Your wallet" : short(to),
        detail: pocket ? `Sent from ${POCKET_INFO[pocket].name}` : "Sent from a pocket",
        amountUsdc,
        localAtTime: r2(amountUsdc * rate),
        wallet: short(to),
        ...(pocket ? { pocket } : {}),
      };
    }
    case "Moved": {
      const from = kindOf(e.from);
      const to = kindOf(e.to);
      if (!from || !to) return null;
      const amountUsdc = usdc(e.amount);
      return { ...base, direction: "move", counterparty: `${POCKET_INFO[from].name} to ${POCKET_INFO[to].name}`, detail: "Between your pockets", amountUsdc, localAtTime: r2(amountUsdc * rate), pocket: from, to };
    }
    case "GoalMoved": {
      const p = kindOf(e.pocket);
      if (!p) return null;
      const amountUsdc = usdc(e.amount);
      return {
        ...base,
        direction: "move",
        counterparty: "A goal",
        detail: e.intoGoal ? `From ${POCKET_INFO[p].name} into a goal` : `From a goal into ${POCKET_INFO[p].name}`,
        amountUsdc,
        localAtTime: r2(amountUsdc * rate),
        pocket: e.intoGoal ? p : "goals",
        to: e.intoGoal ? "goals" : p,
      };
    }
    case "ProfileCreated":
      // a quiet entry: nothing moved
      return { ...base, direction: "move", counterparty: "Pockets set up", detail: "Your pockets are ready", amountUsdc: 0, localAtTime: 0 };
    default:
      return null;
  }
}

/* ---------------------------------------------------------------------------- Home */

const emptyPocket = (kind: PocketKind, share: number): HomeSummary["pockets"][number] => ({ kind, balanceUsdc: 0, localValue: 0, sharePercent: share });

export function buildHome(c: Context): HomeSummary {
  const sh = shares(c);
  const bal = c.pockets?.profile.balances;
  const pockets = KINDS.map((kind, i) => {
    if (!bal) return emptyPocket(kind, sh[kind]);
    const balanceUsdc = usdc(bal[i]);
    const p: HomeSummary["pockets"][number] = { kind, balanceUsdc, localValue: r2(balanceUsdc * c.rate.usdcToLocal), sharePercent: sh[kind] };
    const target = i === 0 || i === 3 ? c.pockets!.profile.targets[i] : U64_MAX;
    if (target !== U64_MAX) {
      p.targetUsdc = usdc(target);
      p.targetLabel = "the target you set";
    }
    return p;
  });
  const availableUsdc = pockets[4].balanceUsdc;
  const setAsideUsdc = r2(pockets.slice(0, 4).reduce((a, p) => a + p.balanceUsdc, 0));

  const all = transactions(c);
  const money_ = all.filter((t) => t.direction === "in" || t.direction === "out");
  let nIn = 0;
  let nOut = 0;
  const received = all.filter((t) => t.direction === "in");

  const today = c.now.toISOString().slice(0, 10);
  const waiting = c.invoices.filter((i) => i.status === "waiting" && c.openInvoices.has(i.id));
  // in USDC, what each client pays: the amount the chain holds, fixed when the invoice was sent (as the Invoices page shows)
  const onChain = (i: StoredInvoice) => usdc(c.openInvoices.get(i.id) ?? 0n);
  const waitingUsdc = r2(waiting.reduce((a, i) => a + onChain(i), 0));
  // in the account's currency, an invoice in that currency is its own total, never a round trip through USDC; one in
  // another currency (from before a change of country) is what it pays, at today's rate
  const waitingLocal = r2(waiting.reduce((a, i) => a + (i.currency === currencyOf(c) ? i.total : onChain(i) * c.rate.usdcToLocal), 0));

  const unsorted = received.filter((t) => t.unsorted);
  const arrived: HomeSummary["arrived"] = unsorted.length
    ? (() => {
        const total = r2(unsorted.reduce((a, t) => a + t.amountUsdc, 0));
        // each at its own day's rate, as the Activity rows it opens show them
        return { count: unsorted.length, id: unsorted[0].id, amountUsdc: total, amountLocal: r2(unsorted.reduce((a, t) => a + t.localAtTime, 0)), at: unsorted[0].at };
      })()
    : null;

  const latest = c.history.find((h) => h.event.name === "PaymentSplit");
  const latestTx = received[0];

  // received per month, oldest first, last six months ending now
  const months: HomeSummary["moneyIn"]["months"] = [];
  const nowKey = monthKey(c.now);
  const perMonth = new Map<number, number>();
  // the owner's own deposit is not money in: it was theirs already
  const earned = received.filter((t) => !t.own);
  for (const t of earned) perMonth.set(monthKey(new Date(t.at)), (perMonth.get(monthKey(new Date(t.at))) ?? 0) + t.amountUsdc);
  for (let back = 5; back >= 0; back--) {
    const d = new Date(Date.UTC(c.now.getUTCFullYear(), c.now.getUTCMonth() - back, 1));
    months.push({ label: monthName(d, "short"), usdc: r2(perMonth.get(monthKey(d)) ?? 0), key: d.toISOString().slice(0, 7) });
  }
  const thisMonth = r2(perMonth.get(nowKey) ?? 0);
  // this month in the account's currency: each payment at its own day's rate, as the rows show it
  const thisMonthLocal = r2(earned.filter((t) => monthKey(new Date(t.at)) === nowKey).reduce((a, t) => a + t.localAtTime, 0));
  // the average over the months shown, from the first with money in (months before it would only pull it down)
  const first = months.findIndex((m) => m.usdc > 0);
  const counted = first < 0 ? [] : months.slice(first);
  const averageUsdc = counted.length ? r2(counted.reduce((a, m) => a + m.usdc, 0) / counted.length) : 0;
  const lastMonth = perMonth.get(nowKey - 1) ?? 0;

  return {
    user: { firstName: firstName(c) },
    profile: profileOf(c),
    rate: c.rate,
    availableUsdc,
    availableLocal: r2(availableUsdc * c.rate.usdcToLocal),
    setAsideUsdc,
    setAsideLocal: r2(setAsideUsdc * c.rate.usdcToLocal),
    companion: latest && latest.event.name === "PaymentSplit" && latestTx ? { text: companionText(latest.event, latestTx, latest.event.payer.toBase58() === c.pockets?.profile.owner.toBase58()), at: iso(latest.blockTime), paymentId: latestTx.id } : null,
    invoices: {
      waiting: waiting.length,
      overdue: waiting.filter((i) => i.dueDate < today).length,
      waitingUsdc,
      waitingLocal,
    },
    arrived,
    // no real source yet: bill status (covered or short) is not worked out
    nextBill: null,
    billsLeftThisMonth: 0,
    pockets,
    goalAlert: null,
    digest: null,
    walletFlags: null,
    // the five newest of each tab (Received, Sent), so a run of one direction never empties the other
    recentActivity: money_.filter((t) => (t.direction === "in" ? nIn++ : nOut++) < 5).map((t) => ({ ...t, direction: t.direction as "in" | "out" })),
    moneyIn: {
      months,
      thisMonthLabel: monthName(c.now, "long"),
      thisMonthUsdc: thisMonth,
      thisMonthLocal,
      changePercent: lastMonth > 0 ? Math.round(((thisMonth - lastMonth) / lastMonth) * 100) : null,
      averageUsdc,
    },
  };
}

function firstName(c: Context): string {
  const n = (c.stored?.displayName ?? c.user.name ?? "").trim().split(/\s+/)[0];
  return n || "there";
}

function companionText(e: Extract<PocketsEvent, { name: "PaymentSplit" }>, t: Transaction, own: boolean): string {
  const from = t.invoiceId ? ` from ${t.counterparty}` : "";
  const head = own && !e.invoice ? `${money(usdc(e.amount))} USDC moved in from your own wallet.` : `You received ${money(usdc(e.amount))} USDC${from}.`;
  const parts: string[] = [];
  for (const [name, v] of [["Bills", e.bills], ["tax", e.tax], ["Goals", e.goals], ["Buffer", e.buffer]] as const) if (v > 0n) parts.push(`${parts.length ? name.toLowerCase() : `${name} took`} ${money(usdc(v))}`);
  if (parts.length === 0) return `${head} All of it went to Spend.`;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return `${head} ${list}, so ${money(usdc(e.spend))} went to Spend.`;
}

/* ---------------------------------------------------------------------------- Split */

/** `goalsRoomUsdc`: what the goals can still take; the program sends the rest of the Goals share to Spend. */
export function buildSplit(c: Context, goalsRoomUsdc?: number): SplitPage {
  const latest = transactions(c).find((t) => t.direction === "in" && t.amountUsdc > 0);
  return {
    currency: currencyOf(c),
    rate: c.rate.usdcToLocal,
    shares: shares(c),
    order: fundingOrder(c),
    ...(goalsRoomUsdc === undefined ? {} : { goalsRoomUsdc }),
    // before any payment arrives there is nothing to show: 0 USDC and no name or date
    last: latest ? { usdc: latest.amountUsdc, from: latest.counterparty, at: latest.at.slice(0, 10) } : { usdc: 0, from: "", at: "" },
  };
}

/* -------------------------------------------------------------------------- Activity */

export function buildActivity(c: Context): ActivityPage {
  const items = transactions(c);
  const nowKey = monthKey(c.now);
  const of = (key: number, dir: "in" | "out") => items.filter((t) => t.direction === dir && !t.own && monthKey(new Date(t.at)) === key);
  const sum = (key: number, dir: "in" | "out") => of(key, dir).reduce((a, t) => a + t.amountUsdc, 0);
  // in the local currency, the sum of the rows below it, each at its own day's rate (as each row shows)
  const sumLocal = (dir: "in" | "out") => r2(of(nowKey, dir).reduce((a, t) => a + t.localAtTime, 0));
  const inU = r2(sum(nowKey, "in"));
  const outU = r2(sum(nowKey, "out"));
  const keptU = r2(inU - outU);
  const lastKept = sum(nowKey - 1, "in") - sum(nowKey - 1, "out");
  const last = new Date(Date.UTC(c.now.getUTCFullYear(), c.now.getUTCMonth() - 1, 1));
  return {
    currency: currencyOf(c),
    rate: c.rate,
    month: {
      label: monthName(c.now, "long"),
      inUsdc: inU,
      inLocal: sumLocal("in"),
      outUsdc: outU,
      outLocal: sumLocal("out"),
      keptUsdc: keptU,
      keptLocal: r2(sumLocal("in") - sumLocal("out")),
      keptChangePercent: lastKept > 0 ? Math.round(((keptU - lastKept) / lastKept) * 100) : null,
      lastMonthLabel: monthName(last, "long"),
    },
    items,
    next: c.historyNext ?? null,
  };
}

/** The next page of Activity's rows ("See more"), and where the page after it starts. */
export function buildMore(c: Context): { items: Transaction[]; next: string | null } {
  return { items: transactions(c), next: c.historyNext ?? null };
}

/* ------------------------------------------------------------------------------- Me */

export function buildMe(c: Context): MePage {
  return {
    user: { name: c.stored?.displayName ?? c.user.name ?? "", email: c.user.email },
    profile: profileOf(c),
    wallet: c.wallet ?? "",
    network: "devnet",
    // the account's creation date; empty when the auth service did not give one
    joined: c.user.createdAt ? c.user.createdAt.slice(0, 10) : "",
  };
}
