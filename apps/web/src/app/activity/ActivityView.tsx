"use client";

import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Peek } from "@/components/brand/Peek";
import { CatTile } from "@/components/brand/TuxedoCat";
import { Button } from "@/components/ui/Button";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { InfoNote } from "@/components/ui/InfoNote";
import { ErrorNote } from "@/components/ui/bits";
import { ArrowUpRight, ChevronRight, Download, Spark, Swap } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { Segmented } from "@/components/ui/Segmented";
import { Shape } from "@/components/ui/Shape";
import { Sheet } from "@/components/ui/Sheet";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { billDate, clock, money, splitFigure } from "@/lib/format";
import { ARRIVAL_INFO, POCKET_INFO, activityCsv, getActivity as getSampleActivity, type ActivityPage, type CurrencyCode, type HomeState, type PocketKind, type Transaction } from "@/lib/mock";
import { getActivity, getMoreActivity } from "@/lib/services/read";
import { ArrivedNote, SortSheet, inPockets } from "./Arrived";

type Dir = "all" | "in" | "out";
const POCKETS: PocketKind[] = ["bills", "tax", "goals", "buffer", "spend"];

/* pocket colour dots, matching Home's stack */
const DOT: Record<PocketKind, string> = {
  bills: "var(--pk-bills)",
  tax: "var(--pk-tax)",
  goals: "var(--pk-goals)",
  buffer: "var(--pk-buffer)",
  spend: "var(--amber)",
};

const initials = (n: string) =>
  n
    .replace(/[^\p{L}\s&]/gu, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** what a row is worth to the pocket being looked at (all of it when no pocket is chosen) */
function shareFor(t: Transaction, pocket: PocketKind | null): number {
  if (!pocket || t.direction !== "in") return t.amountUsdc;
  return t.split?.[pocket] ?? 0;
}
const touches = (t: Transaction, p: PocketKind) => (t.direction === "in" ? (t.split?.[p] ?? 0) > 0 : t.pocket === p || t.to === p);
const monthOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** A "See more" page, read ahead in the background; a failure keeps where it was to read from, to try again. */
type More = { ok: true; items: Transaction[]; next: string | null } | { ok: false; reason: string; before: string };
const MORE_FAILED = "We couldn’t load your older activity just now.";
// any failure, a dropped connection included, gets one plain sentence (never the browser's own text)
const readMore = (before: string): Promise<More> =>
  getMoreActivity(before).then(
    (r) => ({ ok: true as const, ...r }),
    () => ({ ok: false as const, reason: MORE_FAILED, before }),
  );

/* ------------------------------------------------------------------ hero */

function Summary({ d, onExport }: { d: ActivityPage; onExport: () => void }) {
  const fmt = useMoney();
  const m = d.month;
  const fig = splitFigure(fmt.value(m.keptLocal, m.keptUsdc));
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label={`${m.label} so far`}>
      <p className="text-[15px] font-medium text-on-tux-muted">Kept in {m.label} so far</p>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        {m.keptChangePercent === null
          ? "What came in, minus what went out."
          : m.keptChangePercent >= 0
            ? `You’ve kept ${m.keptChangePercent}% more than in ${m.lastMonthLabel}.`
            : `${Math.abs(m.keptChangePercent)}% less than ${m.lastMonthLabel} so far.`}
      </p>

      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Came in</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(m.inLocal, m.inUsdc)}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Went out</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(m.outLocal, m.outUsdc)}</p>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button variant="amber" icon={<Download size={19} />} onClick={onExport} disabled={!d.items.length}>
          Export for your accountant
        </Button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ rows */

