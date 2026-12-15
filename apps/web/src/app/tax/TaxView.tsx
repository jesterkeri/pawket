"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Peek } from "@/components/brand/Peek";
import { LOOK, sheen, type Look } from "@/components/pockets/look";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { Shape } from "@/components/ui/Shape";
import { Sheet } from "@/components/ui/Sheet";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { CheckCircle, ErrorNote } from "@/components/ui/bits";
import { Alert, ArrowUpRight, Check, ChevronRight, Download, Gift, Invoice, Mail, Swap, Wallet } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { billDate, money, splitFigure, usdc } from "@/lib/format";
import {
  COUNTRIES,
  EARNER_INFO,
  getTax as getSampleTax,
  mockSaveEarner,
  mockSaveTaxShare,
  mockSendToAccountant,
  taxCsv,
  type CountryCode,
  type Earner,
  type HomeState,
  type TaxPage,
  type TaxSource,
} from "@/lib/mock";
import { getTax } from "@/lib/services/read";

/* Tax (FRONTEND_SCOPE + Joshua, 6 Dec: "there is more to the tax page than in caracal... the split, how
   the user earns, what type of income it is, tracking by country, how to pay the tax, the spreadsheet,
   sending to an accountant"). Preparation and records only: Pawket never files or pays for you, and
   every number carries its source and "an estimate, not tax advice" (Caracal's rule). Refuses rather
   than guesses for countries and years it doesn't know. */

type Est = Extract<TaxPage, { state: "estimate" }>;
const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
const ngn = (n: number) => money(n, "NGN");
const paid = (n: number) => `${n} ${n === 1 ? "payment" : "payments"}`;
const short = (n: number) => `₦${Math.round(n).toLocaleString("en-US")}`;

function Src({ s }: { s: TaxSource }) {
  return (
    <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-muted underline underline-offset-2 hover:text-text">
      Source <ArrowUpRight size={12} />
      <span className="sr-only">: {s.title}</span>
    </a>
  );
}

/* Joshua 6 Dec: "the higher their income the more their taxes... they still choose what they set,
   even zero, but they should be aware of the risks, most especially clients who end up with 50m".
   Everything here comes from the year's bands, so it follows whichever country's rules are loaded
   (the builder supplies each country's bands, tax-free amounts and what counts as income). */
const rateAt = (t: Est, income: number) =>
  income > 0 ? t.bands.reduce((a, b) => a + Math.max(0, Math.min(income, b.to ?? Infinity) - b.from) * b.rate, 0) / income : 0;
/** the tax as a share of the pay, in the currency on screen: in dollars, pay is what arrived and tax is at today's rate, so it differs a little from the naira share */
const shareOf = (t: Est, usd: boolean) => (usd && t.incomeUsdc > 0 ? t.totalLocal / t.rate / t.incomeUsdc : t.effectiveRate);
const millions = (n: number) => `₦${n >= 1e6 ? `${Math.round(n / 1e5) / 10}m` : Math.round(n).toLocaleString("en-US")}`;
const bandsLine = (t: Est) => {
  const free = t.bands.find((b) => b.rate === 0);
  const top = t.bands[t.bands.length - 1];
  return `The first ${millions(free?.to ?? 0)} a year is tax-free, then the rate climbs in steps to ${Math.round(top.rate * 100)}% on income over ${millions(top.from)}.`;
};

/* ------------------------------------------------------------------ hero */

function Hero({ t, onSheet }: { t: Est; onSheet: () => void }) {
  const fmt = useMoney();
  const fig = splitFigure(fmt.value(t.totalLocal));
  const still = Math.max(0, t.totalLocal - t.setAsideLocal);
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Tax this year">
      <p className="text-[15px] font-medium text-on-tux-muted">Likely tax for {t.year}, so far</p>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        {t.incomeLocal === 0
          ? "No pay for work has come into your pockets this year yet."
          : t.totalLocal === 0
            ? `You’ve earned ${fmt.short(t.incomeLocal, t.incomeUsdc)} from ${paid(t.payments)}. The first ${millions(t.bands[0].to ?? 0)} a year is tax-free.`
            : `${pct(shareOf(t, fmt.usd))} of ${fmt.short(t.incomeLocal, t.incomeUsdc)} you earned from ${paid(t.payments)}.`}{" "}
        An estimate, not tax advice.
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">In your Tax pocket</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(t.setAsideLocal, t.setAsideUsdc)}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">{t.totalLocal === 0 || still > 0 ? "Still to set aside" : "Covered"}</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{t.totalLocal === 0 ? "Nothing yet" : still > 0 ? fmt.short(still) : "All of it"}</p>
        </div>
      </div>
      {!t.live && (
        <div className="mt-5">
          <Button variant="amber" icon={<Download size={18} />} onClick={onSheet}>
            Create spreadsheet
          </Button>
        </div>
      )}
    </section>
  );
}

