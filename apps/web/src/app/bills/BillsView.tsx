"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { CatTile } from "@/components/brand/TuxedoCat";
import { Button } from "@/components/ui/Button";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import { InfoNote } from "@/components/ui/InfoNote";
import { CardFeature } from "@/components/features/CardFeature";
import { MoneyProvider, useMoney, type MoneyFmt } from "@/components/ui/money";
import { ErrorNote, Note } from "@/components/ui/bits";
import { ChevronRight, CreditCard, Plus } from "@/components/ui/icons";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { billDate, money, splitFigure } from "@/lib/format";
import { getBills as getSampleBills, type Bill, type BillsPage, type HomeState } from "@/lib/mock";
import { getBills } from "@/lib/services/read";
import { BillDetailSheet, BillFormSheet } from "./BillSheets";

const GROUPS: { key: string; title: string; test: (b: Bill) => boolean; note?: string }[] = [
  { key: "monthly", title: "Monthly bills", test: (b) => b.repeat === "monthly" && b.kind !== "subscription" },
  {
    key: "subs",
    title: "Subscriptions",
    test: (b) => b.repeat === "monthly" && b.kind === "subscription",
    note: "Dollar subscriptions are held in USDC, so the exchange rate can’t leave you short.",
  },
  { key: "yearly", title: "Yearly", test: (b) => b.repeat === "yearly", note: "Yearly bills are set aside a month at a time, so they never land all at once." },
  { key: "oneoff", title: "One-off", test: (b) => b.repeat === "one-off" },
];

const initials = (n: string) =>
  n
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/* covered / short by X / due soon / paid, as one short chip */
export function StatusChip({ b }: { b: Bill }) {
  const fmt = useMoney();
  if (b.status === "paid") return <span className="rounded-full bg-sunken px-2.5 py-0.5 text-[12px] font-semibold text-muted">Paid</span>;
  if (b.status === "short")
    return (
      <span className="num rounded-full bg-error-soft px-2.5 py-0.5 text-[12px] font-semibold text-error">
        Short {fmt.short(b.shortByLocal ?? 0)}
      </span>
    );
  if ((b.daysUntil ?? 0) < 0) return <span className="rounded-full bg-amber-soft px-2.5 py-0.5 text-[12px] font-semibold text-on-amber-soft">Overdue</span>;
  if ((b.daysUntil ?? 99) <= 3)
    return (
      <span className="rounded-full bg-amber-soft px-2.5 py-0.5 text-[12px] font-semibold text-on-amber-soft">
        {b.daysUntil === 0 ? "Today" : `In ${b.daysUntil} ${b.daysUntil === 1 ? "day" : "days"}`}
      </span>
    );
  return <span className="rounded-full bg-[color-mix(in_srgb,var(--good)_14%,transparent)] px-2.5 py-0.5 text-[12px] font-semibold text-good-text">Covered</span>;
}

export function dueLine(b: Bill, fmt: MoneyFmt) {
  if (b.status === "paid") return b.repeat === "one-off" ? "Paid" : `Paid. Next one ${billDate(b.dueDate)}`;
  if (b.repeat === "yearly" && b.monthlyShareLocal && (b.daysUntil ?? 0) > 31)
    return `Due ${billDate(b.dueDate)}, ${fmt.short(b.monthlyShareLocal)} a month`;
  return `${b.kind === "subscription" ? "Renews" : "Due"} ${billDate(b.dueDate)}`;
}

