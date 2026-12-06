"use client";

import { useId, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { InfoNote } from "@/components/ui/InfoNote";
import { Segmented } from "@/components/ui/Segmented";
import { Shape, type ShapeName } from "@/components/ui/Shape";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { Alert, Calendar, Check, Flag, Gift, Piggy, Tax, Wallet } from "@/components/ui/icons";

/* scissors for "Spend less" (not in the shared icon set) */
const Scissors = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="6" cy="6" r="2.6" />
    <circle cx="6" cy="18" r="2.6" />
    <path d="M8.2 7.4 20 17M8.2 16.6 20 7" />
  </svg>
);
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { billDate } from "@/lib/format";
import { TWIN, runwayDays, whatIf, type WhatIf, type WhatIfResult } from "@/lib/mock";

/* What if (FRONTEND_SCOPE: the what-if simulator, a financial digital twin, and the runway). Pick a
   change, adjust it, and the answer updates as you go: a verdict, one sentence, a year ahead as things
   are vs with the change, and what it means for bills, tax and goals. The runway (days your money
   lasts if income stopped today) is the main card. Every figure comes from `whatIf()` in lib/mock. */

type Kind = WhatIf["kind"];
const KINDS: { kind: Kind; title: string; line: string; shape: ShapeName; Icon: typeof Gift }[] = [
  { kind: "buy", title: "Buy something", line: "By a date", shape: "cookie", Icon: Gift },
  { kind: "stop", title: "Income stops", line: "For a few months", shape: "clover", Icon: Wallet },
  { kind: "cost", title: "A new monthly cost", line: "Rent, a plan, a habit", shape: "flower", Icon: Calendar },
  { kind: "save", title: "Save more", line: "A bigger Goals share", shape: "sunny", Icon: Piggy },
  { kind: "cut", title: "Spend less", line: "On one thing, every month", shape: "burst", Icon: Scissors },
];
const VERDICT: Record<WhatIfResult["verdict"], { chip: string; tone: string }> = {
  fine: { chip: "Looks fine", tone: "bg-[color-mix(in_srgb,var(--good)_18%,transparent)] text-good-text" },
  tight: { chip: "Tight", tone: "bg-amber-soft text-on-amber-soft" },
  no: { chip: "Not as it stands", tone: "bg-error-soft text-error" },
};
const group = (raw: string) => {
  const w = raw.replace(/[^\d]/g, "");
  return w ? Number(w).toLocaleString("en-US") : "";
};
const num = (s: string) => Number(s.replace(/[^\d]/g, "")) || 0;
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

function Runway({ r }: { r: WhatIfResult }) {
  const fmt = useMoney();
  const changed = r.runwayDays !== r.runwayBefore;
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Your runway" aria-live="polite">
      <p className="text-[15px] font-medium text-on-tux-muted">If your income stopped today</p>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {r.runwayBefore}
        <span className="ml-2 text-[0.42em] text-on-tux-muted">days</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        Bills, Buffer and Spend ({fmt.short(TWIN.liveOnLocal)}) at about {fmt.short(TWIN.monthlyCostsLocal)} a month. That lasts until {billDate(addDays(TWIN.today, r.runwayBefore))}.
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">With this change</p>
          <p className={`num mt-0.5 text-[17px] font-semibold ${changed && r.runwayDays < r.runwayBefore ? "text-amber" : ""}`}>{r.runwayDays} days</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Counting Goals too</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{runwayDays(TWIN, 0, true)} days</p>
        </div>
      </div>
    </section>
  );
}

/* what the averages come from (Joshua 7 Dec: "Yes, show it"): the last three months and spending by
   category, from Bills and the "What was it for?" tags */