/* the split: what share of every payment goes to Tax, and whether it's enough */
function ShareTile({ t, onEdit }: { t: Est; onEdit: () => void }) {
  const need = Math.ceil(shareOf(t, useMoney().usd) * 100);
  const short_ = t.sharePercent < need;
  const box = "state flex w-full items-center gap-4 rounded-[24px] bg-card p-4 text-left shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-5";
  const inside = (
    <>
      <span className="grid size-12 shrink-0 place-items-center rounded-[16px] bg-[color-mix(in_srgb,var(--pk-tax)_55%,var(--card))] text-[15px] font-semibold text-text">
        {t.sharePercent}%
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold">Your tax share</span>
        <span className="block text-[13px] leading-snug text-muted">
          {t.sharePercent}% of every payment goes to your Tax pocket.{" "}
          {short_ ? <span className="font-medium text-error">Your tax works out near {need}%, so it’s falling short.</span> : t.totalLocal === 0 ? "There’s no tax to cover yet." : "That covers your estimate."}
        </span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-muted" />
    </>
  );
  return t.live ? (
    <Link href="/split" className={box}>
      {inside}
    </Link>
  ) : (
    <button type="button" onClick={onEdit} className={box}>
      {inside}
    </button>
  );
}

/* ------------------------------------------------------------------ right column */