function Row({ b, onOpen, first, last }: { b: Bill; onOpen: () => void; first: boolean; last: boolean }) {
  const fmt = useMoney();
  const up = b.priceChange && b.status !== "paid";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`state flex w-full items-center gap-3 bg-card px-3.5 py-3 text-left shadow-[0_0_0_1px_var(--border)] ${first ? "rounded-t-[20px]" : "rounded-t-[6px]"} ${
        last ? "rounded-b-[20px]" : "rounded-b-[6px]"
      }`}
    >
      <span
        className={`grid size-11 shrink-0 place-items-center rounded-[14px] text-[13px] font-semibold ${
          b.kind === "subscription" ? "bg-lavender text-on-lavender" : "bg-sunken text-muted"
        }`}
      >
        {initials(b.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[15px] font-semibold">{b.name}</span>
          {b.payWithCard && <CreditCard size={15} className="shrink-0 text-muted" aria-label="Paid with the Pawket card" />}
        </span>
        <span className="block truncate text-[13px] text-muted">{dueLine(b, fmt)}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className="num text-[15px] font-semibold">{fmt.price(b.amount, b.currency)}</span>
        <span className="flex items-center gap-1">
          {up && (
            <span className="num rounded-full bg-amber px-2 py-0.5 text-[12px] font-semibold text-on-amber">
              Up {fmt.price(b.priceChange!.to - b.priceChange!.from, b.currency)}
            </span>
          )}
          <StatusChip b={b} />
        </span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-muted" />
    </button>
  );
}

function Summary({ d, onAdd }: { d: BillsPage; onAdd: () => void }) {
  const fmt = useMoney();
  const fig = splitFigure(fmt.value(d.setAsideLocal, d.setAsideUsdc));
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Set aside for bills">
      <p className="text-[15px] font-medium text-on-tux-muted">Set aside for bills</p>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">In your Bills pocket.{d.sharePercent === undefined ? "" : ` ${d.sharePercent}% of every payment goes there.`}</p>

      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Due by the end of the month</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.m(d.dueThisMonthLocal)}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">{d.shortLocal > 0 ? "Still short" : "Short"}</p>
          <p className={`num mt-0.5 text-[17px] font-semibold ${d.shortLocal > 0 ? "text-amber" : ""}`}>
            {d.shortLocal > 0 ? fmt.m(d.shortLocal) : "Nothing"}
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button variant="amber" icon={<Plus size={20} />} onClick={onAdd}>
          Add a bill
        </Button>
      </div>
    </section>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your bills">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Adding up your bills</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-8 w-40 rounded-full`} />
        <div className={`${b} h-[220px]`} />
        <div className={`${b} h-[220px]`} />
      </div>
    </div>
  );
}

