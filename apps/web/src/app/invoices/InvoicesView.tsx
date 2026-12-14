"use client";

import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { CatTile } from "@/components/brand/TuxedoCat";
import { MilestoneFeature } from "@/components/features/MilestoneFeature";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { todayStr } from "@/components/ui/DatePicker";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { ErrorNote } from "@/components/ui/bits";
import { Bell, Check, Plus } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { billDate, splitFigure } from "@/lib/format";
import { getInvoices as getSampleInvoices, mockSendReminder, type ExpectedPayment, type HomeState, type Invoice, type InvoicesPage } from "@/lib/mock";
import { getInvoices } from "@/lib/services/invoices";
import { InvoiceSheet } from "./InvoiceSheet";
import { ClientMark, StatusPill, plural, statusText } from "./parts";

/* ------------------------------------------------------------------ hero */

/** What the header says with nothing waiting: true of drafts, of no invoices, and of paid ones. */
function idle(all: Invoice[]): string {
  const drafts = all.filter((i) => i.status === "draft").length;
  if (drafts) return `Nothing waiting. ${plural(drafts, "draft")} not sent yet.`;
  if (all.length && all.every((i) => i.status === "paid")) return "Nothing waiting. Every invoice is paid.";
  return all.length ? "Nothing waiting." : "No invoices yet.";
}

