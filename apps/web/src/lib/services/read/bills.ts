import "server-only";
import type { StoredBill } from "@/lib/data/bills";
import type { Bill, BillsPage, CurrencyCode, HomeSummary } from "@/lib/mock";
import { currencyOf, usdc, type Context } from "./build";

// The Bills page from what the account saved and what its Bills pocket really holds: the pocket's money covers the bills
// in order (the ones to fill first, then the soonest due), and what it does not reach is short.

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const noon = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
/** Calendar months from one day to a later one, a started month counted whole. */
const monthsLeft = (from: string, to: string) => {
  const [y, m, d] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return (ty - y) * 12 + tm - m + (td > d ? 1 : 0);
};

/** USDC price in each currency the bills are in: the account's own, and any from before a change of country. */
export type RateOf = (c: CurrencyCode) => number;

export function buildBills(c: Context, stored: StoredBill[], rateOf: RateOf): BillsPage {
  const rate = c.rate.usdcToLocal;
  const today = c.now.toISOString().slice(0, 10);
  const held = c.pockets ? usdc(c.pockets.profile.balances[0]) : 0;
  // a dollar is a USDC here, as everywhere in the app
  const inUsdc = (b: StoredBill) => (b.currency === "USD" ? b.amount : b.amount / rateOf(b.currency));
  const inLocal = (b: StoredBill) => r2(b.currency === currencyOf(c) ? b.amount : inUsdc(b) * rate);

  let left = held;
  const bills = [...stored]
    .sort((a, b) => a.priority - b.priority || a.dueDate.localeCompare(b.dueDate))
    .map((b): Bill => {
      const days = Math.round((noon(b.dueDate) - noon(today)) / DAY);
      const local = inLocal(b);
      const base = { id: b.id, name: b.name, amount: b.amount, currency: b.currency, repeat: b.repeat, dueDate: b.dueDate, priority: b.priority, kind: b.kind, payWithCard: b.payWithCard, daysUntil: days, amountLocal: local };
      if (b.paidAt) return { ...base, reservedUsdc: 0, neededUsdc: 0, status: "paid" };
      // a yearly bill is set aside a month at a time: what it needs by now is the months gone by since the last one
      const part = b.repeat === "yearly" && days > 31 ? Math.max(0, 12 - monthsLeft(today, b.dueDate)) / 12 : 1;
      const needed = inUsdc(b) * part;
      const reserved = Math.min(left, needed);
      left -= reserved;
      // less than a cent short is not short
      const short = needed - reserved >= 0.005 ? r2((needed - reserved) * rate) : 0;
      return {
        ...base,
        reservedUsdc: r2(reserved),
        neededUsdc: r2(needed),
        status: short > 0 ? "short" : "covered",
        ...(short > 0 ? { shortByLocal: short } : {}),
        ...(b.repeat === "yearly" ? { monthlyShareLocal: r2(local / 12), savedLocal: r2(reserved * rate) } : {}),
      };
    });
  const month = today.slice(0, 7);
  return {
    currency: currencyOf(c),
    rate: c.rate,
    setAsideLocal: r2(held * rate),
    setAsideUsdc: held,
    sharePercent: c.pockets ? r2(c.pockets.profile.sharesBps[0] / 100) : 0,
    // due by the end of this month and not paid, the late ones too
    dueThisMonthLocal: r2(stored.filter((b) => !b.paidAt && b.dueDate.slice(0, 7) <= month).reduce((a, b) => a + inLocal(b), 0)),
    shortLocal: r2(bills.reduce((a, b) => a + (b.shortByLocal ?? 0), 0)),
    bills,
  };
}

/** Home's next bill: the soonest not paid, and how many are still due by the end of this month. */
export function nextBillOf(p: BillsPage, now: Date): Pick<HomeSummary, "nextBill" | "billsLeftThisMonth"> {
  const open = p.bills.filter((b) => b.status !== "paid").sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const month = now.toISOString().slice(0, 7);
  const b = open[0];
  return {
    nextBill: b ? { id: b.id, name: b.name, amount: b.amount, currency: b.currency, dueDate: b.dueDate, status: b.status, daysUntil: b.daysUntil ?? 0 } : null,
    billsLeftThisMonth: open.filter((x) => x.dueDate.slice(0, 7) <= month).length,
  };
}