/* Bills: its own page on desktop, the Bills tab of Money on phones. */
export function BillsPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const failSave = params.get("fail") === "save";
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<BillsPage | null>(null);
  const [bills, setBills] = useState<Bill[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Bill | null>(null);
  // ?add=1 (from the + menu) opens the add-a-bill sheet straight away
  const [form, setForm] = useState<{ open: boolean; bill: Bill | null }>(() => ({ open: params.get("add") === "1", bill: null }));

  useEffect(() => {
    if (params.get("add") === "1") {
      const u = new URL(window.location.href);
      u.searchParams.delete("add");
      window.history.replaceState(null, "", u.pathname + u.search);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    (demo ? getSampleBills({ state: demo }) : getBills())
      .then((d) => {
        if (!live) return;
        setData(d);
        setBills(d.bills);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  const retry = () => {
    setError(null);
    setData(null);
    if (demo === "error") window.history.replaceState(null, "", "/bills");
    setAttempt((a) => a + 1);
  };

  // a bill paid once and done is listed last
  const sorted = [...bills].sort((a, b) => Number(a.status === "paid") - Number(b.status === "paid") || (a.daysUntil ?? 0) - (b.daysUntil ?? 0));
  const risen = bills.filter((b) => b.priceChange && b.status !== "paid");

  const money_ = data ? { currency: data.currency, rate: data.rate.usdcToLocal } : { currency: "NGN" as const, rate: 1 };
  const fmt = useMoney(money_);
  // any change moves what the pocket covers of the others, so the page is read again (what is on screen stays till then)
  const reload = () => setAttempt((a) => a + 1);

  return (
    <MoneyProvider {...money_}>
    <div>
      <div className="mt-2">
        {error ? (
          <div className="card mx-auto max-w-[480px] p-6">
            <ErrorNote>{error} Nothing about your bills has changed.</ErrorNote>
            <Button className="mt-4" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : !data ? (
          <Skeleton />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start lg:gap-6">
            <StickyColumn className="grid gap-4">
              <Peek mood="checking" className="mt-14">
                <Summary d={data} onAdd={() => setForm({ open: true, bill: null })} />
              </Peek>
              <div className="enter" style={{ "--i": 1 } as React.CSSProperties}>
                <CardFeature />
              </div>
              <InfoNote label="How bills work">
                Pawket doesn’t pay bills for you. It keeps the money ready in your Bills pocket, and counts it against the bills you marked “Fill first”, then the soonest due.
                {data.currency !== "USD" && ` 1 USDC is ${money(data.rate.usdcToLocal, data.currency)} today.`}
              </InfoNote>
              {data.currency !== "USD" && <CoinGeckoCredit label="Today’s rate from" className="px-1" />}
            </StickyColumn>

            <div className="grid min-w-0 gap-6">
              {risen.length > 0 && (
                <div className="enter" style={{ "--i": 1 } as React.CSSProperties}>
                  <Note>
                    <b className="font-semibold">
                      {risen[0].name} went up from {fmt.price(risen[0].priceChange!.from, risen[0].currency)} to{" "}
                      {fmt.price(risen[0].priceChange!.to, risen[0].currency)} a {risen[0].repeat === "yearly" ? "year" : "month"}.
                    </b>{" "}
                    Pawket now sets aside the new price.
                  </Note>
                </div>
              )}

              {bills.length === 0 ? (
                <div className="card enter flex flex-col items-center gap-3 p-8 text-center">
                  <CatTile size={48} />
                  <p className="text-[17px] font-semibold">No bills yet</p>
                  <p className="max-w-[340px] text-[14px] text-muted">Add rent, subscriptions and yearly bills, and Pawket covers them before anything reaches Spend.</p>
                  <Button className="mt-2" icon={<Plus size={20} />} onClick={() => setForm({ open: true, bill: null })}>
                    Add your first bill
                  </Button>
                </div>
              ) : (
                GROUPS.map((g, gi) => {
                  const list = sorted.filter(g.test);
                  if (!list.length) return null;
                  const monthly = list.reduce(
                    (a, b) => a + (b.repeat === "yearly" ? (b.monthlyShareLocal ?? 0) : (b.amountLocal ?? (b.currency === "USD" ? b.amount * data.rate.usdcToLocal : b.amount))),
                    0,
                  );
                  return (
                    <section key={g.key} className="enter" style={{ "--i": gi + 2 } as React.CSSProperties} aria-label={g.title}>
                      <div className="mb-2.5 flex items-baseline justify-between gap-3 px-1">
                        <h2 className="flex items-center gap-2 text-[22px] font-normal tracking-[-0.02em]">
                          {g.title}
                          <span className="grid h-6 min-w-6 place-items-center rounded-[8px] bg-sunken px-1.5 text-[12px] font-semibold tracking-normal text-muted">
                            {list.length}
                          </span>
                        </h2>
                        <span className="num text-[13px] text-muted">
                          {fmt.short(Math.round(monthly * 100) / 100)}
                          {g.key === "oneoff" ? " in all" : " a month"}
                        </span>
                      </div>
                      <div className="grid gap-[3px]">
                        {list.map((b, i) => (
                          <Row key={b.id} b={b} first={i === 0} last={i === list.length - 1} onOpen={() => setOpen(b)} />
                        ))}
                      </div>
                      {g.note && <p className="mt-2 px-1 text-[12.5px] text-muted">{g.note}</p>}
                    </section>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      <BillDetailSheet
        bill={open}
        onClose={() => setOpen(null)}
        sample={!!demo}
        onPaid={() => {
          reload();
          setOpen(null);
        }}
        onEdit={(b) => {
          setOpen(null);
          setForm({ open: true, bill: b });
        }}
      />
      <BillFormSheet
        open={form.open}
        bill={form.bill}
        fail={failSave}
        sample={!!demo}
        currency={money_.currency}
        onClose={() => setForm({ open: false, bill: null })}
        onSaved={() => {
          reload();
          setForm({ open: false, bill: null });
        }}
      />
    </div>
    </MoneyProvider>
  );
}
