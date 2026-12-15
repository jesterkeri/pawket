"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { LOOK } from "@/components/pockets/look";
import { Button } from "@/components/ui/Button";
import { CardStack, type StackItem } from "@/components/ui/CardStack";
import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { Alert, Calendar, Check, Flag, Gift, Piggy, Pockets, Tax, TrendUp, Wallet } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { RUNWAY_CAP, whatIf, type Twin, type WhatIf, type WhatIfResult } from "@/lib/afford/what-if";
import { getTwin } from "@/lib/services/read";

/* Can I afford this? (Joshua, 7 Dec: "look at the ux flow tho, is it direct?" then "Yes, rework it").
   One question, one answer. The question card (with Pawket) holds what you're checking: buying
   something (now, the old purchase check, or by a date), income stopping, a new monthly cost,
   spending less, saving more. The answer sits right next to it: a verdict, one sentence, the runway
   before and after, then one stack: a year ahead, what it means, and the numbers it's all based on.
   The account's own numbers come from services/read/afford.ts and the answer from lib/afford/what-if.ts. Not financial advice.
   Looking back (bookkeeping) lives under Money; this page only looks ahead. */

type Kind = WhatIf["kind"];
const KINDS: { kind: Kind; label: string; Icon: (p: { size?: number }) => React.ReactNode }[] = [
  { kind: "buy", label: "Buy something", Icon: Gift },
  { kind: "stop", label: "Income stops", Icon: Wallet },
  { kind: "cost", label: "A new monthly cost", Icon: Calendar },
  { kind: "cut", label: "Spend less", Icon: Scissors },
  { kind: "save", label: "Save more", Icon: Piggy },
];
const VERDICT: Record<WhatIfResult["verdict"], { chip: string; tone: string }> = {
  fine: { chip: "Looks fine", tone: "bg-[color-mix(in_srgb,var(--good)_26%,transparent)] text-white" },
  tight: { chip: "Tight", tone: "bg-amber text-on-amber" },
  unknown: { chip: "Not enough to go on", tone: "bg-white/14 text-white/85" },
  no: { chip: "Not as it stands", tone: "bg-[color-mix(in_srgb,var(--error)_34%,transparent)] text-white" },
};
/** Amounts to tap, sized to what the account holds: 47 gives 5, 9, 20 and 70. */
const quick = (base: number, parts: number[]) =>
  [...new Set(parts.map((x) => base * x).filter((n) => n >= 1).map((n) => Math.round(n / 10 ** Math.floor(Math.log10(n))) * 10 ** Math.floor(Math.log10(n))))];
/** What was typed, grouped, with up to two decimals: "1250.5" shows as "1,250.5". */
const group = (raw: string) => {
  const [w, ...rest] = raw.replace(/[^\d.]/g, "").split(".");
  const whole = w.slice(0, 12);
  return (whole ? Number(whole).toLocaleString("en-US") : rest.length ? "0" : "") + (rest.length ? `.${rest.join("").slice(0, 2)}` : "");
};
const num = (s: string) => Number(s.replace(/,/g, "")) || 0;

/* scissors for "Spend less" (not in the shared icon set) */
function Scissors({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="6" cy="6" r="2.6" />
      <circle cx="6" cy="18" r="2.6" />
      <path d="M8.2 7.4 20 17M8.2 16.6 20 7" />
    </svg>
  );
}

/* ---------------------------------------------------------------- the answer */

