"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { BAR, LOOK } from "@/components/pockets/look";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { CardStack } from "@/components/ui/CardStack";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { ChevronRight, Download, Flag, Pockets, TrendUp } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { billDate, splitFigure } from "@/lib/format";
import { POCKET_INFO, digestCsv, getDigest, mockSaveDigestNote, type DigestPage, type HomeState, type PocketKind } from "@/lib/mock";

/* Your week (FRONTEND_SCOPE "Weekly digest": who paid, what's overdue, what went to each pocket, the
   dollar shield). Shaped as kakeibo's weekly look back, Pawket's own framing: kakeibo asks what came
   in, what you set aside, what you spent, and what you'll do differently. Pawket answers the first
   three from your money; the last one is the user's, in their own words. */

const KINDS: PocketKind[] = ["bills", "tax", "goals", "buffer", "spend"];
const range = (d: DigestPage) => `${billDate(d.from)} to ${billDate(d.to)}`;

function Hero({ d, onExport }: { d: DigestPage; onExport: () => void }) {
  const fmt = useMoney();
  const inUsdc = d.paid.reduce((a, p) => a + p.usdc, 0);
  const inLocal = d.paid.reduce((a, p) => a + p.local, 0);
  const fig = splitFigure(fmt.value(inLocal, inUsdc));
  const asideUsdc = KINDS.filter((k) => k !== "spend").reduce((a, k) => a + d.pockets[k], 0);
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="This week">
      <p className="text-[15px] font-medium text-on-tux-muted">Came in, {range(d)}</p>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        {d.paid.length ? `From ${d.paid.length} ${d.paid.length === 1 ? "payment" : "payments"}, worth this much on the day each arrived.` : "Nothing came in this week."}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Set aside</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(asideUsdc * d.rate, asideUsdc)}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Went out</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(d.wentOutUsdc * d.rate, d.wentOutUsdc)}</p>
        </div>
      </div>
      <div className="mt-5">
        <Button variant="amber" icon={<Download size={18} />} onClick={onExport} disabled={!d.paid.length}>
          Export the week
        </Button>
      </div>
    </section>
  );
}

