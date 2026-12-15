import type { CurrencyCode, HomeSummary } from "@/lib/mock";

// The arithmetic of "Can I afford this?": one question against the account's own numbers (services/read/afford.ts builds
// them). Pure, and it says so when there is not enough to answer from. Not financial advice.

export type Twin = {
  currency: CurrencyCode;
  rate: HomeSummary["rate"];
  today: string;
  /** what Spend holds, what can be lived on (Bills, Buffer and Spend) and what Goals holds outside locked vaults, in the account's currency */
  spendLocal: number;
  liveOnLocal: number;
  goalsLocal: number;
  /** no goal can take the Goals share now, so the program sends it to Spend */
  noGoalToFill?: true;
  /** what the goals can still take in all; past it their share goes to Spend too. Absent: no limit known */
  goalsRoomLocal?: number;
  /** what usually comes in a month, and what usually goes out of Spend and Buffer */
  incomeLocal: number;
  everydayLocal: number;
  /** the bills, a month (a yearly one is a twelfth) */
  billsMonthlyLocal: number;
  /** unpaid bills due in the next 30 days, and what the Bills pocket does not cover of them */
  billsDueLocal: number;
  billsShortLocal: number;
  billCount: number;
  /** each pocket's share of a payment, 0 to 1 */
  shares: { bills: number; tax: number; goals: number; spend: number };
  /** the months the averages are over, oldest first; `partial` when all there is is this month so far */
  months: { month: string; inLocal: number; outLocal: number }[];
  partial: boolean;
  categories: { name: string; monthlyLocal: number; kind: "bill" | "spend" }[];
};

export type WhatIf =
  | { kind: "buy"; amountLocal: number; months: number; label: string } // months 0 = now
  | { kind: "stop"; months: number; useGoals: boolean }
  | { kind: "cost"; monthlyLocal: number; label: string }
  | { kind: "save"; extra: number }
  | { kind: "cut"; category: string; lessLocal: number };

export type WhatIfResult = {
  /** unknown: nothing to work it out from yet, and the sentence says what is missing */
  verdict: "fine" | "tight" | "no" | "unknown";
  headline: string;
  /** one big number, when the answer has one (buying now: what's left, or what you're short) */
  figure?: { label: string; value: number };
  sentence: string;
  /** days the money would last with nothing coming in; null when nothing is known to go out */
  runwayDays: number | null;
  runwayBefore: number | null;
  months: { month: string; now: number; then: number }[];
  checks: { name: string; status: "covered" | "on-track" | "slips" | "short" | "none"; detail: string }[];
};

