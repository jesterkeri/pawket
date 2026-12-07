"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { LOOK, type Look } from "@/components/pockets/look";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { CardStack, type StackItem } from "@/components/ui/CardStack";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { Alert, Heart, Home as HomeIcon, Invoice } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { billDate, splitFigure } from "@/lib/format";
import { BOOK_GROUPS, getBook, mockSaveBookLimit, mockTagEntry, type BookEntry, type BookGroup, type BookPage, type HomeState } from "@/lib/mock";

/* Book (kakeibo, the household account book; Joshua 7 Dec: "book should be in money page", "so basically
   book tracks indulgences"). What the Spend pocket went on this month, in kakeibo's four groups: Needs,
   Wants (the treats), Culture and Unexpected. Bills, tax and goals have their own pockets, so they're
   not here. Each group can have a monthly limit and shows last month beside it. Payments with no group
   yet wait in "To sort", one tap each. */

const GROUPS: BookGroup[] = ["needs", "wants", "culture", "unexpected"];
const LOOKS: Record<BookGroup, Look> = {
  needs: { ...LOOK.bills, Icon: HomeIcon },
  wants: { ...LOOK.tax, Icon: Heart },
  culture: { ...LOOK.goals, Icon: Invoice },
  unexpected: { ...LOOK.spend, Icon: Alert },
};
const sum = (xs: BookEntry[]) => xs.reduce((a, e) => a + e.local, 0);
const group = (raw: string) => {
  const w = raw.replace(/[^\d]/g, "");
  return w ? Number(w).toLocaleString("en-US") : "";
};

function Hero({ d, toSort, onSort }: { d: BookPage; toSort: number; onSort: () => void }) {
  const fmt = useMoney();
  const total = sum(d.entries);
  const wants = sum(d.entries.filter((e) => e.group === "wants"));
  const fig = splitFigure(fmt.value(total));
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label={`Spent from Spend in ${d.monthLabel}`}>
      <p className="text-[15px] font-medium text-on-tux-muted">Spent from Spend in {d.monthLabel}</p>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        {total ? `Wants, the treats, came to ${fmt.short(wants)} of that.` : "Nothing yet. What you spend from Spend shows up here."}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">{d.month === "this" ? "Left in Spend" : "Payments"}</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{d.month === "this" ? fmt.short(d.spendLeftLocal) : d.entries.length}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">To sort</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{toSort ? toSort : "None"}</p>
        </div>
      </div>
      {toSort > 0 && (
        <div className="mt-5">
          <Button variant="amber" onClick={onSort}>
            Sort {toSort} {toSort === 1 ? "payment" : "payments"}
          </Button>
        </div>
      )}
    </section>
  );
}