function Answer({ r }: { r: WhatIfResult }) {
  const fmt = useMoney();
  const v = VERDICT[r.verdict];
  const changed = r.runwayDays !== r.runwayBefore;
  const worse = r.runwayDays !== null && (r.runwayBefore === null || r.runwayDays < r.runwayBefore);
  const days = (n: number) => (n >= RUNWAY_CAP ? "3,650+" : n.toLocaleString("en-US"));
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="The answer" aria-live="polite">
      <span className={`inline-flex h-7 items-center rounded-full px-3 text-[13px] font-semibold ${v.tone}`}>{v.chip}</span>
      <h2 className="mt-3 text-[26px] font-medium leading-tight tracking-[-0.02em]">{r.headline}</h2>
      {r.figure && (
        <div className="mt-3">
          <p className="text-[13px] text-on-tux-muted">{r.figure.label}</p>
          <p className="num mt-1 whitespace-nowrap text-[clamp(2rem,9vw,2.75rem)] font-light leading-none tracking-[-0.045em]">{fmt.short(r.figure.value)}</p>
        </div>
      )}
      <p className="mt-3 text-[14.5px] leading-relaxed text-white/85">{r.sentence}</p>
      {r.checks.some((c) => c.status === "none") && (
        <Link href="/bills?add=1" className="mt-2 inline-block text-[13.5px] font-medium text-white underline underline-offset-2">
          Add your bills for a fuller answer
        </Link>
      )}
      {/* the runway, before and after, in every answer */}
      <div className="frost mt-5 flex items-center justify-between gap-3 rounded-[18px] px-4 py-3">
        <span className="min-w-0">
          <span className="block text-[13px] font-medium">If your income stopped</span>
          <span className="block text-[12px] text-on-tux-muted">Days your money would last</span>
        </span>
        <span className="num shrink-0 text-right text-[17px] font-semibold">
          {r.runwayDays === null ? (
            <span className="text-[13px] font-medium text-on-tux-muted">No costs known yet</span>
          ) : (
            <>
              {changed && r.runwayBefore !== null && <span className="text-on-tux-muted line-through decoration-1">{days(r.runwayBefore)}</span>}{" "}
              <span className={changed && worse ? "text-amber" : ""}>{days(r.runwayDays)}</span> {r.runwayDays === 1 ? "day" : "days"}
            </>
          )}
        </span>
      </div>
    </section>
  );
}