function Basis() {
  const fmt = useMoney();
  const b = TWIN.basis;
  const max = Math.max(...b.categories.map((c) => c.monthlyLocal));
  const monthName = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  return (
    <section className="card p-5 lg:p-6" aria-label="Based on your last 3 months">
      <h2 className="text-[17px] font-semibold">Based on your last 3 months</h2>
      <p className="mt-0.5 text-[13px] text-muted">
        {billDate(b.from)} to {billDate(b.to)}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-[18px] bg-sunken px-4 py-3">
          <p className="text-[12px] text-muted">Usually comes in</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(TWIN.monthlyIncomeLocal)}</p>
          <p className="text-[11.5px] text-muted">a month</p>
        </div>
        <div className="rounded-[18px] bg-sunken px-4 py-3">
          <p className="text-[12px] text-muted">Usually goes out</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(TWIN.monthlyCostsLocal)}</p>
          <p className="text-[11.5px] text-muted">a month</p>
        </div>
      </div>
      <p className="mt-3 text-[12.5px] text-muted">
        {b.months.map((m) => `${monthName(m.month)}: ${fmt.short(m.inLocal)} in, ${fmt.short(m.outLocal)} out`).join(". ")}.
      </p>
      <p className="mt-4 text-[13px] font-semibold">Where a month goes</p>
      <ul className="mt-2 grid gap-2">
        {b.categories.map((c) => (
          <li key={c.name} className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_76px] items-center gap-3 text-[13.5px]">
            <span className="truncate">{c.name}</span>
            <span className="h-2 rounded-full bg-sunken">
              <span className={`block h-full rounded-full ${c.kind === "bill" ? "bg-text/35" : "bg-[color-mix(in_srgb,var(--lavender)_85%,var(--text))]"}`} style={{ width: `${Math.max(4, (c.monthlyLocal / max) * 100)}%` }} />
            </span>
            <span className="num text-right font-medium">{fmt.short(c.monthlyLocal)}</span>
          </li>
        ))}
      </ul>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted" aria-hidden>
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-text/35" /> Bills
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[color-mix(in_srgb,var(--lavender)_85%,var(--text))]" /> Everyday spending
        </li>
      </ul>
      <p className="mt-3 text-[12.5px] leading-snug text-muted">Categories come from your bills and the “What was it for?” tags on what you send. Anything untagged is Other.</p>
    </section>
  );
}

/* a year ahead: as things are (quiet, dashed) vs with the change (solid); hover or drag for a month */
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
        <span className="text-muted">{month(pts[cur].month)}</span>
        <span className="num text-right">
          <b className="font-semibold">{fmt.short(pts[cur].then)}</b> <span className="text-muted">vs {fmt.short(pts[cur].now)}</span>
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-2 h-[140px] w-full touch-none overflow-visible"
        role="img"
        aria-labelledby={id}
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          setAt(Math.max(0, Math.min(pts.length - 1, Math.round(((e.clientX - b.left) / b.width) * (pts.length - 1)))));
        }}
        onPointerLeave={() => setAt(null)}
      >
        <title id={id}>{`What you have to live on over the next year: ${fmt.short(pts[pts.length - 1].then)} with this change, ${fmt.short(pts[pts.length - 1].now)} as things are.`}</title>
        {lo < 0 && <rect x={pad} y={y(0)} width={W - pad * 2} height={H - pad - y(0)} fill="var(--error)" opacity={0.08} />}
        <path d={`M${pad} ${y(0)} H${W - pad}`} stroke="var(--border-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <path d={line("now")} fill="none" stroke="var(--muted)" strokeWidth={2} strokeDasharray="4 4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <path d={line("then")} fill="none" stroke="var(--text)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <line x1={x(cur)} x2={x(cur)} y1={pad} y2={H - pad} stroke="var(--border-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <circle cx={x(cur)} cy={y(pts[cur].then)} r={4.5} fill="var(--amber)" stroke="var(--card)" strokeWidth={2} />
        {out >= 0 && <circle cx={x(out)} cy={y(pts[out].then)} r={4} fill="var(--error)" stroke="var(--card)" strokeWidth={2} />}
      </svg>
      <div className="mt-1 flex justify-between text-[12px] text-muted">
        <span>{month(pts[0].month)}</span>
        <span>{month(pts[pts.length - 1].month)}</span>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px]" aria-hidden>
        <li className="flex items-center gap-2">
          <span className="h-0.5 w-5 rounded-full bg-text" /> With this change
        </li>
        <li className="flex items-center gap-2 text-muted">
          <span className="w-5 border-t-2 border-dashed border-muted" /> As things are
        </li>
      </ul>
    </div>
  );
}

const CHECK: Record<WhatIfResult["checks"][number]["status"], { tint: string; Icon: typeof Check }> = {
  covered: { tint: "bg-[color-mix(in_srgb,var(--good)_16%,transparent)] text-good-text", Icon: Check },
  "on-track": { tint: "bg-[color-mix(in_srgb,var(--good)_16%,transparent)] text-good-text", Icon: Check },
  slips: { tint: "bg-amber-soft text-amber-text", Icon: Flag },
  short: { tint: "bg-error-soft text-error", Icon: Alert },
};