/** The longest runway shown: past it the figure says nothing more. */
export const RUNWAY_CAP = 3650;
const r2 = (n: number) => Math.round(n * 100) / 100;
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
const addMonths = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
};
const dayLabel = (iso: string, today: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC", ...(iso.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
const count = (n: number, what: string) => `${n.toLocaleString("en-US")} ${what}${n === 1 ? "" : "s"}`;
const lasts = (days: number) => (days >= RUNWAY_CAP ? "more than 10 years" : count(days, "day"));

/** `f` writes an amount (in the account's currency) the way the screen shows money. */
export function whatIf(s: WhatIf, t: Twin, f: (local: number) => string): WhatIfResult {
  const costs = t.billsMonthlyLocal + t.everydayLocal;
  const runway = (o: { hold?: number; extra?: number } = {}): number | null => {
    const out = costs + (o.extra ?? 0);
    return out > 0 ? Math.min(RUNWAY_CAP, Math.max(0, Math.floor(((o.hold ?? t.liveOnLocal) / out) * 30))) : null;
  };
  const before = runway();
  // tax is owed and Goals is put by, so neither share is money to live on
  const monthly = t.incomeLocal * (1 - t.shares.tax) - costs - goalsTake(t, 1);

  const months: WhatIfResult["months"] = [];
  let now = t.liveOnLocal;
  let then = t.liveOnLocal + (s.kind === "stop" && s.useGoals ? t.goalsLocal : 0);
  for (let m = 1; m <= 12; m++) {
    // a usual month before the Goals share, then what the goals still take of it that month
    const usual = t.incomeLocal * (1 - t.shares.tax) - costs;
    now += usual - (goalsTake(t, m) - goalsTake(t, m - 1));
    const paid = s.kind === "stop" ? Math.max(0, m - s.months) : m;
    const extra = s.kind === "save" ? s.extra : 0;
    then += paid > 0 ? usual - (goalsTake(t, paid, extra) - goalsTake(t, paid - 1, extra)) : -costs;
    if (s.kind === "cost") then -= s.monthlyLocal;
    if (s.kind === "cut") then += s.lessLocal;
    if (s.kind === "buy" && m === Math.max(1, s.months)) then -= s.amountLocal;
    months.push({ month: addMonths(`${t.today.slice(0, 7)}-01`, m).slice(0, 7), now: r2(now), then: r2(then) });
  }

  const tax = { name: "Tax", status: "covered" as const, detail: "Not touched: it’s kept apart" };
  const goals = { name: "Goals", status: "on-track" as const, detail: "Not touched" };
  const noBills = { name: "Bills", status: "none" as const, detail: "None added yet, so Pawket can’t check them" };
  const bills = (status: "covered" | "short", detail: string) => (t.billCount ? { name: "Bills", status, detail } : noBills);
  const done = (r: Omit<WhatIfResult, "months" | "runwayBefore">): WhatIfResult => ({ ...r, runwayBefore: before, months });
  const unknown = (headline: string, sentence: string) => done({ verdict: "unknown", headline, sentence, runwayDays: before, checks: [] });

  if (s.kind === "stop") {
    const days = runway({ hold: t.liveOnLocal + (s.useGoals ? t.goalsLocal : 0) });
    if (days === null) return unknown("Pawket can’t tell yet", "It needs to know what a month costs you. Add your bills, or send money from Spend, and this answers how long your money would last.");
    const need = s.months * 30;
    const verdict = days >= need * 1.25 ? "fine" : days >= need ? "tight" : "no";
    const out = dayLabel(addDays(t.today, days), t.today);
    const span = `With no income for ${count(s.months, "month")}, what you live on lasts ${lasts(days)}`;
    const more = runway({ hold: t.liveOnLocal + t.goalsLocal })! - days;
    return done({
      verdict,
      headline: verdict === "no" ? (days === 0 ? "There’s nothing to live on yet" : `Money runs out around ${out}`) : verdict === "tight" ? "You’d just get through it" : "You’d get through it",
      sentence: verdict === "no" ? `${span}.${s.useGoals ? " That already counts your Goals pocket." : more > 0 ? ` Counting your Goals pocket would add ${count(more, "day")}.` : ""}` : `${span}${days >= RUNWAY_CAP ? "" : `, ${count(days - need, "day")} more than you’d need`}.`,
      runwayDays: days,
      checks: [
        bills(days >= need ? "covered" : "short", days >= need ? "Paid all the way through" : `Covered until around ${out}`),
        tax,
        { name: "Goals", status: "slips", detail: s.useGoals ? "You’d spend what’s saved" : "Stops growing while nothing comes in" },
      ],
    });
  }

  if (s.kind === "cost") {
    const days = runway({ extra: s.monthlyLocal })!;
    const left = monthly - s.monthlyLocal;
    const what = s.label ? `The ${s.label}` : "It";
    const last = `If nothing more came in, your money would last ${lasts(days)}${before === null ? "" : ` instead of ${lasts(before)}`}.`;
    if (t.incomeLocal <= 0) {
      return done({
        verdict: days >= 90 ? "tight" : "no",
        headline: "Nothing is coming in yet",
        sentence: `${what} would take ${f(s.monthlyLocal)} a month from what you hold now. ${last}`,
        runwayDays: days,
        checks: [bills(t.billsShortLocal > 0 ? "short" : "covered", t.billsShortLocal > 0 ? `Already ${f(t.billsShortLocal)} short for the next 30 days` : "Covered for the next 30 days"), tax, goals],
      });
    }
    const verdict = left > costs * 0.25 ? "fine" : left >= 0 ? "tight" : "no";
    return done({
      verdict,
      headline: verdict === "no" ? "That’s more than a month leaves" : verdict === "tight" ? "You can carry it, just" : "You can carry it",
      sentence: `${what} takes ${f(s.monthlyLocal)} a month, and a usual month leaves you ${f(Math.max(0, r2(monthly)))}. ${last}`,
      runwayDays: days,
      checks: [bills(left >= 0 ? "covered" : "short", left >= 0 ? "Still covered by a usual month" : `A usual month would be ${f(r2(-left))} short`), tax, goals],
    });
  }

  if (s.kind === "save") {
    if (t.noGoalToFill) return unknown("There’s no goal to fill", "With no goal that still needs money, the Goals share goes to Spend, so a bigger one would add nothing. Add a goal first, and this shows what saving more would add up to.");
    if (t.incomeLocal <= 0) return unknown("Pawket can’t tell yet", "Goals fills from each payment you receive, and nothing has come in yet. Once it does, this shows what saving more would add up to.");
    const was = goalsTake(t, 1);
    const would = goalsTake(t, 1, s.extra);
    const more = r2(would - was);
    const pct = Math.round(s.extra * 100);
    if (s.extra > t.shares.spend + 1e-9) {
      return done({ verdict: "no", headline: "Spend doesn’t get that much", sentence: `${pct}% more for Goals would come out of Spend, which gets ${Math.round(t.shares.spend * 1000) / 10}% of each payment.`, runwayDays: before, checks: [] });
    }
    const left = t.goalsRoomLocal ?? Infinity;
    if (more <= 0) return unknown("Your goals are nearly full", `They need only ${f(r2(left))} more, and a usual month already brings that. A bigger share would add nothing, because what they can’t take goes to Spend.`);
    const fullIn = (extra: number) => Math.ceil(left / (t.incomeLocal * (t.shares.goals + extra)) - 1e-9);
    const soon = fullIn(s.extra);
    const later = t.shares.goals > 0 ? fullIn(0) : Infinity;
    // what Spend has over after everyday spending, and the bills its own pocket's share does not reach
    const room = roomOf(t) - more;
    return done({
      verdict: room >= 0 ? "fine" : "tight",
      headline: `${f(more)} more a month for Goals`,
      sentence: `Goals would get about ${f(r2(would))} a month instead of ${f(r2(was))}${soon <= 12 ? ", until your goals are full" : ""}. Spend gets about ${f(more)} less.`,
      runwayDays: before,
      checks: [
        bills(room >= 0 ? "covered" : "short", room >= 0 ? "Still covered by a usual month" : `Spend would be ${f(r2(-room))} a month short`),
        tax,
        { name: "Goals", status: "on-track", detail: soon <= 12 ? `Full in about ${count(soon, "month")}${later > soon && later <= 120 ? ` instead of ${later}` : ""}` : `About ${f(r2(goalsTake(t, 12, s.extra) - goalsTake(t, 12)))} more in a year` },
      ],
    });
  }

  if (s.kind === "cut") {
    const days = costs - s.lessLocal > 0 ? runway({ extra: -s.lessLocal }) : RUNWAY_CAP;
    return done({
      verdict: "fine",
      headline: `${f(r2(s.lessLocal * 12))} more in a year`,
      sentence: `Spending ${f(s.lessLocal)} less on ${s.category.toLowerCase()} a month leaves that much more in Spend${days !== null && before !== null && days !== before ? `, and your money would last ${lasts(days)} instead of ${lasts(before)} if your income stopped` : ""}.`,
      runwayDays: days,
      checks: [bills("covered", "Nothing changes for them"), tax, goals],
    });
  }

  const what = s.label ? `the ${s.label}` : "it";
  if (s.months === 0) {
    const exact = r2(t.spendLocal - s.amountLocal);
    // what is on screen is rounded to the cent, so typing it is never "more than Spend has"
    const left = exact < 0 && -exact <= 0.005 * t.rate.usdcToLocal + 0.005 ? 0 : exact;
    const short = t.billsShortLocal;
    const verdict = left < 0 ? "no" : left < short ? "tight" : "fine";
    return done({
      verdict,
      headline: verdict === "no" ? "Not right now" : verdict === "tight" ? "Yes, but your bills need it" : "Yes, you can",
      figure: verdict === "no" ? { label: "You’d be short by", value: -left } : { label: "Left to spend after", value: left },
      sentence:
        verdict === "no"
          ? `That’s ${f(-left)} more than Spend has. Bills, tax and goals are kept apart, so they stay safe.`
          : verdict === "tight"
            ? `Bills due in the next 30 days are still ${f(short)} short. Buy ${what} today and Spend has only ${f(left)} to help with that.`
            : `Buy ${what} today and ${left === 0 ? "it takes everything in Spend" : `you’ll have ${f(left)} left to spend`}.${t.billsDueLocal > 0 ? (short > 0 ? ` That’s enough for the ${f(short)} your next bills are short.` : " Your bills for the next 30 days stay covered.") : ""}`,
      runwayDays: verdict === "no" ? before : runway({ hold: t.liveOnLocal - s.amountLocal }),
      checks: [
        bills(short > 0 ? "short" : "covered", t.billsDueLocal <= 0 ? "None due in the next 30 days" : short > 0 ? `${f(short)} short for the next 30 days` : "Kept apart in Bills, so still covered"),
        tax,
        goals,
      ],
    });
  }

  // by a date: what Spend holds now, plus what a usual month leaves in it until then
  const by = dayLabel(addMonths(t.today, s.months), t.today);
  const room = roomOf(t);
  // once the goals are full, their share reaches Spend too
  const spill = (n: number) => t.incomeLocal * t.shares.goals * n - goalsTake(t, n);
  const held = (n: number) => r2(t.spendLocal + room * n + spill(n));
  const ready = held(s.months);
  const verdict = ready >= s.amountLocal * 1.25 ? "fine" : ready >= s.amountLocal ? "tight" : "no";
  const wait = Array.from({ length: 120 }, (_, i) => i + 1).find((n) => held(n) >= s.amountLocal);
  return done({
    verdict,
    headline: verdict === "no" ? `Not by ${by}` : verdict === "tight" ? `Yes, by ${by}, but it’s tight` : `Yes, by ${by}`,
    sentence:
      verdict === "no"
        ? `By then Spend would hold about ${f(Math.max(0, ready))}, so you’d be ${f(r2(s.amountLocal - Math.max(0, ready)))} short.${t.incomeLocal <= 0 ? " Nothing has come in yet to add to it." : wait !== undefined ? ` At this pace it takes about ${count(wait, "month")}.` : ""}`
        : `By then Spend would hold about ${f(ready)}, so you’d have ${f(r2(ready - s.amountLocal))} left after ${s.label ? `buying the ${s.label}` : "buying it"}.`,
    runwayDays: verdict === "no" ? before : runway({ hold: t.liveOnLocal + (t.incomeLocal * (1 - t.shares.tax) - costs) * s.months - goalsTake(t, s.months) - s.amountLocal }),
    checks: [bills(room >= 0 || t.incomeLocal <= 0 ? "covered" : "short", t.incomeLocal <= 0 ? "Kept apart in Bills" : room >= 0 ? "Still covered by a usual month" : `A usual month leaves Spend ${f(r2(-room))} short`), tax, goals],
  });
}

/** What a usual month leaves in Spend: its share, less everyday spending and the bills the Bills share does not reach. */
const roomOf = (t: Twin) => t.incomeLocal * t.shares.spend - t.everydayLocal - Math.max(0, t.billsMonthlyLocal - t.incomeLocal * t.shares.bills);

/** What the goals take of the first `n` usual months, with `extra` on top of their share: never more than they still need. */
const goalsTake = (t: Twin, n: number, extra = 0) => Math.min(t.incomeLocal * (t.shares.goals + extra) * n, t.goalsRoomLocal ?? Infinity);