/* payments with no group yet: one tap puts each in its group */
function ToSort({ list, onTag }: { list: BookEntry[]; onTag: (id: string, g: BookGroup) => void }) {
  const fmt = useMoney();
  if (!list.length) return null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-[3px]">
      {list.map((e, i) => (
        <div key={e.id} className={`bg-amber-soft px-4 py-3.5 text-on-amber-soft ${segRadius(i, list.length)}`}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold">{e.what}</span>
              <span className="block text-[12.5px]">{billDate(e.at)}</span>
            </span>
            <span className="num shrink-0 text-[15px] font-semibold">{fmt.short(e.local, e.usdc)}</span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label={`Put ${e.what} in a group`}>
            {GROUPS.map((g) => (
              <button key={g} type="button" onClick={() => onTag(e.id, g)} className="state h-9 rounded-full bg-card/80 px-3.5 text-[13px] font-medium text-text">
                {BOOK_GROUPS[g].name}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/* inside a group card: against the limit, against last month, the payments, and the limit itself */
function GroupBody({ d, g, entries, limit, onLimit }: { d: BookPage; g: BookGroup; entries: BookEntry[]; limit: number | null; onLimit: (v: number | null) => void }) {
  const fmt = useMoney();
  const uid = useId();
  const spent = sum(entries);
  const last = d.lastMonth[g];
  const [edit, setEdit] = useState(limit ? limit.toLocaleString("en-US") : "");
  const [busy, setBusy] = useState(false);
  const share = limit ? spent / limit : 0;
  const save = async (v: number | null) => {
    setBusy(true);
    const r = await mockSaveBookLimit(g, v);
    setBusy(false);
    onLimit(r.limit);
  };
  const diff = spent - last;
  return (
    <div className="grid gap-4">
      {limit ? (
        <div>
          <div className="h-2.5 rounded-full bg-[color-mix(in_srgb,currentColor_14%,transparent)]">
            <div className={`h-full rounded-full ${share > 1 ? "bg-[var(--error)]" : "bg-current"}`} style={{ width: `${Math.min(100, Math.max(3, share * 100))}%` }} />
          </div>
          <p className="mt-2 text-[13px]">
            {share > 1 ? (
              <b className="font-semibold">{fmt.short(spent - limit)} over your limit</b>
            ) : (
              <>
                <b className="num font-semibold">{fmt.short(limit - spent)}</b> <span className="opacity-75">left of {fmt.short(limit)}</span>
              </>
            )}
          </p>
        </div>
      ) : null}
      <p className="text-[13px] opacity-80">
        {d.monthLabelBefore}: {fmt.short(last)}.{" "}
        {d.month === "this" ? "So far this month you’re at " + fmt.short(spent) + "." : diff === 0 ? "The same as before." : `${fmt.short(Math.abs(diff))} ${diff < 0 ? "less" : "more"} than ${d.monthLabelBefore}.`}
      </p>
      {entries.length > 0 ? (
        <ul className="grid gap-[3px]">
          {entries.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 rounded-[12px] bg-[color-mix(in_srgb,currentColor_8%,transparent)] px-3 py-2 text-[13.5px]">
              <span className="min-w-0">
                <span className="block truncate font-medium">{e.what}</span>
                <span className="block text-[12px] opacity-70">{billDate(e.at)}</span>
              </span>
              <span className="num shrink-0 font-semibold">{fmt.short(e.local, e.usdc)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] opacity-75">Nothing in {BOOK_GROUPS[g].name.toLowerCase()} yet.</p>
      )}
      {d.month === "this" && (
        <div className="border-t border-current/15 pt-3">
          <label htmlFor={`${uid}-limit`} className="text-[13px] font-medium">
            Monthly limit <span className="font-normal opacity-70">(optional)</span>
          </label>
          <div className="mt-2 flex items-center gap-2">
            <div className="flex h-11 min-w-0 flex-1 items-center gap-1 rounded-full bg-[color-mix(in_srgb,currentColor_10%,transparent)] px-4">
              <span className="opacity-70">{fmt.sym}</span>
              <input
                id={`${uid}-limit`}
                inputMode="numeric"
                value={edit}
                onChange={(e) => setEdit(group(e.target.value))}
                placeholder="No limit"
                className="num min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-current placeholder:opacity-50"
              />
            </div>
            <button
              type="button"
              disabled={busy || (Number(edit.replace(/,/g, "")) || null) === limit}
              onClick={() => save(Number(edit.replace(/,/g, "")) || null)}
              className="state h-11 shrink-0 rounded-full bg-[color-mix(in_srgb,currentColor_16%,transparent)] px-4 text-[14px] font-semibold transition-opacity disabled:opacity-45"
            >
              {busy ? "Saving" : "Save"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Opening your book">
      <LoadingHero className="mt-14 h-[320px] rounded-[28px]">Opening your book</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-12 rounded-full`} />
        <div className={`${b} h-[260px]`} />
      </div>
    </div>
  );
}

export function BookPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const [month, setMonth] = useState<"this" | "last">("this");
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<BookPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sortRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    getBook({ month, state: demo ?? "ready" })
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, month, attempt]);

  const money = data ? { currency: data.currency, rate: data.rate } : { currency: "NGN" as const, rate: 1 };
  const toSort = data?.entries.filter((e) => !e.group) ?? [];

  const tag = async (id: string, g: BookGroup) => {
    if (!data) return;
    setData({ ...data, entries: data.entries.map((e) => (e.id === id ? { ...e, group: g } : e)) });
    await mockTagEntry(id, g);
  };

  const items: StackItem[] = data
    ? GROUPS.map((g) => {
        const entries = data.entries.filter((e) => e.group === g);
        const spent = sum(entries);
        const limit = data.limits[g];
        return {
          key: g,
          look: LOOKS[g],
          title: BOOK_GROUPS[g].name,
          line: BOOK_GROUPS[g].line,
          aside: <BookAside spent={spent} limit={limit} />,
          children: <GroupBody d={data} g={g} entries={entries} limit={limit} onLimit={(v) => setData({ ...data, limits: { ...data.limits, [g]: v } })} />,
        };
      })
    : [];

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
              <Peek mood="sorting" className="mt-14">
                <Hero d={data} toSort={toSort.length} onSort={() => sortRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />
              </Peek>
              <InfoNote label="How the book works">
                <span className="grid gap-2">
                  <span className="block">Only what you pay from your Spend pocket is in the book. Bills, tax and goals have their own pockets.</span>
                  <span className="block">Kakeibo sorts spending into four groups: Needs, Wants, Culture and Unexpected. Wants are the treats, the line most people watch.</span>
                  <span className="block">Tags you add after a send (“What was it for?”) fill the book for you. Anything without a group waits in To sort.</span>
                </span>
              </InfoNote>
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-7">
              <Segmented
                label="Which month"
                value={month}
                onChange={(m) => {
                  setMonth(m);
                  setData(null);
                }}
                options={[
                  { value: "this", label: "This month" },
                  { value: "last", label: "Last month" },
                ]}
                className="enter"
              />
              {toSort.length > 0 && (
                <section ref={sortRef} className="enter scroll-mt-24" style={{ "--i": 1 } as React.CSSProperties} aria-label="To sort">
                  <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">To sort</h2>
                  <ToSort list={toSort} onTag={tag} />
                </section>
              )}
              <section className="enter" style={{ "--i": 2 } as React.CSSProperties} aria-label="By group">
                <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">By group</h2>
                <CardStack key={data.month} label="Spending by group" items={items} />
              </section>
            </div>
          </div>
        )}
      </div>
    </MoneyProvider>
  );
}

function BookAside({ spent, limit }: { spent: number; limit: number | null }) {
  const fmt = useMoney();
  return (
    <span className="text-right">
      <span className="block">{fmt.short(spent)}</span>
      {limit ? <span className={`block text-[11.5px] font-medium ${spent > limit ? "" : "opacity-70"}`}>{spent > limit ? "Over the limit" : `of ${fmt.short(limit)}`}</span> : null}
    </span>
  );
}