function Answer({ r }: { r: WhatIfResult }) {
  const v = VERDICT[r.verdict];
  return (
    <section className="card p-5 lg:p-6" aria-label="The answer" aria-live="polite">
      <span className={`inline-flex h-7 items-center rounded-full px-3 text-[13px] font-semibold ${v.tone}`}>{v.chip}</span>
      <h2 className="mt-3 text-[24px] font-medium leading-tight tracking-[-0.02em]">{r.headline}</h2>
      <p className="mt-2 text-[14.5px] leading-relaxed text-muted">{r.sentence}</p>
      <div className="mt-5">
        <Ahead r={r} />
      </div>
      <ul className="mt-5 grid gap-[3px]">
        {r.checks.map((c) => {
          const L = CHECK[c.status];
          const Icon = c.name === "Tax" ? Tax : L.Icon;
          return (
            <li key={c.name} className="flex items-center gap-3 rounded-[14px] bg-sunken/60 px-3 py-2.5">
              <span className={`grid size-8 shrink-0 place-items-center rounded-full ${L.tint}`}>
                <Icon size={15} />
              </span>
              <span className="min-w-0">
                <span className="block text-[14.5px] font-medium">{c.name}</span>
                <span className="block text-[12.5px] text-muted">{c.detail}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-[12.5px] text-muted">Not financial advice: a check against your own numbers.</p>
    </section>
  );
}

export function WhatIfMode() {
  return (
    <MoneyProvider currency={TWIN.currency} rate={TWIN.rate}>
      <WhatIfInner />
    </MoneyProvider>
  );
}

function WhatIfInner() {
  const uid = useId();
  const fmt = useMoney();
  const [kind, setKind] = useState<Kind>("stop");
  const [buyAmt, setBuyAmt] = useState("450,000");
  const [buyLabel, setBuyLabel] = useState("");
  const [buyMonths, setBuyMonths] = useState<"1" | "3" | "6" | "12">("3");
  const [stopMonths, setStopMonths] = useState<"1" | "2" | "3" | "6">("3");
  const [useGoals, setUseGoals] = useState(false);
  const [costAmt, setCostAmt] = useState("40,000");
  const [costLabel, setCostLabel] = useState("");
  const [extra, setExtra] = useState<"5" | "10" | "15">("5");
  const cuttable = TWIN.basis.categories.filter((c) => c.kind === "spend");
  const [cutCat, setCutCat] = useState(cuttable[0].name);
  const [cutAmt, setCutAmt] = useState("30,000");
  const cutMax = cuttable.find((c) => c.name === cutCat)?.monthlyLocal ?? 0;

  const s: WhatIf =
    kind === "buy"
      ? { kind, amountLocal: num(buyAmt), months: Number(buyMonths), label: buyLabel.trim() }
      : kind === "stop"
        ? { kind, months: Number(stopMonths), useGoals }
        : kind === "cost"
          ? { kind, monthlyLocal: num(costAmt), label: costLabel.trim() }
          : kind === "save"
            ? { kind, extra: Number(extra) / 100 }
            : { kind, category: cutCat, lessLocal: Math.min(num(cutAmt), cutMax) };
  const r = whatIf(s);
  const ready = (kind !== "buy" || num(buyAmt) > 0) && (kind !== "cost" || num(costAmt) > 0) && (kind !== "cut" || num(cutAmt) > 0);

  const field = "mt-2 h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink";
  const label = "block text-[13px] font-medium text-muted";
  const money = (id: string, value: string, set: (v: string) => void) => (
    <div className="mt-2 flex h-[52px] items-center gap-1.5 rounded-full bg-sunken px-5 focus-within:ring-2 focus-within:ring-ink">
      <span className="text-muted">{fmt.sym}</span>
      <input id={id} inputMode="numeric" value={value} onChange={(e) => set(group(e.target.value))} placeholder="0" className="num min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
    </div>
  );

  return (
    <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start lg:gap-6">
      <StickyColumn className="grid gap-4">
        <Peek mood="forecasting" className="mt-14">
          <Runway r={r} />
        </Peek>
        <Basis />
        <InfoNote label="How this is worked out">
          <span className="grid gap-2">
            <span className="block">Pawket uses your last three months: what usually comes in, what bills and everyday spending usually cost, and your split.</span>
            <span className="block">What you live on is Bills, Buffer and Spend. Tax is owed, so it never counts. Goals only count if you say so.</span>
            <span className="block">It’s a projection from your own numbers, not a promise, and not financial advice.</span>
          </span>
        </InfoNote>
      </StickyColumn>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2" role="radiogroup" aria-label="What if">
          {KINDS.map((k, i) => {
            const on = kind === k.kind;
            return (
              <button
                key={k.kind}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setKind(k.kind)}
                className={`state flex min-w-0 items-center gap-3 rounded-[22px] p-3 text-left ${KINDS.length % 2 && i === KINDS.length - 1 ? "col-span-2" : ""} transition-[background-color,box-shadow] duration-200 ${
                  on ? "fill-lavender" : "bg-card shadow-[0_0_0_1px_var(--border)]"
                }`}
              >
                <Shape name={k.shape} fill={on ? "var(--on-lavender)" : "var(--sunken)"} className="size-10 shrink-0">
                  <span className="grid" style={{ color: on ? "var(--lavender)" : "var(--text)" }}>
                    <k.Icon size={17} />
                  </span>
                </Shape>
                <span className="min-w-0">
                  <span className="block text-[14px] font-semibold leading-tight">{k.title}</span>
                  <span className={`block truncate text-[12px] ${on ? "opacity-75" : "text-muted"}`}>{k.line}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* the change, adjusted live */}
        <section className="card grid gap-4 p-5 lg:p-6" aria-label="The change">
          {kind === "buy" && (
            <>
              <div>
                <label htmlFor={`${uid}-buy`} className={label}>
                  How much is it?
                </label>
                {money(`${uid}-buy`, buyAmt, setBuyAmt)}
              </div>
              <div>
                <label htmlFor={`${uid}-buyl`} className={label}>
                  What is it? <span className="font-normal">(optional)</span>
                </label>
                <input id={`${uid}-buyl`} value={buyLabel} onChange={(e) => setBuyLabel(e.target.value)} maxLength={40} placeholder="A phone, a course, a trip" className={field} />
              </div>
              <div>
                <span className={label}>By when?</span>
                <Segmented
                  className="mt-2"
                  label="By when"
                  value={buyMonths}
                  onChange={setBuyMonths}
                  options={[
                    { value: "1", label: "1 month" },
                    { value: "3", label: "3 months" },
                    { value: "6", label: "6 months" },
                    { value: "12", label: "1 year" },
                  ]}
                />
              </div>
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
                  <span className="block text-[12.5px] text-muted">Use what you’ve saved if you had to.</span>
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
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[5000, 15000, 40000, 120000].map((q) => (
                    <button key={q} type="button" onClick={() => setCostAmt(q.toLocaleString("en-US"))} className="state num h-9 rounded-full bg-sunken px-3.5 text-[13px] font-medium">
                      {fmt.sym}
                      {q.toLocaleString("en-US")}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label htmlFor={`${uid}-costl`} className={label}>
                  What is it? <span className="font-normal">(optional)</span>
                </label>
                <input id={`${uid}-costl`} value={costLabel} onChange={(e) => setCostLabel(e.target.value)} maxLength={40} placeholder="A gym, a bigger flat, a course" className={field} />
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
              <p className="mt-2 px-1 text-[12.5px] text-muted">It comes out of Spend. Today {Math.round(TWIN.goalsShare * 100)}% of each payment goes to Goals.</p>
            </div>
          )}
          {kind === "cut" && (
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
                      className={`state h-9 rounded-full px-3.5 text-[13px] font-medium ${cutCat === c.name ? "fill-lavender" : "bg-sunken text-muted"}`}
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
                <p className={`mt-2 px-1 text-[12.5px] ${num(cutAmt) > cutMax ? "text-error" : "text-muted"}`}>
                  {num(cutAmt) > cutMax
                    ? `You only spend about ${fmt.short(cutMax)} a month on ${cutCat.toLowerCase()}, so Pawket uses that.`
                    : `You spend about ${fmt.short(cutMax)} a month on ${cutCat.toLowerCase()}.`}
                </p>
              </div>
            </>
          )}
        </section>

        {ready ? <Answer r={r} /> : <p className="card p-5 text-[14px] text-muted">Type an amount to see what it does to your year.</p>}
      </div>
    </div>
  );
}