function Section({ title, i, aside, children }: { title: string; i: number; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="enter" style={{ "--i": i } as React.CSSProperties} aria-label={title}>
      <div className="mb-2.5 flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-[22px] font-normal tracking-[-0.02em]">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Paid({ d }: { d: DigestPage }) {
  const fmt = useMoney();
  const n = d.paid.length + (d.unsorted.count ? 1 : 0);
  if (!n) return <p className="card p-5 text-[14px] text-muted">No one paid you this week. Invoices you send show up here when they’re paid.</p>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-[3px]">
      {d.paid.map((p, i) => (
        <div key={p.id} className={`flex items-center gap-3 bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)] ${segRadius(i, n)}`}>
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-sunken text-[14px] font-semibold">{p.from.slice(0, 1)}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold">{p.from}</span>
            <span className="block truncate text-[12.5px] text-muted">
              {p.what}, {billDate(p.at.slice(0, 10))}
            </span>
          </span>
          <span className="num shrink-0 text-right">
            <span className="block text-[15px] font-semibold">{fmt.short(p.local, p.usdc)}</span>
            <span className="block text-[12px] text-muted">{fmt.other(p.local, p.usdc)}</span>
          </span>
        </div>
      ))}
      {d.unsorted.count > 0 && (
        <Link href="/activity" className={`state flex items-center gap-3 bg-amber-soft px-4 py-3.5 text-on-amber-soft ${segRadius(n - 1, n)}`}>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">{d.unsorted.count} payments to sort</span>
            <span className="block text-[12.5px]">Say what they were, so this week adds up.</span>
          </span>
          <span className="num text-[15px] font-semibold">{fmt.short(d.unsorted.local)}</span>
          <ChevronRight size={16} className="shrink-0" />
        </Link>
      )}
    </div>
  );
}

function Owed({ d }: { d: DigestPage }) {
  const fmt = useMoney();
  const [nudged, setNudged] = useState<string[]>([]);
  if (!d.owed.length) return <p className="card p-5 text-[14px] text-muted">Nothing waiting. Every invoice you sent has been paid.</p>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-[3px]">
      {d.owed.map((o, i) => {
        const late = o.daysLate > 0;
        const done = nudged.includes(o.id);
        return (
          <div key={o.id} className={`flex items-center gap-3 px-4 py-3.5 ${late ? "bg-amber-soft text-on-amber-soft" : "bg-card shadow-[0_0_0_1px_var(--border)]"} ${segRadius(i, d.owed.length)}`}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">{o.client}</span>
              <span className={`block text-[12.5px] ${late ? "" : "text-muted"}`}>
                {late ? `${o.daysLate} days late${o.lastReminder ? `. Reminded ${billDate(o.lastReminder)}` : ""}` : `Due ${billDate(o.due)}`}
              </span>
            </span>
            <span className="num shrink-0 text-right text-[15px] font-semibold">{o.usd ? `$${o.usd.toLocaleString("en-US")}` : fmt.short(o.local)}</span>
            {late && (
              <button
                type="button"
                disabled={done}
                onClick={() => setNudged([...nudged, o.id])}
                className="state h-9 shrink-0 rounded-full bg-ink px-3.5 text-[13px] font-medium text-on-ink disabled:opacity-60"
              >
                {done ? "Reminded" : "Remind"}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* Where it went, the exchange rate and next week, folded into one stack of cards (Joshua, 7 Dec: "use
   the stacked cards to shorten these 3"). Closed, each card shows one number; tap to open. Inside, text
   takes the card's own colour, quieter parts at lower opacity. */
function WentTo({ d }: { d: DigestPage }) {
  const fmt = useMoney();
  const total = KINDS.reduce((a, k) => a + d.pockets[k], 0);
  if (!total) return <p className="text-[14px] opacity-75">Nothing went into your pockets this week.</p>;
  return (
    <div>
      <div className="flex h-3.5 gap-[2px]" role="img" aria-label={KINDS.map((k) => `${POCKET_INFO[k].name} ${Math.round((d.pockets[k] / total) * 100)}%`).join(", ")}>
        {KINDS.map((k, i) => (
          <span
            key={k}
            className={`h-full shadow-[inset_0_0_0_1px_color-mix(in_srgb,currentColor_25%,transparent)] ${i === 0 ? "rounded-l-full" : "rounded-l-[3px]"} ${i === KINDS.length - 1 ? "rounded-r-full" : "rounded-r-[3px]"}`}
            style={{ flexGrow: d.pockets[k], flexBasis: 0, background: BAR[k] }}
          />
        ))}
      </div>
      <ul className="mt-4 grid gap-2.5">
        {KINDS.map((k) => (
          <li key={k} className="flex items-center gap-3 text-[14px]">
            <span className="size-3 shrink-0 rounded-full shadow-[inset_0_0_0_1px_color-mix(in_srgb,currentColor_35%,transparent)]" style={{ background: BAR[k] }} />
            <span className="flex-1">{POCKET_INFO[k].name}</span>
            <span className="num font-semibold">{fmt.short(d.pockets[k] * d.rate, d.pockets[k])}</span>
          </li>
        ))}
      </ul>
      {d.wentOut.length > 0 && (
        <p className="mt-4 border-t border-current/15 pt-3 text-[13px] leading-snug opacity-75">
          Went out: {d.wentOut.map((o) => `${o.what} ${fmt.short(o.usdc * d.rate, o.usdc)} from ${POCKET_INFO[o.from].name}`).join("; ")}.
        </p>
      )}
    </div>
  );
}

/* the naira per dollar over the month, one line; hover or drag for any day */
function RateChart({ d }: { d: DigestPage }) {
  const pts = d.shield.points;
  const W = 320;
  const H = 110;
  const pad = 6;
  const lo = Math.min(...pts.map((p) => p.rate));
  const hi = Math.max(...pts.map((p) => p.rate));
  const x = (i: number) => pad + (i / (pts.length - 1)) * (W - pad * 2);
  const y = (r: number) => pad + (1 - (r - lo) / (hi - lo || 1)) * (H - pad * 2);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.rate).toFixed(1)}`).join(" ");
  const [at, setAt] = useState<number | null>(null);
  const id = useId();
  const cur = at ?? pts.length - 1;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="opacity-75">{billDate(pts[cur].day)}</span>
        <span className="num font-semibold">₦{pts[cur].rate.toLocaleString("en-US", { minimumFractionDigits: 2 })} per $1</span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-2 h-[110px] w-full touch-none overflow-visible"
        role="img"
        aria-labelledby={id}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const f = (e.clientX - r.left) / r.width;
          setAt(Math.max(0, Math.min(pts.length - 1, Math.round(f * (pts.length - 1)))));
        }}
        onPointerLeave={() => setAt(null)}
      >
        <title id={id}>{`The naira went from ₦${d.shield.rateStart} to ₦${d.shield.rateEnd} per dollar over the month`}</title>
        <path d={`M${pad} ${H - pad} H${W - pad}`} stroke="currentColor" strokeOpacity={0.2} strokeWidth={1} />
        <path d={path} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <line x1={x(cur)} x2={x(cur)} y1={pad} y2={H - pad} stroke="currentColor" strokeOpacity={0.3} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <circle cx={x(cur)} cy={y(pts[cur].rate)} r={4.5} fill="var(--amber)" stroke="currentColor" strokeWidth={1.5} />
      </svg>
      <div className="mt-1 flex justify-between text-[12px] opacity-70">
        <span>{billDate(pts[0].day)}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

function Shield({ d }: { d: DigestPage }) {
  const fmt = useMoney();
  const s = d.shield;
  const up = s.rateEnd > s.rateStart;
  return (
    <div>
      {s.keptLocal > 0 && (
        <p className="text-[15px] leading-snug">
          Holding dollars kept you <b className="num font-semibold">{fmt.short(s.keptLocal)}</b> of value this month.
        </p>
      )}
      <p className="mt-1 text-[13.5px] leading-snug opacity-80">
        The naira {up ? "weakened" : "strengthened"} from ₦{s.rateStart.toLocaleString("en-US")} to ₦{s.rateEnd.toLocaleString("en-US")} per dollar since {billDate(s.monthStart)}, so the
        dollars you held are worth more in naira.
      </p>
      <div className="mt-4">
        <RateChart d={d} />
      </div>
    </div>
  );
}

/* kakeibo's last question: the user's own words, for next week */
function LookAhead({ d }: { d: DigestPage }) {
  const uid = useId();
  const [note, setNote] = useState(d.note);
  const [saved, setSaved] = useState(d.note);
  const [busy, setBusy] = useState(false);
  const [sunday, setSunday] = useState(d.everySunday);
  const save = async () => {
    setBusy(true);
    const r = await mockSaveDigestNote(note.trim());
    setBusy(false);
    setSaved(r.note);
  };
  return (
    <div>
      <label htmlFor={`${uid}-note`} className="sr-only">
        What will you do differently next week?
      </label>
      <textarea
        id={`${uid}-note`}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={3}
        maxLength={280}
        placeholder="Chase Okoro Foods on Monday. Eat out once, not three times."
        className="w-full resize-none rounded-[18px] bg-[color-mix(in_srgb,currentColor_9%,transparent)] px-4 py-3 text-[15px] leading-relaxed outline-none placeholder:text-current placeholder:opacity-50 focus:ring-2 focus:ring-current"
      />
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="text-[12.5px] opacity-70" role="status">
          {saved && saved === note.trim() ? "Saved. Only you see it." : `${note.length}/280. Only you see it.`}
        </span>
        <button
          type="button"
          disabled={busy || !note.trim() || note.trim() === saved}
          onClick={save}
          className="state h-10 shrink-0 rounded-full bg-[color-mix(in_srgb,currentColor_14%,transparent)] px-4 text-[14px] font-semibold transition-opacity disabled:opacity-45"
        >
          {busy ? "Saving" : "Save note"}
        </button>
      </div>
      <div className="mt-4 flex items-center gap-3 border-t border-current/15 pt-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-medium">Every Sunday evening</span>
          <span className="block text-[12.5px] opacity-70">Your week arrives in your updates.</span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={sunday}
          aria-label="Get your week every Sunday evening"
          onClick={() => setSunday(!sunday)}
          className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200 ${sunday ? "bg-current" : "bg-[color-mix(in_srgb,currentColor_25%,transparent)]"}`}
        >
          <span className={`absolute left-0 top-1 size-6 rounded-full bg-white shadow-sm transition-[translate] duration-300 ease-[var(--spring-fast)] ${sunday ? "translate-x-[24px]" : "translate-x-1"}`} />
        </button>
      </div>
    </div>
  );
}

function More({ d }: { d: DigestPage }) {
  const fmt = useMoney();
  const totalUsdc = KINDS.reduce((a, k) => a + d.pockets[k], 0);
  return (
    <section className="enter" style={{ "--i": 3 } as React.CSSProperties} aria-label="More about your week">
      <CardStack
        label="More about your week"
        items={[
          { key: "went", look: { ...LOOK.bills, Icon: Pockets }, title: "Where it went", line: "Into your five pockets", aside: fmt.short(totalUsdc * d.rate, totalUsdc), children: <WentTo d={d} /> },
          {
            key: "rate",
            look: { ...LOOK.tax, Icon: TrendUp },
            title: "The exchange rate",
            line: d.shield.keptLocal > 0 ? "Kept by holding dollars this month" : "Nothing to show yet",
            aside: d.shield.keptLocal > 0 ? `+${fmt.short(d.shield.keptLocal)}` : undefined,
            children: <Shield d={d} />,
          },
          { key: "next", look: { ...LOOK.goals, Icon: Flag }, title: "Next week", line: "What will you do differently?", children: <LookAhead key={d.week} d={d} /> },
        ]}
      />
    </section>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your week">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Putting your week together</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-12 rounded-full`} />
        <div className={`${b} h-[220px]`} />
        <div className={`${b} h-[220px]`} />
      </div>
    </div>
  );
}

export function DigestPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const [week, setWeek] = useState<"this" | "last">("this");
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<DigestPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    getDigest({ week, state: demo ?? "ready" })
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, week, attempt]);

  const exportCsv = () => {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([digestCsv(data)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `pawket-week-${data.from}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const money = data ? { currency: data.currency, rate: data.rate } : { currency: "NGN" as const, rate: 1 };

  return (
    <MoneyProvider {...money}>
      <div className="mt-2">
        {error ? (
          <div className="card mx-auto max-w-[480px] p-6">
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
        ) : !data ? (
          <Skeleton />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start lg:gap-6">
            <StickyColumn className="grid gap-4">
              <Peek mood="reflecting" className="mt-14">
                <Hero d={data} onExport={exportCsv} />
              </Peek>
              <InfoNote label="How your week is worked out">
                <span className="grid gap-2">
                  <span className="block">A week runs Monday to Sunday. Each payment is valued at the rate on the day it arrived, so the totals don’t move when the rate does.</span>
                  <span className="block">Set aside is what went into Bills, Tax, Goals and Buffer. Went out is what left your wallet, from any pocket.</span>
                  <span className="block">The dollar shield compares what your dollars are worth in naira today with what they were worth at the start of the month.</span>
                </span>
              </InfoNote>
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-7">
              <Segmented
                label="Which week"
                value={week}
                onChange={(w) => {
                  setWeek(w);
                  setData(null);
                }}
                options={[
                  { value: "this", label: "This week" },
                  { value: "last", label: "Last week" },
                ]}
                className="enter"
              />
              <Section title="Who paid you" i={1}>
                <Paid d={data} />
              </Section>
              <Section
                title="Still waiting"
                i={2}
                aside={
                  <Link href="/invoices" className="text-[13px] font-medium underline underline-offset-2">
                    Invoices
                  </Link>
                }
              >
                <Owed d={data} />
              </Section>
<More d={data} />
            </div>
          </div>
        )}
      </div>
    </MoneyProvider>
  );
}