function Hero({ d, open }: { d: InvoicesPage; open: Invoice[] }) {
  const fmt = useMoney();
  const late = open.filter((i) => i.status === "overdue");
  const sumLocal = open.reduce((a, i) => a + i.totalLocal, 0);
  const sumUsdc = open.reduce((a, i) => a + i.quoteUsdc, 0);
  const fig = splitFigure(fmt.value(sumLocal, sumUsdc));
  const month = d.month;
  // the chain does not record when an invoice was paid: without a date for each, count every paid one, and say so
  const dated = d.invoices.every((i) => i.status !== "paid" || !!i.paidAt);
  const paid = d.invoices.filter((i) => i.status === "paid" && (!dated || i.paidAt!.startsWith(month)));
  const paidLocal = paid.reduce((a, i) => a + (i.receivedLocal ?? i.totalLocal), 0);
  const paidUsdc = paid.reduce((a, i) => a + i.quoteUsdc, 0);
  const still = d.expected.filter((e) => e.status !== "received");
  const monthName = new Date(`${month}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "long" });
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Waiting to be paid">
      <p className="text-[15px] font-medium text-on-tux-muted">Waiting to be paid</p>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        {open.length === 0 ? idle(d.invoices) : `${plural(open.length, "invoice")}${late.length ? `, ${late.length} late` : ""}.`}
      </p>

      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">{dated ? `Paid in ${monthName}` : "Paid so far"}</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(paidLocal, paidUsdc)}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Still expected</p>
          <p className="num mt-0.5 text-[17px] font-semibold">
            {fmt.short(
              still.reduce((a, e) => a + e.amountLocal, 0),
              still.reduce((a, e) => a + e.amountUsdc, 0),
            )}
          </p>
        </div>
      </div>

      {/* one main action on the card; reminders live with the late invoice (Joshua, 6 Dec: a grey second
          button that wraps under the first is a design mistake) */}
      <div className="mt-5">
        <Link
          href="/invoices/new"
          className="state inline-flex h-[52px] items-center gap-2 rounded-[26px] fill-amber px-6 text-[15px] font-medium transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[16px]"
        >
          <Plus size={20} /> New invoice
        </Link>
      </div>
    </section>
  );
}

/* Late invoices: a note above the list with the one thing to do about them. */
function LateNote({ late, preview, onRemind, reminded, busy, err }: { late: Invoice[]; preview: boolean; onRemind: () => void; reminded: boolean; busy: boolean; err: string | null }) {
  const fmt = useMoney();
  if (!late.length) return null;
  const one = late[0];
  const last = late.map((i) => i.lastReminderAt).filter(Boolean).sort().pop();
  return (
    <div className="enter rounded-[20px] bg-amber-soft p-4 text-on-amber-soft" role="status">
      <p className="text-[14px] leading-relaxed">
        <b className="font-semibold">
          {late.length === 1 ? `${one.client.name} is ${statusText(one)} with ${fmt.price(one.total, one.currency)}.` : `${late.length} invoices are late.`}
        </b>{" "}
        {!preview
          ? late.length === 1
            ? "Copy its pay link and send it to them again."
            : "Copy their pay links and send them again."
          : reminded
            ? "Reminder sent just now."
            : last
              ? `Last reminder ${billDate(last.slice(0, 10))}.`
              : "No reminder sent yet."}
      </p>
      {/* Pawket sends no reminders yet: the button is a preview only */}
      {preview && (
      <div className="mt-3">
        <Button size="md" icon={reminded ? <Check size={15} /> : <Bell size={16} />} loading={busy} disabled={reminded} onClick={onRemind}>
          {reminded ? "Reminder sent" : late.length === 1 ? `Remind ${one.client.name}` : "Remind them all"}
        </Button>
      </div>
      )}
      {err && (
        <div className="mt-3">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------- expected income calendar */

const EXP_LOOK: Record<ExpectedPayment["status"], { dot: string; label: string; pill: string }> = {
  received: {
    dot: "bg-good",
    label: "Received",
    pill: "bg-[color-mix(in_srgb,var(--good)_14%,transparent)] text-good-text",
  },
  invoiced: {
    dot: "bg-section",
    label: "Invoiced",
    pill: "bg-[color-mix(in_srgb,var(--lavender)_40%,transparent)] text-text",
  },
  expected: {
    dot: "bg-amber",
    label: "Expected",
    pill: "bg-amber-soft text-on-amber-soft",
  },
};

/* Regular clients' payments this month, on a small calendar (FRONTEND_SCOPE: expected income calendar).
   Pawket learns the pattern from past payments; it is a guide, not a promise. */
function ExpectedMonth({ d, onOpen }: { d: InvoicesPage; onOpen: (id: string) => void }) {
  const fmt = useMoney();
  const [y, m] = d.month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // weeks start on Monday
  const today = todayStr();
  const byDay = new Map<number, ExpectedPayment[]>();
  d.expected.forEach((e) => {
    const k = +e.day.slice(8, 10);
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  });
  const total = d.expected.reduce((a, e) => a + e.amountLocal, 0);
  const totalU = d.expected.reduce((a, e) => a + e.amountUsdc, 0);
  const inNow = d.expected.filter((e) => e.status === "received");
  const monthName = first.toLocaleDateString("en-GB", {
    month: "long",
    timeZone: "UTC",
  });

  return (
    <section className="enter" style={{ "--i": 1 } as React.CSSProperties} aria-labelledby="exp-h">
      <div className="mb-2.5 flex items-baseline justify-between gap-3 px-1">
        <h2 id="exp-h" className="text-[22px] font-normal tracking-[-0.02em]">
          Expected in {monthName}
        </h2>
        <span className="num text-[13px] text-muted">{fmt.short(total, totalU)} in all</span>
      </div>
      <div className="rounded-[24px] bg-card p-4 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-5">
        <div className="grid grid-cols-7 gap-y-1 text-center" role="grid" aria-label={`${monthName} payments`}>
          {["M", "T", "W", "T", "F", "S", "S"].map((w, i) => (
            <span key={i} className="pb-1 text-[11.5px] font-semibold text-muted" aria-hidden>
              {w}
            </span>
          ))}
          {Array.from({ length: lead }, (_, i) => (
            <span key={`l${i}`} />
          ))}
          {Array.from({ length: days }, (_, i) => {
            const n = i + 1;
            const iso = `${d.month}-${String(n).padStart(2, "0")}`;
            const hits = byDay.get(n) ?? [];
            const isToday = iso === today;
            const past = iso < today;
            return (
              <span key={n} className="grid place-items-center" role="gridcell">
                {hits.length ? (
                  <button
                    type="button"
                    onClick={() => onOpen(hits[0].id)}
                    aria-label={`${billDate(iso)}: ${hits.map((h) => `${h.client}, ${EXP_LOOK[h.status].label.toLowerCase()}`).join("; ")}`}
                    className={`state relative grid size-9 place-items-center rounded-full text-[13.5px] font-semibold ${isToday ? "shadow-[0_0_0_2px_var(--ink)]" : ""} bg-sunken`}
                  >
                    {n}
                    <span className="absolute bottom-[3px] flex gap-0.5">
                      {hits.map((h) => (
                        <span key={h.id} className={`size-[5px] rounded-full ${EXP_LOOK[h.status].dot}`} />
                      ))}
                    </span>
                  </button>
                ) : (
                  <span
                    className={`grid size-9 place-items-center rounded-full text-[13.5px] ${isToday ? "font-semibold shadow-[0_0_0_2px_var(--ink)]" : past ? "text-faint" : "text-muted"}`}
                  >
                    {n}
                  </span>
                )}
              </span>
            );
          })}
        </div>

        <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-[3px]">
          {d.expected.map((e, i) => (
            <li key={e.id} id={e.id} className={`flex scroll-mt-28 items-center gap-3 bg-sunken/70 px-3.5 py-2.5 ${segRadius(i, d.expected.length)}`}>
              <span className="w-[42px] shrink-0 text-center">
                <span className="block text-[17px] font-semibold leading-none">{+e.day.slice(8, 10)}</span>
                <span className="block text-[11px] text-muted">{billDate(e.day).slice(0, 3)}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-medium">{e.client}</span>
                <span className="block truncate text-[12.5px] text-muted">{e.basis}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="num block text-[14.5px] font-semibold">{fmt.short(e.amountLocal, e.amountUsdc)}</span>
                <span className={`mt-0.5 inline-block rounded-full px-2 py-px text-[11px] font-semibold ${EXP_LOOK[e.status].pill}`}>
                  {EXP_LOOK[e.status].label}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 px-1 text-[12.5px] text-muted">
          {inNow.length} of {d.expected.length} in so far. {d.expected.some((e) => e.status === "expected")
            ? "Expected payments are Pawket’s guess from your clients’ past payments, not a promise."
            : "Expected payments are your invoices due this month, not a promise."}
        </p>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ lists */

function InvoiceRow({ inv, i, n, onOpen }: { inv: Invoice; i: number; n: number; onOpen: () => void }) {
  const fmt = useMoney();
  const done = inv.status === "paid" || inv.status === "cancelled";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`state flex w-full items-center gap-3 bg-card px-3.5 py-3 text-left shadow-[0_0_0_1px_var(--border)] ${segRadius(i, n)}`}
    >
      <ClientMark name={inv.client.name} muted={done} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{inv.client.name}</span>
        <span className="block truncate text-[13px] text-muted">
          {inv.number ?? inv.id}, {inv.lineItems[0].label}
          {inv.lineItems.length > 1 ? ` and ${inv.lineItems.length - 1} more` : ""}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="num block text-[15px] font-semibold">{fmt.price(inv.total, inv.currency)}</span>
        <span className="mt-0.5 block">
          <StatusPill inv={inv} />
        </span>
      </span>
    </button>
  );
}

function Section({
  title,
  count,
  note,
  list,
  i,
  onOpen,
}: {
  title: string;
  count?: boolean;
  note?: string;
  list: Invoice[];
  i: number;
  onOpen: (inv: Invoice) => void;
}) {
  if (!list.length) return null;
  return (
    <section className="enter" style={{ "--i": i } as React.CSSProperties} aria-label={title}>
      <div className="mb-2.5 flex items-baseline justify-between gap-3 px-1">
        <h2 className="flex items-center gap-2 text-[22px] font-normal tracking-[-0.02em]">
          {title}
          {count && (
            <span className="grid h-6 min-w-6 place-items-center rounded-[8px] bg-sunken px-1.5 text-[12px] font-semibold tracking-normal text-muted">
              {list.length}
            </span>
          )}
        </h2>
        {note && <span className="text-[13px] text-muted">{note}</span>}
      </div>
      <div className="cascade grid grid-cols-[minmax(0,1fr)] gap-[3px]">
        {list.map((inv, k) => (
          <InvoiceRow key={inv.id} inv={inv} i={k} n={list.length} onOpen={() => onOpen(inv)} />
        ))}
      </div>
    </section>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your invoices">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Gathering your invoices</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-8 w-52 rounded-full`} />
        <div className={`${b} h-[300px]`} />
        <div className={`${b} mt-3 h-8 w-32 rounded-full`} />
        <div className={`${b} h-[150px]`} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export function InvoicesPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const fail = params.get("fail");
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<InvoicesPage | null>(null);
  const [list, setList] = useState<Invoice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Invoice | null>(null);
  const [reminding, setReminding] = useState(false);
  const [reminded, setReminded] = useState(false);
  const [remindErr, setRemindErr] = useState<string | null>(null);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    // a ?state= preview shows sample data; otherwise the signed-in account's own
    (demo ? getSampleInvoices({ state: demo }) : getInvoices())
      .then((d) => {
        if (!live) return;
        setData(d);
        setList(d.invoices);
        // /invoices#INV-0012 (from Activity or the bell) opens that invoice
        // Activity links to an invoice by its number (#INV-0007); older links use its id
        const hit = d.invoices.find((i) => `#${i.id}` === window.location.hash || (!!i.number && `#${i.number}` === window.location.hash));
        if (hit) setOpen(hit);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  const retry = () => {
    setError(null);
    setData(null);
    if (demo === "error") window.history.replaceState(null, "", "/invoices");
    setAttempt((a) => a + 1);
  };

  const update = (inv: Invoice) => {
    setList((l) => l.map((x) => (x.id === inv.id ? inv : x)));
    setOpen((o) => (o?.id === inv.id ? inv : o));
  };

  const remindLate = async () => {
    setReminding(true);
    setRemindErr(null);
    const late = list.filter((i) => i.status === "overdue");
    const rs = await Promise.all(late.map((i) => mockSendReminder(i.id, { fail: fail === "remind" })));
    setReminding(false);
    const bad = rs.find((r) => !r.ok);
    if (bad && !bad.ok) return setRemindErr(bad.reason);
    late.forEach((i, k) => {
      const r = rs[k];
      if (r.ok) update({ ...i, lastReminderAt: r.at });
    });
    setReminded(true);
  };

  const money = data ? { currency: data.currency, rate: data.rate.usdcToLocal } : { currency: "NGN" as const, rate: 1 };
  const waiting = list
    .filter((i) => i.status === "waiting" || i.status === "overdue")
    .sort((a, b) => (a.status === "overdue" ? -1 : 0) - (b.status === "overdue" ? -1 : 0) || a.dueDate.localeCompare(b.dueDate));
  const drafts = list.filter((i) => i.status === "draft");
  const paid = list
    .filter((i) => i.status === "paid" || i.status === "cancelled")
    .sort((a, b) => (b.paidAt ?? b.issuedAt).localeCompare(a.paidAt ?? a.issuedAt));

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
              <Peek mood="writing" className="mt-14">
                <Hero d={data} open={waiting} />
              </Peek>
              <MilestoneFeature />
              <InfoNote label="How invoices are paid">
                Each invoice gets a pay link, a QR code and a Blink for X. Your client pays in USDC; Pawket covers the network fee and it lands in
                your wallet as USDC, already split into your pockets.
              </InfoNote>
              <CoinGeckoCredit className="px-1" />
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-7">
              {list.length === 0 ? (
                <div className="card enter flex flex-col items-center gap-3 p-8 text-center">
                  <CatTile size={48} />
                  <p className="text-[17px] font-semibold">No invoices yet</p>
                  <p className="max-w-[340px] text-[14px] text-muted">
                    Add what you did and what it costs. Pawket makes a pay link your client can pay from anywhere.
                  </p>
                  <Link
                    href="/invoices/new"
                    className="state mt-2 inline-flex h-[52px] items-center gap-2 rounded-[26px] fill-ink px-6 text-[15px] font-medium"
                  >
                    <Plus size={20} /> Create your first invoice
                  </Link>
                </div>
              ) : (
                <>
                  <LateNote late={waiting.filter((i) => i.status === "overdue")} preview={!!demo} onRemind={remindLate} reminded={reminded} busy={reminding} err={remindErr} />
                  <Section title="Waiting" count list={waiting} i={1} note="Late first" onOpen={setOpen} />
                  {data.expected.length > 0 && (
                    <ExpectedMonth
                      d={data}
                      onOpen={(id) =>
                        document.getElementById(id)?.scrollIntoView({
                          behavior: "smooth",
                          block: "center",
                        })
                      }
                    />
                  )}
                  <Section title="Drafts" count list={drafts} i={3} onOpen={setOpen} />
                  <Section title="Paid" list={paid} i={4} note="Newest first" onOpen={setOpen} />
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <InvoiceSheet
        inv={open}
        preview={!!demo}
        fail={fail}
        onClose={() => {
          setOpen(null);
          if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }}
        onChange={update}
      />
    </MoneyProvider>
  );
}