function Card({ title, aside, children, i }: { title: string; aside?: ReactNode; children: ReactNode; i: number }) {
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

/* Your income, by type (Joshua 6 Dec: "use this design in tax page", Home's stacked pocket cards):
   one bold card per kind of money, overlapping like the pockets; tap one to open it in place. Pay for
   work wears the Tax pocket's colour because it's the only kind that's taxed. */
const KIND_LOOK: Record<Est["incomeTypes"][number]["kind"] | "unsorted", Look> = {
  work: { ...LOOK.tax, Icon: Invoice },
  own: { ...LOOK.bills, Icon: Wallet },
  refund: { ...LOOK.buffer, Icon: Swap },
  other: { ...LOOK.spend, Icon: Gift },
  unsorted: { ...LOOK.goals, Icon: Alert },
};

/* the share you need climbs with what you earn: effective rate at a few yearly incomes, and you */
function Climb({ t }: { t: Est }) {
  const { usd } = useMoney();
  const mine = shareOf(t, usd);
  const levels = [5e6, 20e6, 50e6, 100e6];
  const rows = [...levels.map((v) => ({ v, you: false })), { v: t.incomeLocal, you: true }].sort((a, b) => a.v - b.v);
  const max = Math.max(rateAt(t, 100e6), mine) || 1;
  return (
    <Card title="Earn more, owe a bigger share" i={2}>
      <div className="rounded-[24px] bg-card p-4 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-5">
        <p className="text-[13.5px] leading-snug text-muted">{bandsLine(t)} So a bigger year needs a bigger tax share.</p>
        <ul className="mt-4 grid gap-2.5">
          {rows.map((r) => {
            // you: the real estimate (rent relief included), so it matches the card above
            const rate = r.you ? mine : rateAt(t, r.v);
            return (
              <li key={`${r.v}-${r.you}`} className="grid grid-cols-[104px_minmax(0,1fr)_48px] items-center gap-3 text-[13px]">
                <span className={`whitespace-nowrap ${r.you ? "font-semibold" : "text-muted"}`}>{r.you ? `You, ${usd ? `$${Math.round(t.incomeUsdc).toLocaleString("en-US")}` : millions(r.v)}` : `${millions(r.v)} a year`}</span>
                <span className="h-2.5 rounded-full bg-sunken">
                  <span
                    className={`block h-full rounded-full ${r.you ? "bg-ink" : "bg-[color-mix(in_srgb,var(--pk-tax)_80%,var(--text))]"}`}
                    style={{ width: `${Math.max(4, (rate / max) * 100)}%` }}
                  />
                </span>
                <span className={`num text-right ${r.you ? "font-semibold" : ""}`}>{pct(rate)}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 rounded-[16px] bg-sunken/70 px-3.5 py-2.5 text-[12.5px] leading-snug text-muted">
          Not everything you receive is taxed: your own money, refunds and gifts aren’t income, and some of what you earn is tax-free. Which is which depends on your
          country’s rules. An estimate, not tax advice.
        </p>
      </div>
    </Card>
  );
}

function IncomeTypes({ t }: { t: Est }) {
  const fmt = useMoney();
  const base = useId();
  const [open, setOpen] = useState<string | null>(null);
  const cards = [
    ...t.incomeTypes.map((x) => ({
      key: x.kind,
      title: x.label,
      sub: `${paid(x.count)}, ${!x.counted ? "not counted" : t.totalLocal > 0 ? "taxed" : "counted"}`,
      local: x.local,
      usdc: x.usdc,
      line: x.line,
      tag: !x.counted ? "Not counted" : t.totalLocal > 0 ? "Taxed" : "Counted",
      link: null as null | { href: string; label: string },
    })),
    ...(t.unsorted.count > 0
      ? [{
          key: "unsorted" as const,
          title: `${paid(t.unsorted.count)} to sort`,
          sub: `Not counted until you say what ${t.unsorted.count === 1 ? "it was" : "they were"}`,
          local: t.unsorted.local,
          usdc: t.unsorted.usdc,
          line: t.unsorted.count === 1 ? "No invoice came with it. Say what it was so the estimate is right." : "No invoice came with them. Say what they were so the estimate is right.",
          tag: "To sort",
          link: { href: "/activity", label: "Sort them" },
        }]
      : []),
  ];
  return (
    <Card title="Your income, by type" i={2}>
      <div className="flex flex-col">
        {cards.map((c, i) => {
          const L = KIND_LOOK[c.key];
          const isOpen = open === c.key;
          const isLast = i === cards.length - 1;
          const panel = `${base}-${c.key}`;
          return (
            <div
              key={c.key}
              className={`relative rounded-[26px] ${i ? "-mt-[26px]" : ""} ${L.ring ? "shadow-[0_0_0_1px_var(--border)]" : (L.edge ?? "")}`}
              style={{ zIndex: i + 1, background: sheen(L.bg), color: `var(${L.on})` }}
            >
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : c.key)}
                aria-expanded={isOpen}
                aria-controls={panel}
                className={`flex w-full items-center gap-3 rounded-[26px] px-4 pt-3 text-left transition-[padding] duration-300 ${isOpen ? "pb-1" : isLast ? "pb-3" : "pb-9"}`}
              >
                <Shape name={L.shape} fill={L.shapeFill} className="size-10">
                  <span className="grid" style={{ color: L.iconColor }}>
                    <L.Icon size={18} />
                  </span>
                </Shape>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{c.title}</span>
                  <span className="block truncate text-[12.5px] opacity-70">{c.sub}</span>
                </span>
                <span className={`num whitespace-nowrap text-[15px] font-semibold transition-opacity duration-200 ${isOpen ? "opacity-0" : "opacity-100"}`} aria-hidden={isOpen}>
                  {fmt.short(c.local, c.usdc)}
                </span>
              </button>
              <div
                id={panel}
                role="region"
                aria-label={c.title}
                className={`grid transition-[grid-template-rows] duration-500 ease-[var(--spring-default)] ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
              >
                <div className="min-h-0 overflow-hidden">
                  <div className={`px-4 transition-[opacity,translate] duration-300 ease-[var(--ease-enter)] ${isOpen ? "translate-y-0 opacity-100 delay-75" : "translate-y-2 opacity-0"} ${isLast ? "pb-4" : "pb-[42px]"}`}>
                    <div className="mt-2 flex items-end justify-between gap-3">
                      <span className="num text-[34px] font-light leading-none tracking-[-0.045em]">{fmt.short(c.local, c.usdc)}</span>
                      <span className="mb-1 rounded-full bg-[color-mix(in_srgb,currentColor_12%,transparent)] px-2.5 py-0.5 text-[12px] font-semibold">{c.tag}</span>
                    </div>
                    <p className="mt-2 text-[13px] leading-snug opacity-75">{c.line}</p>
                    {c.link && (
                      <div className="mt-3 flex justify-end">
                        <Link
                          href={c.link.href}
                          tabIndex={isOpen ? 0 : -1}
                          className="-mr-1.5 inline-flex h-9 items-center gap-1 rounded-[18px] bg-[color-mix(in_srgb,currentColor_10%,transparent)] pl-3.5 pr-2 text-[13px] font-semibold transition-[border-radius] duration-300 active:rounded-[10px]"
                        >
                          {c.link.label} <ChevronRight size={16} />
                        </Link>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/* which naira rate the income was counted at: the CBN's, or CoinGecko's on a day the CBN has none */
function valued(t: Est) {
  const m = t.atMarketRate;
  const why = "the CBN has no rate out for the day, or it couldn’t be read.";
  if (m?.count === t.payments) return `valued at CoinGecko’s naira rate: ${why}`;
  const cbn = `valued at the official CBN naira rate on the day ${t.payments === 1 ? "it" : "each"} arrived`;
  return m ? `${cbn}, except ${m.count} (${ngn(m.local)}) at CoinGecko’s rate: ${why}` : `${cbn}.`;
}

function AddsUp({ t }: { t: Est }) {
  const used = t.bands.filter((b) => b.taxedLocal > 0);
  return (
    <Card title="How it adds up" i={3} aside={<span className="text-[12.5px] text-muted">Rules checked {billDate(t.sources.bands.verifiedOn)}</span>}>
      <div className="rounded-[24px] bg-card p-4 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-5">
        <Step
          n="Income"
          v={ngn(t.incomeLocal)}
          line={`${paid(t.payments)} for work, ${valued(t)} Pay received in crypto counts as income.`}
          src={[t.sources.income, t.sources.valuation]}
        />
        {!t.live && <Step n="Rent relief" v={`− ${ngn(t.rentReliefLocal)}`} line={`20% of the ${short(t.rentPaidLocal)} rent you paid, up to ₦500,000 (from your Bills).`} src={[t.sources.rent]} />}
        <Step n="Taxable income" v={ngn(t.taxableLocal)} strong />
        <div className="mt-2 rounded-[18px] bg-sunken/70 px-4 py-1">
          {used.map((b) => (
            <div key={b.from} className="flex min-h-[44px] items-center justify-between gap-3 py-1.5 text-[13.5px] [&+&]:border-t [&+&]:border-text/10">
              <span className="text-muted">
                {b.rate === 0 ? "First ₦800,000" : b.to ? `${short(b.from)} to ${short(b.to)}` : `Over ${short(b.from)}`}, at {Math.round(b.rate * 100)}%
              </span>
              <span className="num text-right font-medium">
                {ngn(b.taxLocal)}
                <span className="block text-[11.5px] font-normal text-muted">on {short(b.taxedLocal)}</span>
              </span>
            </div>
          ))}
        </div>
        <div className="mt-1 flex items-center justify-between gap-3 px-1 py-2">
          <Src s={t.sources.bands} />
        </div>
        <Step n="Estimated tax" v={ngn(t.totalLocal)} strong last />
      </div>
    </Card>
  );
}

function Step({ n, v, line, src, strong, last }: { n: string; v: string; line?: string; src?: TaxSource[]; strong?: boolean; last?: boolean }) {
  return (
    <div className={`py-3 ${last ? "" : "border-b border-text/10"}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className={`text-[15px] ${strong ? "font-semibold" : "font-medium"}`}>{n}</span>
        <span className={`num text-right ${strong ? "text-[17px] font-semibold" : "text-[15px] font-medium"}`}>{v}</span>
      </div>
      {line && <p className="mt-1 text-[13px] leading-snug text-muted">{line}</p>}
      {src && (
        <p className="mt-1 flex flex-wrap gap-3">
          {src.map((s) => (
            <Src key={s.url} s={s} />
          ))}
        </p>
      )}
    </div>
  );
}

function NotIncluded({ t }: { t: Est }) {
  return (
    <Card title="Not included" i={4}>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-[3px]">
        {t.notIncluded.map((x, i) => (
          <li key={x.title} className={`bg-sunken/70 px-4 py-3 ${segRadius(i, t.notIncluded.length)}`}>
            <span className="block text-[14.5px] font-medium">{x.title}</span>
            <span className="block text-[13px] leading-snug text-muted">{x.reason}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* the steps the user takes; Pawket keeps the money and the records ready, it never files or pays */
function Paying({ t, onSheet, onRemind, remind }: { t: Est; onSheet: () => void; onRemind: () => void; remind: boolean }) {
  const steps: [string, ReactNode][] = [
    ["Get your Tax ID", "It’s free: look it up with your NIN on the Joint Revenue Board’s Tax ID website."],
    ["Get your records ready", t.live ? <><Link href="/activity" className="font-medium text-text underline underline-offset-2">Activity</Link> lists every payment with its date and what it was worth, and can export them for an accountant.</> : <>Pawket’s spreadsheet has every payment, the rate used and the rules. <button type="button" onClick={onSheet} className="font-medium text-text underline underline-offset-2">Create it</button></>],
    ["File your return", `With the tax office of the state you live in. For ${t.year}, it’s usually due by 31 March ${t.year + 1}. Your accountant can do it for you.`],
    ["Pay what the return says", "Through your state’s online portal or bank channel. Keep the receipt."],
  ];
  return (
    <Card title="Paying it" i={5}>
      <div className="rounded-[24px] bg-card p-4 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-5">
        <ol className="grid gap-3">
          {steps.map(([h, l], i) => (
            <li key={h} className="flex gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-sunken text-[13px] font-semibold">{i + 1}</span>
              <span className="min-w-0">
                <span className="block text-[15px] font-medium">{h}</span>
                <span className="block text-[13px] leading-snug text-muted">{l}</span>
              </span>
            </li>
          ))}
        </ol>
        {!t.live && <div className="mt-4 flex items-center gap-3 rounded-[18px] bg-sunken/70 px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-[14.5px] font-medium">Remind me in March</span>
            <span className="block text-[12.5px] text-muted">A nudge on 1 March, with your spreadsheet ready.</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={remind}
            aria-label="Remind me in March"
            onClick={onRemind}
            className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200 ${remind ? "bg-ink" : "bg-border-strong"}`}
          >
            <span className={`absolute left-0 top-1 size-6 rounded-full bg-card transition-[translate] duration-300 ease-[var(--spring-fast)] ${remind ? "translate-x-[24px]" : "translate-x-1"}`} />
          </button>
        </div>}
        <p className="mt-3 px-1 text-[12.5px] leading-snug text-muted">
          Pawket keeps your records. It doesn’t file or pay tax for you, and this isn’t tax advice.{t.live && " Pawket runs on test dollars for now, so nothing here is really owed."}
        </p>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ sheets */

function ShareSheet({ open, t, fail, onClose, onSaved }: { open: boolean; t: Est; fail: boolean; onClose: () => void; onSaved: (p: number) => void }) {
  const [v, setV] = useState(t.sharePercent);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const need = Math.ceil(t.effectiveRate * 100);
  const suggest = Math.ceil(need / 5) * 5;
  const gap = Math.max(0, t.totalLocal - (v / 100) * t.incomeLocal);
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await mockSaveTaxShare(v, { fail });
    setBusy(false);
    if (r.ok) onSaved(r.percent);
    else setErr(r.reason);
  };
  const btn = "grid size-11 place-items-center rounded-full bg-sunken text-[22px] font-medium transition-[scale,opacity] active:scale-95 disabled:opacity-35";
  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title="Your tax share">
      <p className="text-[14px] leading-relaxed text-muted">
        The share of every payment Pawket puts in your Tax pocket. It’s your choice, even 0%. Your estimate works out near <b className="font-semibold text-text">{need}%</b> of what you
        earn this year.
      </p>
      <div className="mt-4 flex items-center justify-between gap-3 rounded-[22px] bg-card px-4 py-3 shadow-[0_0_0_1px_var(--border)]">
        <button type="button" className={btn} onClick={() => setV(Math.max(0, v - 5))} disabled={v <= 0} aria-label="Less to Tax">
          −
        </button>
        <span className="num text-[34px] font-light tracking-[-0.04em]" aria-live="polite">
          {v}%
        </span>
        <button type="button" className={btn} onClick={() => setV(Math.min(50, v + 5))} disabled={v >= 50} aria-label="More to Tax">
          +
        </button>
      </div>
      {v !== suggest && (
        <button type="button" onClick={() => setV(suggest)} className="mt-2 px-1 text-[13px] font-medium underline underline-offset-2">
          Use {suggest}%, which covers your estimate
        </button>
      )}
      {v === 0 ? (
        <p className="mt-3 flex gap-2 rounded-[18px] bg-[color-mix(in_srgb,var(--error)_14%,var(--card))] px-4 py-3 text-[13px] leading-snug">
          <Alert size={16} className="mt-px shrink-0 text-error" />
          <span>
            Nothing would go to Tax. That’s your call, but about <b className="num font-semibold">{short(t.totalLocal)}</b> for {t.year} would have to come from somewhere else
            when it’s due, and it grows as you earn more.
          </span>
        </p>
      ) : v < need ? (
        <p className="mt-3 flex gap-2 rounded-[18px] bg-amber-soft px-4 py-3 text-[13px] leading-snug text-on-amber-soft">
          <Alert size={16} className="mt-px shrink-0" />
          <span>
            Below your estimate. At {v}%, about <b className="num font-semibold">{short(gap)}</b> of this year’s tax wouldn’t be set aside.
          </span>
        </p>
      ) : (
        <p className="mt-3 px-1 text-[13px] font-medium">That covers your estimate.</p>
      )}
      <p className="mt-3 px-1 text-[12.5px] leading-snug text-muted">{bandsLine(t)} A big year, say {millions(50e6)}, is taxed at about {pct(rateAt(t, 50e6))} overall.</p>
      <p className="mt-2 px-1 text-[12.5px] text-muted">
        Changes apply to the next payment and come out of Spend. What’s already in the pocket stays.{" "}
        <Link href="/split" className="font-medium text-text underline underline-offset-2">
          See your whole split
        </Link>
      </p>
      {err && (
        <div className="mt-3">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      <div className="mt-5 flex gap-2">
        <Button type="button" variant="tonal" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="button" block loading={busy} disabled={v === t.sharePercent} onClick={save}>
          Save {v}%
        </Button>
      </div>
    </Sheet>
  );
}

function EarnSheet({ open, value, onClose, onSaved }: { open: boolean; value: Earner; onClose: () => void; onSaved: (e: Earner) => void }) {
  const [v, setV] = useState<Earner>(value);
  const [busy, setBusy] = useState(false);
  const keys = Object.keys(EARNER_INFO) as Earner[];
  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title="How you earn">
      <div role="radiogroup" aria-label="How you earn" className="flex flex-col gap-[3px]">
        {keys.map((k, i) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={v === k}
            onClick={() => setV(k)}
            className={`state flex items-center gap-3 px-4 py-3 text-left ${segRadius(i, keys.length)} ${v === k ? "bg-[color-mix(in_srgb,var(--lavender)_24%,var(--card))]" : "bg-sunken"}`}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium">{EARNER_INFO[k].label}</span>
              <span className="block text-[13px] leading-snug text-muted">{EARNER_INFO[k].line}</span>
            </span>
            <CheckCircle on={v === k} />
          </button>
        ))}
      </div>
      <div className="mt-5 flex gap-2">
        <Button type="button" variant="tonal" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          type="button"
          block
          loading={busy}
          disabled={v === value}
          onClick={async () => {
            setBusy(true);
            const r = await mockSaveEarner(v);
            setBusy(false);
            onSaved(r.earner);
          }}
        >
          Save
        </Button>
      </div>
    </Sheet>
  );
}

function SpreadsheetSheet({ open, t, fail, onClose }: { open: boolean; t: Est; fail: boolean; onClose: () => void }) {
  const uid = useId();
  const [name, setName] = useState(t.accountant?.name ?? "");
  const [email, setEmail] = useState(t.accountant?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const download = () => {
    const blob = new Blob([taxCsv(t)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `pawket-tax-${t.year}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const send = async () => {
    setBusy(true);
    setErr(null);
    const r = await mockSendToAccountant({ name: name.trim(), email: email.trim() }, { fail });
    setBusy(false);
    if (r.ok) setSent(true);
    else setErr(r.reason);
  };
  const field = "mt-2 h-[52px] w-full min-w-0 rounded-full bg-sunken px-5 text-[15px] outline-none placeholder:text-faint focus:ring-2 focus:ring-ink";

  return (
    <Sheet open={open} onClose={() => !busy && onClose()} title={`Your ${t.year} spreadsheet`}>
      <ul className="grid gap-1.5 text-[14px]">
        {["Income by month, with the CBN rate used", "Rent relief and taxable income", "Each tax band and the estimate", "Every rule’s source"].map((x) => (
          <li key={x} className="flex items-center gap-2">
            <span className="grid size-5 place-items-center rounded-full bg-good text-white">
              <Check size={12} />
            </span>
            {x}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[12.5px] text-muted">A CSV file: it opens in Excel, Google Sheets and Numbers.</p>
      <Button type="button" className="mt-4" block icon={<Download size={18} />} onClick={download}>
        Download spreadsheet
      </Button>

      <div className="mt-6 border-t border-text/10 pt-5">
        <p className="text-[15px] font-semibold">Send it to your accountant</p>
        {sent ? (
          <p className="mt-2 flex items-center gap-2 rounded-[18px] bg-[color-mix(in_srgb,var(--good)_12%,transparent)] px-4 py-3 text-[14px]">
            <Check size={16} /> Sent to {name.trim() || email.trim()} at {email.trim()}, with a short summary.
          </p>
        ) : (
          <>
            <label htmlFor={`${uid}-n`} className="mt-3 block text-[13px] font-medium text-muted">
              Their name
            </label>
            <input id={`${uid}-n`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Tolu Okeke" className={field} />
            <label htmlFor={`${uid}-e`} className="mt-3 block text-[13px] font-medium text-muted">
              Their email
            </label>
            <input id={`${uid}-e`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tolu@okekeaccounting.ng" className={field} />
            <p className="mt-2 px-1 text-[12.5px] text-muted">They get the spreadsheet and the summary. Pawket remembers them for next year.</p>
            {err && (
              <div className="mt-3">
                <ErrorNote>{err}</ErrorNote>
              </div>
            )}
            <Button type="button" className="mt-4" variant="tonal" block icon={<Mail size={18} />} loading={busy} disabled={!emailOk} onClick={send}>
              Send to {name.trim() ? name.trim().split(" ")[0] : "your accountant"}
            </Button>
          </>
        )}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ page */

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Working out your tax">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Working out your tax</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-12 rounded-full`} />
        <div className={`${b} h-[220px]`} />
        <div className={`${b} h-[300px]`} />
      </div>
    </div>
  );
}

export function TaxPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const fail = params.get("fail");
  const [year, setYear] = useState<"2026" | "2025">(params.get("year") === "2025" ? "2025" : "2026");
  // sample data only (?state=): the account's own country and year come with its figures
  const country = (params.get("country") as CountryCode | null) ?? "NG";
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<TaxPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"share" | "earn" | "csv" | null>(null);
  const [remind, setRemind] = useState(true);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    (demo ? getSampleTax({ year: Number(year), country, state: demo }) : getTax())
      .then((d) => {
        if (!live) return;
        setData(d);
        if (d.state === "estimate") setRemind(d.remindInMarch);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt, year, country]);

  const countryName = COUNTRIES.find((c) => c.code === (data?.country ?? country))?.name ?? "your country";
  const est = data?.state === "estimate" ? data : null;

  return (
    <MoneyProvider currency="NGN" rate={est?.rate ?? 1}>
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
              <Peek mood={data.state === "refused" ? "thinking" : "counting"} className="mt-14">
                {est ? (
                  <Hero t={est} onSheet={() => setSheet("csv")} />
                ) : (
                  <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="No estimate">
                    <p className="text-[15px] font-medium text-on-tux-muted">
                      {countryName}, {data.year}
                    </p>
                    <p className="mt-3 text-[26px] font-medium leading-tight tracking-[-0.02em]">Pawket can’t estimate this one</p>
                    <p className="mt-2 text-[14px] leading-relaxed text-on-tux-muted">{data.state === "refused" ? data.reason : ""}</p>
                    {data.state === "refused" && data.pocket && (
                      <div className="frost mt-5 rounded-[18px] px-4 py-3">
                        <p className="text-[12px] text-on-tux-muted">In your Tax pocket</p>
                        <p className="num mt-0.5 text-[17px] font-semibold">{usdc(data.pocket.usdc)}</p>
                        <p className="mt-0.5 text-[12px] text-on-tux-muted">{data.pocket.percent}% of every payment goes there.</p>
                      </div>
                    )}
                  </section>
                )}
              </Peek>
              {est && <ShareTile t={est} onEdit={() => setSheet("share")} />}
              {est && <InfoNote label="About this estimate" attribution={false}>
                An estimate from the rules shown, for planning. It isn’t tax advice, and your actual tax can differ. Pawket values your income at the official CBN rate on the day
                it arrived, as the tax guidelines ask, so it differs from the market rate shown elsewhere.
                {est.live && " On a day the CBN has no rate, CoinGecko’s is used. It counts all your pay for work this year, even what you’ve since spent. The rules come from published summaries of Nigeria’s 2026 tax law, linked as Source, not from the law’s own text."}
              </InfoNote>}
              {est?.live && <CoinGeckoCredit className="px-1" />}
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-7">
              {/* country and year */}
              <div className="enter flex flex-wrap items-center justify-between gap-3" style={{ "--i": 1 } as React.CSSProperties}>
                <p className="text-[14px] text-muted">
                  {est ? "Rules for" : "Your country:"} <b className="font-semibold text-text">{countryName}</b>
                  <Link href="/me" className="ml-2 font-medium text-text underline underline-offset-2">
                    Change
                  </Link>
                </p>
                {!demo ? <p className="text-[14px] text-muted">Tax year {data.year}</p> : <Segmented
                  label="Tax year"
                  value={year}
                  onChange={setYear}
                  options={[
                    { value: "2026", label: "2026" },
                    { value: "2025", label: "2025" },
                  ]}
                  className="w-[200px]"
                />}
              </div>

              {est ? (
                <>
                  {!est.live && <Card title="How you earn" i={1}>
                    <button
                      type="button"
                      onClick={() => setSheet("earn")}
                      className="state flex w-full items-center gap-3 rounded-[20px] bg-card px-4 py-3.5 text-left shadow-[0_0_0_1px_var(--border)]"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold">{EARNER_INFO[est.earner].label}</span>
                        <span className="block text-[13px] leading-snug text-muted">{EARNER_INFO[est.earner].line}</span>
                      </span>
                      <ChevronRight size={18} className="shrink-0 text-muted" />
                    </button>
                  </Card>}
                  {est.incomeTypes.length > 0 || est.unsorted.count > 0 ? (
                    <IncomeTypes t={est} />
                  ) : (
                    <p className="card enter p-6 text-[14px] text-muted">No income yet this year. When you’re paid, Pawket works out the tax on it here.</p>
                  )}
                  {est.incomeLocal > 0 && <Climb t={est} />}
                  {est.incomeLocal > 0 && <AddsUp t={est} />}
                  <NotIncluded t={est} />
                  <Paying t={est} onSheet={() => setSheet("csv")} remind={remind} onRemind={() => setRemind((r) => !r)} />
                </>
              ) : (
                <div className="card enter p-6" role="status">
                  <p className="text-[17px] font-semibold">No estimate for {data.year}</p>
                  <p className="mt-2 text-[14px] leading-relaxed text-muted">{data.state === "refused" ? data.reason : ""}</p>
                  <p className="mt-3 text-[14px] text-muted">Your payments are still recorded in Activity, and you can export them for an accountant there.</p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {est && !est.live && (
        <>
          <ShareSheet
            key={`share-${est.sharePercent}`}
            open={sheet === "share"}
            t={est}
            fail={fail === "share"}
            onClose={() => setSheet(null)}
            onSaved={(p) => {
              setData({ ...est, sharePercent: p });
              setSheet(null);
            }}
          />
          <EarnSheet
            key={`earn-${est.earner}`}
            open={sheet === "earn"}
            value={est.earner}
            onClose={() => setSheet(null)}
            onSaved={(e) => {
              setData({ ...est, earner: e });
              setSheet(null);
            }}
          />
          <SpreadsheetSheet open={sheet === "csv"} t={est} fail={fail === "send"} onClose={() => setSheet(null)} />
        </>
      )}
    </MoneyProvider>
  );
}