function Row({ t, pocket, onOpen, first, last }: { t: Transaction; pocket: PocketKind | null; onOpen: () => void; first: boolean; last: boolean }) {
  const fmt = useMoney();
  const usdc = shareFor(t, pocket);
  const local = t.amountUsdc ? (t.localAtTime * usdc) / t.amountUsdc : 0;
  const sign = t.direction === "in" ? "+" : t.direction === "out" ? "−" : "";
  const sub = t.unsorted
    ? "Not sorted yet"
    : pocket && t.direction === "in"
      ? `Into ${POCKET_INFO[pocket].name}, ${billDate(t.at.slice(0, 10)).replace(/^\S+ /, "")}`
      : `${t.detail}, ${billDate(t.at.slice(0, 10)).replace(/^\S+ /, "")}`;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`state flex w-full items-center gap-2.5 bg-card px-3 py-3 text-left lg:gap-3 lg:px-3.5 shadow-[0_0_0_1px_var(--border)] ${first ? "rounded-t-[20px]" : "rounded-t-[6px]"} ${
        last ? "rounded-b-[20px]" : "rounded-b-[6px]"
      }`}
    >
      <span
        className={`grid size-11 shrink-0 place-items-center rounded-[14px] text-[13px] font-semibold ${
          t.direction === "in" ? "bg-lavender text-on-lavender" : t.direction === "move" ? "bg-sunken text-muted" : "bg-card text-muted shadow-[0_0_0_1px_var(--border-strong)]"
        }`}
      >
        {t.direction === "move" ? <Swap size={18} /> : initials(t.counterparty)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{t.counterparty}</span>
        <span className="block truncate text-[13px] text-muted">{sub}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className={`num block whitespace-nowrap text-[15px] font-semibold ${t.direction === "in" ? "text-good-text" : t.direction === "move" ? "text-muted" : ""}`}>
          {sign}
          {fmt.m(local, usdc)}
        </span>
        <span className="num block whitespace-nowrap text-[12.5px] text-muted">{fmt.other(local, usdc)}</span>
      </span>
      <ChevronRight size={16} className="hidden shrink-0 text-muted lg:block" />
    </button>
  );
}

/* ------------------------------------------------------------------ the transaction */

function Line({ k, v, sub }: { k: string; v: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex min-h-[50px] items-center justify-between gap-4 py-2 [&+&]:border-t [&+&]:border-text/10">
      <span className="text-[14px] text-muted">{k}</span>
      <span className="text-right text-[14px] font-medium">
        {v}
        {sub && <span className="block text-[12.5px] font-normal text-muted">{sub}</span>}
      </span>
    </div>
  );
}