/* a year ahead: as things are (dashed) vs with the change (solid); hover or drag for a month */
function Ahead({ r }: { r: WhatIfResult }) {
  const fmt = useMoney();
  const id = useId();
  const [at, setAt] = useState<number | null>(null);
  const pts = r.months;
  const W = 320;
  const H = 130;
  const pad = 8;
  const all = pts.flatMap((p) => [p.now, p.then]).concat(0);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const x = (i: number) => pad + (i / (pts.length - 1)) * (W - pad * 2);
  const y = (v: number) => pad + (1 - (v - lo) / (hi - lo || 1)) * (H - pad * 2);
  const line = (k: "now" | "then") => pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p[k]).toFixed(1)}`).join(" ");
  const cur = at ?? pts.length - 1;
  const month = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
  const out = pts.findIndex((p) => p.then < 0);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="opacity-70">{month(pts[cur].month)}</span>
        <span className="num text-right">
          <b className="font-semibold">{fmt.short(pts[cur].then)}</b> <span className="opacity-70">vs {fmt.short(pts[cur].now)}</span>
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-2 h-[130px] w-full touch-none overflow-visible"
        role="img"
        aria-labelledby={id}
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          setAt(Math.max(0, Math.min(pts.length - 1, Math.round(((e.clientX - b.left) / b.width) * (pts.length - 1)))));
        }}
        onPointerLeave={() => setAt(null)}
      >
        <title id={id}>{`What you have to live on over the next year: ${fmt.short(pts[pts.length - 1].then)} with this change, ${fmt.short(pts[pts.length - 1].now)} as things are.`}</title>
        {lo < 0 && <rect x={pad} y={y(0)} width={W - pad * 2} height={H - pad - y(0)} fill="var(--error)" opacity={0.18} />}
        <path d={`M${pad} ${y(0)} H${W - pad}`} stroke="currentColor" strokeOpacity={0.25} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <path d={line("now")} fill="none" stroke="currentColor" strokeOpacity={0.5} strokeWidth={2} strokeDasharray="4 4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <path d={line("then")} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <line x1={x(cur)} x2={x(cur)} y1={pad} y2={H - pad} stroke="currentColor" strokeOpacity={0.3} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <circle cx={x(cur)} cy={y(pts[cur].then)} r={4.5} fill="var(--amber)" stroke="currentColor" strokeWidth={1.5} />
        {out >= 0 && <circle cx={x(out)} cy={y(pts[out].then)} r={4} fill="var(--error)" stroke="currentColor" strokeWidth={1.5} />}
      </svg>
      <div className="mt-1 flex justify-between text-[12px] opacity-70">
        <span>{month(pts[0].month)}</span>
        <span>{month(pts[pts.length - 1].month)}</span>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px]" aria-hidden>
        <li className="flex items-center gap-2">
          <span className="h-0.5 w-5 rounded-full bg-current" /> With this change
        </li>
        <li className="flex items-center gap-2 opacity-70">
          <span className="w-5 border-t-2 border-dashed border-current" /> As things are
        </li>
      </ul>
    </div>
  );
}

const CHECK: Record<WhatIfResult["checks"][number]["status"], { tint: string; Icon: typeof Check }> = {
  covered: { tint: "bg-good text-white", Icon: Check },
  "on-track": { tint: "bg-good text-white", Icon: Check },
  slips: { tint: "bg-amber text-on-amber", Icon: Flag },
  short: { tint: "bg-error text-white", Icon: Alert },
  none: { tint: "bg-sunken text-muted", Icon: Calendar },
};

/* one stack under the answer: the answer's detail first, then the numbers it's based on */
function More({ r, t }: { r: WhatIfResult; t: Twin }) {
  const fmt = useMoney();
  const max = Math.max(0, ...t.categories.map((c) => c.monthlyLocal));
  const costs = t.billsMonthlyLocal + t.everydayLocal;
  const monthName = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  const watch = r.checks.filter((c) => c.status === "slips" || c.status === "short").length;
  const tile = "rounded-[18px] bg-[color-mix(in_srgb,currentColor_9%,transparent)] px-4 py-3";
  const basis = t.months.length === 0 ? "Nothing has come in or gone out yet" : t.partial ? "Based on this month so far" : t.months.length === 1 ? `Based on ${monthName(t.months[0].month)}` : `Based on ${monthName(t.months[0].month)} to ${monthName(t.months[t.months.length - 1].month)}`;
  const items: StackItem[] = [
    { key: "ahead", look: { ...LOOK.bills, Icon: TrendUp }, title: "A year ahead", line: "With this change vs as things are", aside: fmt.short(r.months[r.months.length - 1].then), children: <Ahead r={r} /> },
    ...(r.checks.length ? [{
      key: "means",
      look: { ...LOOK.tax, Icon: Flag },
      title: "What it means",
      line: "For your bills, tax and goals",
      aside: watch ? `${watch} to watch` : "All fine",
      children: (
        <ul className="grid gap-[3px]">
          {r.checks.map((c) => {
            const L = CHECK[c.status];
            const Icon = c.name === "Tax" ? Tax : L.Icon;
            return (
              <li key={c.name} className="flex items-center gap-3 rounded-[14px] bg-[color-mix(in_srgb,currentColor_8%,transparent)] px-3 py-2.5">
                <span className={`grid size-8 shrink-0 place-items-center rounded-full ${L.tint}`}>
                  <Icon size={15} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[14.5px] font-medium">{c.name}</span>
                  <span className="block text-[12.5px] opacity-75">{c.detail}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ),
    }] : []),
    {
      key: "month",
      look: { ...LOOK.goals, Icon: Calendar },
      title: "Your usual month",
      line: basis,
      aside: `${fmt.short(costs)} out`,
      children: (
        <div>
          <div className="grid grid-cols-2 gap-2">
            <div className={tile}>
              <p className="text-[12px] opacity-70">Usually comes in</p>
              <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(t.incomeLocal)}</p>
            </div>
            <div className={tile}>
              <p className="text-[12px] opacity-70">Usually goes out, bills included</p>
              <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(costs)}</p>
            </div>
          </div>
          <ul className="mt-3 grid gap-1 text-[13px]">
            {t.months.map((m) => (
              <li key={m.month} className="flex justify-between gap-3">
                <span className="opacity-70">{monthName(m.month)}</span>
                <span className="num">
                  {fmt.short(m.inLocal)} in, {fmt.short(m.outLocal)} spent
                </span>
              </li>
            ))}
          </ul>
        </div>
      ),
    },
    ...(t.categories.length ? [{
      key: "where",
      look: { ...LOOK.spend, Icon: Pockets },
      title: "Where a month goes",
      line: "Bills first, then everyday spending",
      children: (
        <div>
          <ul className="grid gap-2">
            {t.categories.map((c) => (
              <li key={c.name} className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_76px] items-center gap-3 text-[13.5px]">
                <span className="truncate">{c.name}</span>
                <span className="h-2 rounded-full bg-[color-mix(in_srgb,currentColor_12%,transparent)]">
                  <span className={`block h-full rounded-full bg-current ${c.kind === "bill" ? "opacity-40" : "opacity-90"}`} style={{ width: `${Math.max(4, (c.monthlyLocal / max) * 100)}%` }} />
                </span>
                <span className="num text-right font-medium">{fmt.short(c.monthlyLocal)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[12.5px] leading-snug opacity-75">
            Faint bars are bills, solid bars everyday spending. Bills come from your list. Spending is what left Spend and Buffer.
          </p>
        </div>
      ),
    }] : []),
  ];
  return <CardStack label="More about this answer" items={items} />;
}

/* ---------------------------------------------------------------- the question */

export function AffordView() {
  const params = useSearchParams();
  const [t, setT] = useState<Twin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    getTwin()
      .then((d) => live && setT(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [attempt]);

  if (error)
    return (
      <div className="card mx-auto mt-8 max-w-[480px] p-6">
        <ErrorNote>{error} Your money is safe: this only affects what you see.</ErrorNote>
        <Button
          className="mt-4"
          onClick={() => {
            setError(null);
            setAttempt((a) => a + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  if (!t)
    return (
      <div className="mt-8 grid gap-5 lg:grid-cols-2" aria-busy="true" aria-label="Loading your numbers">
        <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Reading your numbers</LoadingHero>
      </div>
    );
  return (
    <MoneyProvider currency={t.currency} rate={t.rate.usdcToLocal}>
      <Afford t={t} initialAmount={params.get("amount") ?? ""} initialKind={params.get("whatif") === "save-more" ? "save" : "buy"} />
    </MoneyProvider>
  );
}

function Afford({ t, initialAmount, initialKind }: { t: Twin; initialAmount: string; initialKind: Kind }) {
  const uid = useId();
  const fmt = useMoney();
  const [kind, setKind] = useState<Kind>(initialKind);
  const [buyAmt, setBuyAmt] = useState(() => group(initialAmount));
  const [buyLabel, setBuyLabel] = useState("");
  const [buyWhen, setBuyWhen] = useState<"0" | "3" | "6" | "12">("0");
  const [stopMonths, setStopMonths] = useState<"1" | "2" | "3" | "6">("3");
  const [useGoals, setUseGoals] = useState(false);
  const [costAmt, setCostAmt] = useState("");
  const [costLabel, setCostLabel] = useState("");
  const cuttable = t.categories.filter((c) => c.kind === "spend");
  const [cutCat, setCutCat] = useState(cuttable[0]?.name ?? "");
  const [cutAmt, setCutAmt] = useState("");
  const cutMax = cuttable.find((c) => c.name === cutCat)?.monthlyLocal ?? 0;
  // amounts are typed in the currency on screen, and worked out in the account's own
  const typed = (v: string) => (fmt.usd ? num(v) * t.rate.usdcToLocal : num(v));
  const [extra, setExtra] = useState<"5" | "10" | "15">("5");

  const s: WhatIf =
    kind === "buy"
      ? { kind, amountLocal: typed(buyAmt), months: Number(buyWhen), label: buyLabel.trim() }
      : kind === "stop"
        ? { kind, months: Number(stopMonths), useGoals }
        : kind === "cost"
          ? { kind, monthlyLocal: typed(costAmt), label: costLabel.trim() }
          : kind === "save"
            ? { kind, extra: Number(extra) / 100 }
            : { kind, category: cutCat, lessLocal: Math.min(typed(cutAmt), cutMax) };
  const ready = (kind !== "buy" || num(buyAmt) > 0) && (kind !== "cost" || num(costAmt) > 0) && (kind !== "cut" || (cutMax > 0 && num(cutAmt) > 0));
  const r = ready ? whatIf(s, t, (n) => fmt.short(n)) : null;

  const field = "mt-2 h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink";
  const label = "block text-[13px] font-medium text-muted";
  const money = (id: string, value: string, set: (v: string) => void) => (
    <div className="mt-2 flex h-[72px] items-center gap-1.5 rounded-[22px] bg-sunken px-5 focus-within:ring-2 focus-within:ring-ink">
      <span className="text-[28px] font-light text-muted">{fmt.sym}</span>
      <input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(e) => set(group(e.target.value))}
        placeholder="0"
        className="num min-w-0 flex-1 bg-transparent text-[32px] font-light tracking-[-0.03em] outline-none placeholder:text-faint"
      />
    </div>
  );
  const chips = (values: number[], set: (v: string) => void) => (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {values.map((q) => (
        <button key={q} type="button" onClick={() => set(q.toLocaleString("en-US"))} className="state num h-9 rounded-full bg-sunken px-3.5 text-[13px] font-medium">
          {fmt.sym}
          {q.toLocaleString("en-US")}
        </button>
      ))}
    </div>
  );

  // the page draws the title (afford/page.tsx), so it is there before this part loads
  return (
      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-start lg:gap-6">
        {/* the question */}
        <StickyColumn className="mt-14">
          <Peek mood="forecasting" i={1}>
            <section className="card p-5 lg:p-6" aria-label="What you’re checking">
              <p className={label}>What are you checking?</p>
              <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="What are you checking?">
                {KINDS.map((k) => (
                  <button
                    key={k.kind}
                    type="button"
                    role="radio"
                    aria-checked={kind === k.kind}
                    onClick={() => setKind(k.kind)}
                    className={`state inline-flex h-10 items-center gap-1.5 rounded-full pl-3 pr-3.5 text-[13.5px] font-medium ${kind === k.kind ? "fill-lavender" : "bg-sunken text-muted"}`}
                  >
                    <k.Icon size={16} /> {k.label}
                  </button>
                ))}
              </div>

              <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-text/10 pt-5">
                {kind === "buy" && (
                  <>
                    <div>
                      <label htmlFor={`${uid}-buy`} className={label}>
                        How much is it?
                      </label>
                      {money(`${uid}-buy`, buyAmt, setBuyAmt)}
                      {chips(quick(fmt.value(t.spendLocal, t.spendLocal / t.rate.usdcToLocal), [0.1, 0.2, 0.5, 1.5]), setBuyAmt)}
                    </div>
                    <div>
                      <label htmlFor={`${uid}-buyl`} className={label}>
                        What is it? <span className="font-normal">(optional)</span>
                      </label>
                      <input id={`${uid}-buyl`} value={buyLabel} onChange={(e) => setBuyLabel(e.target.value)} maxLength={40} placeholder="A phone, a course, a trip" className={field} />
                    </div>
                    <div>
                      <span className={label}>When?</span>
                      <Segmented
                        className="mt-2"
                        label="When"
                        value={buyWhen}
                        onChange={setBuyWhen}
                        options={[
                          { value: "0", label: "Now" },
                          { value: "3", label: "3 months" },
                          { value: "6", label: "6 months" },
                          { value: "12", label: "1 year" },
                        ]}
                      />
                    </div>
                    <p className="flex items-start gap-2 text-[13px] text-muted">
                      <Wallet size={16} className="mt-px shrink-0" />
                      <span>
                        You have <b className="num font-semibold text-text">{fmt.short(t.spendLocal)}</b> to spend right now.
                      </span>
                    </p>
                  </>
                )}
                {kind === "stop" && (
                  <>
                    <div>
                      <span className={label}>For how long?</span>
                      <Segmented
                        className="mt-2"
                        label="For how long"
                        value={stopMonths}
                        onChange={setStopMonths}
                        options={[
                          { value: "1", label: "1 month" },
                          { value: "2", label: "2 months" },
                          { value: "3", label: "3 months" },
                          { value: "6", label: "6 months" },
                        ]}
                      />
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[14.5px] font-medium">Count my Goals pocket</span>
                        <span className="block text-[12.5px] text-muted">Use what you’ve saved if you had to. Locked vaults stay locked.</span>
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={useGoals}
                        aria-label="Count my Goals pocket"
                        onClick={() => setUseGoals(!useGoals)}
                        className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200 ${useGoals ? "bg-ink" : "bg-border-strong"}`}
                      >
                        <span className={`absolute left-0 top-1 size-6 rounded-full bg-card transition-[translate] duration-300 ease-[var(--spring-fast)] ${useGoals ? "translate-x-[24px]" : "translate-x-1"}`} />
                      </button>
                    </div>
                  </>
                )}
                {kind === "cost" && (
                  <>
                    <div>
                      <label htmlFor={`${uid}-cost`} className={label}>
                        How much a month?
                      </label>
                      {money(`${uid}-cost`, costAmt, setCostAmt)}
                      {chips(quick(fmt.value(t.liveOnLocal, t.liveOnLocal / t.rate.usdcToLocal), [0.02, 0.05, 0.1, 0.3]), setCostAmt)}
                    </div>
                    <div>
                      <label htmlFor={`${uid}-costl`} className={label}>
                        What is it? <span className="font-normal">(optional)</span>
                      </label>
                      <input id={`${uid}-costl`} value={costLabel} onChange={(e) => setCostLabel(e.target.value)} maxLength={40} placeholder="A gym, a bigger flat, a course" className={field} />
                    </div>
                  </>
                )}
                {kind === "cut" && cuttable.length === 0 && (
                  <p className="text-[14px] text-muted">Nothing has gone out of Spend yet, so there’s nothing to spend less on.</p>
                )}
                {kind === "cut" && cuttable.length > 0 && (
                  <>
                    <div>
                      <span className={label}>On what?</span>
                      <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="On what">
                        {cuttable.map((c) => (
                          <button
                            key={c.name}
                            type="button"
                            role="radio"
                            aria-checked={cutCat === c.name}
                            onClick={() => setCutCat(c.name)}
                            className={`state h-9 rounded-full px-3.5 text-[13px] font-medium ${cutCat === c.name ? "bg-ink text-on-ink" : "bg-sunken text-muted"}`}
                          >
                            {c.name}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label htmlFor={`${uid}-cut`} className={label}>
                        How much less a month?
                      </label>
                      {money(`${uid}-cut`, cutAmt, setCutAmt)}
                      <p className={`mt-2 px-1 text-[12.5px] ${typed(cutAmt) > cutMax ? "text-error" : "text-muted"}`}>
                        {typed(cutAmt) > cutMax
                          ? `You only spend about ${fmt.short(cutMax)} a month on ${cutCat.toLowerCase()}, so Pawket uses that.`
                          : `You spend about ${fmt.short(cutMax)} a month on ${cutCat.toLowerCase()}.`}
                      </p>
                    </div>
                  </>
                )}
                {kind === "save" && (
                  <div>
                    <span className={label}>How much more of each payment into Goals?</span>
                    <Segmented
                      className="mt-2"
                      label="How much more"
                      value={extra}
                      onChange={setExtra}
                      options={[
                        { value: "5", label: "+5%" },
                        { value: "10", label: "+10%" },
                        { value: "15", label: "+15%" },
                      ]}
                    />
                    <p className="mt-2 px-1 text-[12.5px] text-muted">It comes out of Spend. Today {Math.round(t.shares.goals * 1000) / 10}% of each payment goes to Goals.</p>
                  </div>
                )}
              </div>
            </section>
          </Peek>
        </StickyColumn>

        {/* the answer, right next to it */}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 lg:mt-14">
          {r ? (
            <>
              <Answer r={r} />
              <More r={r} t={t} />
              {t.currency !== "USD" && <CoinGeckoCredit label="Today’s rate from" className="px-1" />}
              <p className="px-1 text-[12.5px] text-muted">Not financial advice: a check against your own numbers.</p>
            </>
          ) : (
            <p className="card p-5 text-[14px] text-muted lg:flex lg:min-h-[208px] lg:items-center lg:justify-center lg:text-center">
              Type an amount and the answer shows here: what’s left, how long your money would last, and your year ahead.
            </p>
          )}
          <InfoNote label="How this is worked out">
            <span className="grid gap-2">
              <span className="block">Pawket uses your last three whole months (or this month so far, if you’re new): what came in, what left Spend and Buffer, plus your bills and your split. Your own money, refunds and gifts don’t count as coming in.</span>
              <span className="block">What you live on is Bills, Buffer and Spend. Tax is owed, so it never counts. Goals only count if you say so.</span>
              <span className="block">Amounts are at today’s rate. It’s a projection from your own numbers, not a promise, and not financial advice.</span>
            </span>
          </InfoNote>
        </div>
      </div>
  );
}
