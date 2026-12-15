import "server-only";
import type { Twin } from "@/lib/afford/what-if";
import { ARRIVAL_INFO, BOOK_GROUPS, type BillsPage } from "@/lib/mock";
import { currencyOf, transactions, usdc, type Context } from "./build";

// What "Can I afford this?" answers from: the pockets' real balances, the saved bills, and the last three whole months of
// payments (this month so far, for an account with none before it).

const r2 = (n: number) => Math.round(n * 100) / 100;

/** `goalsFill`: some goal can still take the Goals share. With none, the program sends that share to Spend.
 *  `lockedUsdc`: what locked vaults hold, which nobody can live on.
 *  `goalsRoomUsdc`: what the goals can still take in all; the rest of their share goes to Spend. */
export function buildTwin(c: Context, b: BillsPage, goalsFill: boolean, lockedUsdc = 0, goalsRoomUsdc?: number): Twin {
  const rate = c.rate.usdcToLocal;
  const p = c.pockets?.profile;
  const held = (i: number) => (p ? usdc(p.balances[i]) * rate : 0);
  const share = (i: number) => (p && (i !== 2 || goalsFill) ? p.sharesBps[i] / 10_000 : 0);
  const key = (back: number) => new Date(Date.UTC(c.now.getUTCFullYear(), c.now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);

  const tags = new Map(c.tags.map((t) => [t.signature, t]));
  // pay, not the person's own money, refunds or gifts; and what left Spend and Buffer (bills are counted from the list)
  const all = transactions(c);
  const ins = all.filter((t) => t.direction === "in" && !t.own && (!t.sortedAs || ARRIVAL_INFO[t.sortedAs].income));
  const outs = all.filter((t) => t.direction === "out" && (t.pocket === "spend" || t.pocket === "buffer"));
  const inMonth = (list: typeof all, m: string) => list.filter((t) => t.at.slice(0, 7) === m);
  const sum = (list: typeof all) => list.reduce((a, t) => a + t.localAtTime, 0);

  const of = (m: string) => ({ month: m, inLocal: r2(sum(inMonth(ins, m))), outLocal: r2(sum(inMonth(outs, m))) });
  const whole = [3, 2, 1].map((back) => of(key(back)));
  const first = whole.findIndex((m) => m.inLocal > 0 || m.outLocal > 0);
  const partial = first < 0;
  const now = of(key(0));
  const months = partial ? (now.inLocal > 0 || now.outLocal > 0 ? [now] : []) : whole.slice(first);
  const average = (pick: (m: (typeof months)[number]) => number) => (months.length ? r2(months.reduce((a, m) => a + pick(m), 0) / months.length) : 0);

  const local = (x: BillsPage["bills"][number]) => x.amountLocal ?? 0;
  const open = b.bills.filter((x) => x.status !== "paid");
  const monthlyBill = (x: (typeof open)[number]) => (x.repeat === "monthly" ? local(x) : x.repeat === "yearly" ? local(x) / 12 : 0);
  const soon = open.filter((x) => (x.daysUntil ?? 0) <= 30);

  const spent = new Map<string, number>();
  for (const t of outs.filter((t) => months.some((m) => m.month === t.at.slice(0, 7)))) {
    const g = tags.get(t.id.split(":")[0])?.group;
    const name = g ? BOOK_GROUPS[g].name : "Not sorted";
    spent.set(name, (spent.get(name) ?? 0) + t.localAtTime);
  }
  return {
    currency: currencyOf(c),
    rate: c.rate,
    today: c.now.toISOString().slice(0, 10),
    spendLocal: r2(held(4)),
    liveOnLocal: r2(held(0) + held(3) + held(4)),
    goalsLocal: r2(Math.max(0, held(2) - lockedUsdc * rate)),
    ...(goalsFill ? {} : { noGoalToFill: true as const }),
    ...(goalsRoomUsdc === undefined ? {} : { goalsRoomLocal: r2(goalsRoomUsdc * rate) }),
    incomeLocal: average((m) => m.inLocal),
    everydayLocal: average((m) => m.outLocal),
    billsMonthlyLocal: r2(open.reduce((a, x) => a + monthlyBill(x), 0)),
    billsDueLocal: r2(soon.reduce((a, x) => a + local(x), 0)),
    billsShortLocal: r2(soon.reduce((a, x) => a + (x.shortByLocal ?? 0), 0)),
    billCount: open.length,
    shares: { bills: share(0), tax: share(1), goals: share(2), spend: p ? Math.max(0, 1 - share(0) - share(1) - share(2) - share(3)) : 1 },
    months,
    partial,
    categories: [
      ...open.filter((x) => monthlyBill(x) > 0).map((x) => ({ name: x.name, monthlyLocal: r2(monthlyBill(x)), kind: "bill" as const })),
      ...[...spent].map(([name, v]) => ({ name, monthlyLocal: r2(v / months.length), kind: "spend" as const })).sort((x, y) => y.monthlyLocal - x.monthlyLocal),
    ],
  };
}