function TxSheet({ t, currency, onClose, onSort }: { t: Transaction | null; currency: CurrencyCode; onClose: () => void; onSort: (t: Transaction) => void }) {
  const fmt = useMoney();
  const nowLocal = t ? t.amountUsdc * fmt.rate : 0;
  const diff = t ? nowLocal - t.localAtTime : 0;
  const title = !t ? "Transaction" : t.direction === "in" ? `From ${t.counterparty}` : t.direction === "out" ? `To ${t.counterparty}` : t.counterparty;
  return (
    <Sheet open={!!t} onClose={onClose} title={title}>
      {t && (
        <div>
          <p className="text-[13px] text-muted">
            {billDate(t.at.slice(0, 10))}, {clock(t.at)}. {t.detail}.
          </p>
          <p className={`num mt-3 text-[34px] font-light tracking-[-0.04em] ${t.direction === "in" ? "text-good-text" : ""}`}>
            {t.direction === "in" ? "+" : t.direction === "out" ? "−" : ""}
            {fmt.m(t.localAtTime, t.amountUsdc)}
          </p>
          <p className="num text-[14px] text-muted">{fmt.other(t.localAtTime, t.amountUsdc)}</p>

          <div className="mt-4 rounded-[20px] bg-sunken/70 px-4">
            {t.rateIsToday ? (
              <Line k="Worth today" v={<span className="num">{money(nowLocal, currency)}</span>} sub={`at ${money(t.rateAtTime, currency)} per USDC today: ${t.rateSource} has no price for that day`} />
            ) : (
            <>
            <Line k="Worth on the day" v={<span className="num">{money(t.localAtTime, currency)}</span>} sub={`at ${money(t.rateAtTime, currency)} per USDC, ${t.rateSource} ${clock(t.at)}`} />
            <Line
              k="Worth today"
              v={<span className="num">{money(nowLocal, currency)}</span>}
              sub={
                Math.abs(diff) < 1 ? (
                  "The same as on the day"
                ) : (
                  <span className={diff > 0 ? "text-good-text" : "text-error"}>
                    {diff > 0 ? "Up" : "Down"} {money(Math.abs(diff), currency)} since then
                  </span>
                )
              }
            />
            </>
            )}
            {t.direction === "out" && t.pocket && <Line k="Paid from" v={`Your ${POCKET_INFO[t.pocket].name} pocket`} />}
            {t.direction === "move" && t.pocket && t.to && <Line k="Moved" v={`${POCKET_INFO[t.pocket].name} to ${POCKET_INFO[t.to].name}`} sub="Inside your wallet: nothing left it" />}
            {t.wallet && <Line k={t.direction === "in" ? "Sent from" : "Sent to"} v={<span className="num">{t.wallet}</span>} />}
            <Line k="Network fee" v="Paid by Pawket" />
          </div>

          {t.unsorted && (
            <div className="mt-5 rounded-[20px] bg-amber-soft p-4 text-on-amber-soft">
              <p className="text-[14px] leading-relaxed">
                {inPockets(t) ? (
                  <>
                    <b className="font-semibold">Already split into your pockets.</b> It came straight to your address without an invoice, so tell Pawket what it was, so your income is right.
                  </>
                ) : (
                  <>
                    <b className="font-semibold">Not in your pockets yet.</b> It came straight to your address without an invoice, so Pawket waits for you to say what it was.
                  </>
                )}
              </p>
              <Button className="mt-3" size="md" onClick={() => onSort(t)}>
                What is it?
              </Button>
            </div>
          )}
          {t.sortedAs && (
            <p className="mt-5 px-1 text-[13px] text-muted">
              You said: {ARRIVAL_INFO[t.sortedAs].label.toLowerCase()}. {ARRIVAL_INFO[t.sortedAs].income ? "Counted as income." : "Not counted as income."}{" "}
              <button type="button" onClick={() => onSort(t)} className="font-medium text-text underline underline-offset-2">
                Change
              </button>
            </p>
          )}
          {t.direction === "in" && t.split && (
            <>
              <p className="mt-5 text-[12px] font-semibold text-muted">Where it went, in your funding order</p>
              <div className="mt-2 rounded-[20px] bg-sunken/70 px-4">
                {POCKETS.filter((p) => (t.split?.[p] ?? 0) > 0).map((p) => (
                  <div key={p} className="flex min-h-[48px] items-center gap-3 py-2 [&+&]:border-t [&+&]:border-text/10">
                    <span className="size-3 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]" style={{ background: DOT[p] }} />
                    <span className="flex-1 text-[14px] font-medium">{POCKET_INFO[p].name}</span>
                    <span className="num text-right text-[14px] font-medium">
                      {fmt.m((t.split![p]! * t.localAtTime) / t.amountUsdc, t.split![p]!)}
                      <span className="block text-[12.5px] font-normal text-muted">{fmt.other((t.split![p]! * t.localAtTime) / t.amountUsdc, t.split![p]!)}</span>
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="mt-5 grid gap-2">
            <a
              href={t.txUrl}
              target="_blank"
              rel="noreferrer"
              className="state inline-flex h-[52px] items-center justify-center gap-2 rounded-[26px] fill-ink text-[15px] font-medium transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[16px]"
            >
              View on Solana Explorer <ArrowUpRight size={17} />
            </a>
            {t.invoiceId && (
              <Link
                href={`/invoices#${t.invoiceId}`}
                className="state inline-flex h-[52px] items-center justify-center gap-1 rounded-[26px] bg-sunken text-[15px] font-medium transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[16px]"
              >
                See invoice {t.invoiceId} <ChevronRight size={16} />
              </Link>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ page */

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your activity">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Going through your payments</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-12 rounded-full`} />
        <div className={`${b} h-[300px]`} />
      </div>
    </div>
  );
}

/* Activity: its own page on desktop, the first tab of Money on phones. ?pocket=spend (from a
   pocket on Home) opens it filtered to that pocket. */
export function ActivityPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const fromUrl = params.get("pocket") as PocketKind | null;
  // ?month=2026-10 (a Money in bar on Home) opens Activity at that month
  const month = params.get("month");
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<ActivityPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dir, setDir] = useState<Dir>("all");
  const [pocket, setPocket] = useState<PocketKind | null>(fromUrl && POCKETS.includes(fromUrl) ? fromUrl : null);
  const [open, setOpen] = useState<Transaction | null>(null);
  const [sorting, setSorting] = useState<Transaction | null>(null);
  // the read-ahead, tagged with the load it belongs to
  const [ahead, setAhead] = useState<{ load: number; page: Promise<More> } | null>(null);
  // the newest load asked for: a read-ahead is offered only when it belongs to it (never while another month, a retry
  // or a return to an earlier month loads)
  const [latest, setLatest] = useState(0);
  const offered = ahead && ahead.load === latest ? ahead : null;
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  // which load the screen shows: a "See more" answer for an earlier one (another month, a retry) is dropped
  const load = useRef(0);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    const at = ++load.current;
    void Promise.resolve().then(() => live && setLatest(at));
    // a ?state= preview shows sample data; otherwise the signed-in account's own
    (demo ? getSampleActivity({ state: demo }) : getActivity(month ?? undefined))
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
        setMoreError(null);
        setLoadingMore(false);
        // the next page is read while this one is looked at, so "See more" shows it at once
        setAhead(!demo && d.next ? { load: at, page: readMore(d.next) } : null);
        if (month)
          setTimeout(() => {
            if (typeof document !== "undefined") document.getElementById(`m-${month}`)?.scrollIntoView({ block: "start" });
          }, 0);
        // /activity#act_19 (from a paid invoice) opens that payment
        // (an unsorted one, from the bell's "Money arrived", opens the question instead)
        const hit = d.items.find((t) => `#${t.id}` === window.location.hash);
        if (hit) (hit.unsorted ? setSorting : setOpen)(hit);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt, month]);

  const seeMore = () => {
    if (!offered || loadingMore) return;
    const at = offered.load;
    setLoadingMore(true);
    setMoreError(null);
    void offered.page.then((r) => {
      if (at !== load.current) return;
      setLoadingMore(false);
      if (!r.ok) {
        setMoreError(r.reason);
        setAhead({ load: at, page: readMore(r.before) });
        return;
      }
      setData((d) => (d ? { ...d, items: [...d.items, ...r.items.filter((t) => !d.items.some((x) => x.id === t.id))], next: r.next } : d));
      setAhead(r.next ? { load: at, page: readMore(r.next) } : null);
    });
  };

  // keep the chosen pocket in the address, so a link or a reload lands on the same view
  const choosePocket = (p: PocketKind | null) => {
    setPocket(p);
    const u = new URL(window.location.href);
    if (p) u.searchParams.set("pocket", p);
    else u.searchParams.delete("pocket");
    window.history.replaceState(null, "", u.pathname + u.search);
  };

  const retry = () => {
    setError(null);
    setData(null);
    if (demo === "error") window.history.replaceState(null, "", "/activity");
    setAttempt((a) => a + 1);
  };

  const exportCsv = () => {
    if (!data) return;
    const blob = new Blob([activityCsv(data.items, data.currency)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `pawket-activity-${data.month.label.toLowerCase()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const money = data ? { currency: data.currency, rate: data.rate.usdcToLocal } : { currency: "NGN" as const, rate: 1 };
  const shown = (data?.items ?? [])
    .filter((t) => (dir === "all" ? true : t.direction === dir))
    .filter((t) => (pocket ? touches(t, pocket) : true))
    .sort((a, b) => b.at.localeCompare(a.at));
  const months = [...new Set(shown.map((t) => monthOf(t.at)))];

  return (
    <MoneyProvider {...money}>
      <div className="mt-2">
        {error ? (
          <div className="card mx-auto max-w-[480px] p-6">
            <ErrorNote>{error} Your money is safe: this only affects what you see.</ErrorNote>
            <Button className="mt-4" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : !data ? (
          <Skeleton />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start lg:gap-6">
            <StickyColumn className="grid gap-4">
              <Peek mood="searching" className="mt-14">
                <Summary d={data} onExport={exportCsv} />
              </Peek>
              {/* the weekly look back lives one tap away (Joshua, 7 Dec: "Activity link + sidebar") */}
              <Link
                href="/digest"
                className="state enter flex items-center gap-3 rounded-[24px] bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)]"
                style={{ "--i": 1 } as React.CSSProperties}
              >
                <Shape name="clover" fill="var(--lavender)" className="size-10">
                  <span className="grid text-on-lavender">
                    <Spark size={18} />
                  </span>
                </Shape>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">Your week</span>
                  <span className="block text-[13px] leading-snug text-muted">Who paid, where it went, and what the rate did.</span>
                </span>
                <ChevronRight size={18} className="shrink-0 text-muted" />
              </Link>
              <InfoNote label="How amounts are shown">
                Each amount is what it was worth on the day, at the CoinGecko rate then. Your money stays in USDC in your own wallet.
              </InfoNote>
              <CoinGeckoCredit className="px-1" />
            </StickyColumn>

            <div className="grid min-w-0 content-start gap-5">
              <ArrivedNote items={data.items.filter((t) => t.unsorted)} onSort={setSorting} />
              {/* filters */}
              <div className="enter grid gap-3" style={{ "--i": 1 } as React.CSSProperties}>
                <Segmented
                  label="Show"
                  value={dir}
                  onChange={setDir}
                  options={[
                    { value: "all", label: "All" },
                    { value: "in", label: "Money in" },
                    { value: "out", label: "Money out" },
                  ]}
                />
                <div className="-mx-4 -my-1.5 flex gap-1.5 overflow-x-auto px-4 py-1.5 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0" role="group" aria-label="Pocket">
                  {[null, ...POCKETS].map((p) => {
                    const on = pocket === p;
                    return (
                      <button
                        key={p ?? "all"}
                        type="button"
                        aria-pressed={on}
                        onClick={() => choosePocket(p)}
                        className={`state inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium transition-[border-radius] duration-300 active:rounded-[10px] ${
                          on ? "fill-lavender" : "bg-card text-muted shadow-[0_0_0_1px_var(--border)]"
                        }`}
                      >
                        {p && <span className="size-2.5 rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)]" style={{ background: DOT[p] }} />}
                        {p ? POCKET_INFO[p].name : "All pockets"}
                      </button>
                    );
                  })}
                </div>
              </div>

              {data.items.length === 0 && !data.next ? (
                <div className="card enter flex flex-col items-center gap-3 p-8 text-center">
                  <CatTile size={48} />
                  <p className="text-[17px] font-semibold">Nothing yet</p>
                  <p className="max-w-[340px] text-[14px] text-muted">Payments from your clients and the bills you pay show up here, worth what they were on the day.</p>
                  <Link href="/invoices/new" className="mt-2 inline-flex h-[52px] items-center rounded-[26px] fill-ink px-6 text-[15px] font-medium">
                    Send your first invoice
                  </Link>
                </div>
              ) : shown.length === 0 ? (
                <p className="card px-5 py-8 text-center text-[14px] text-muted">
                  Nothing {dir === "in" ? "came in" : dir === "out" ? "went out" : "moved"}
                  {pocket ? ` through ${POCKET_INFO[pocket].name}` : ""}
                  {data.next ? " in your newest transactions. See more for older ones." : " yet."}
                </p>
              ) : (
                months.map((mo, mi) => {
                  const list = shown.filter((t) => monthOf(t.at) === mo);
                  return (
                    <section key={`${mo}-${dir}-${pocket}`} id={`m-${list[0].at.slice(0, 7)}`} className="enter scroll-mt-6" style={{ "--i": mi + 2 } as React.CSSProperties} aria-label={mo}>
                      <h2 className="mb-2.5 flex items-center gap-2 px-1 text-[22px] font-normal tracking-[-0.02em]">
                        {mo.split(" ")[0]}
                        <span className="grid h-6 min-w-6 place-items-center rounded-[8px] bg-sunken px-1.5 text-[12px] font-semibold tracking-normal text-muted">
                          {list.length}
                        </span>
                      </h2>
                      <div className="cascade grid gap-[3px]">
                        {list.map((t, i) => (
                          <Row key={t.id} t={t} pocket={pocket} first={i === 0} last={i === list.length - 1} onOpen={() => setOpen(t)} />
                        ))}
                      </div>
                    </section>
                  );
                })
              )}
              {offered && (
                <div className="grid justify-items-center gap-3">
                  {moreError && <ErrorNote>{moreError} Your money is safe: this only affects what you see.</ErrorNote>}
                  <Button variant="tonal" size="md" loading={loadingMore} onClick={seeMore}>
                    {moreError ? "Try again" : "See more"}
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <TxSheet
        currency={money.currency}
        t={open}
        onClose={() => setOpen(null)}
        onSort={(t) => {
          setOpen(null);
          setSorting(t);
        }}
      />
      <SortSheet
        t={sorting}
        preview={!!demo}
        fail={params.get("fail") === "sort"}
        onClose={() => {
          setSorting(null);
          if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }}
        onSorted={(t) => {
          setData((d) => (d ? { ...d, items: d.items.map((x) => (x.id === t.id ? t : x)) } : d));
          setSorting(null);
          setOpen(t);
        }}
      />
    </MoneyProvider>
  );
}
