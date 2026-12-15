"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { BAR, LOOK } from "@/components/pockets/look";
import { OrderContent, segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { Shape } from "@/components/ui/Shape";
import { Sheet } from "@/components/ui/Sheet";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { CheckCircle, ErrorNote } from "@/components/ui/bits";
import { ChevronRight, Lock, Pockets } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { getSplit as getSampleSplit, mockSaveFundingOrder, mockSaveSplit, POCKET_INFO, type FundedPocket, type HomeState, type PocketKind, type SplitPage } from "@/lib/mock";
import { saveFundingOrder, saveSplit } from "@/lib/services/account";
import { getSplit } from "@/lib/services/read";

/* Split (Joshua, 6 Dec: the split lives under Money, and Tax keeps its own share). Every payment is
   shared out: each pocket takes its own share, and Spend gets what's left. The order is only how the
   pockets are listed (Joshua, 7 Dec: the pockets program splits by share, never by order).
   One place to change all of it; the Tax page links here and keeps a shortcut for its own share. */

type Shares = Record<PocketKind, number>;
const STEP = 5;
const spendOf = (s: Shares, order: FundedPocket[]) => 100 - order.reduce((a, k) => a + s[k], 0);


/* the five shares as one bar: pocket colours, a 2px gap between, rounded ends */
function SplitBar({ shares, order }: { shares: Shares; order: FundedPocket[] }) {
  const kinds: PocketKind[] = [...order, "spend"];
  return (
    <div className="flex h-3.5 gap-[2px]" role="img" aria-label={kinds.map((k) => `${POCKET_INFO[k].name} ${k === "spend" ? spendOf(shares, order) : shares[k]}%`).join(", ")}>
      {kinds.map((k, i) => {
        const v = k === "spend" ? spendOf(shares, order) : shares[k];
        if (!v) return null;
        return (
          <span
            key={k}
            className={`h-full shadow-[inset_0_0_0_1px_color-mix(in_srgb,currentColor_22%,transparent)] transition-[flex-grow] duration-500 ease-[var(--spring-default)] ${i === 0 ? "rounded-l-full" : "rounded-l-[3px]"} ${i === kinds.length - 1 ? "rounded-r-full" : "rounded-r-[3px]"}`}
            style={{ flexGrow: v, flexBasis: 0, background: BAR[k] }}
          />
        );
      })}
    </div>
  );
}

function Hero({ d, onChange }: { d: SplitPage; onChange: () => void }) {
  const spend = spendOf(d.shares, d.order);
  const kinds: PocketKind[] = [...d.order, "spend"];
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Your split">
      <p className="text-[15px] font-medium text-on-tux-muted">Out of every payment</p>
      <p className="num mt-3 text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">{spend}%</p>
      <p className="mt-2 text-[13px] text-on-tux-muted">is yours to spend. The other {100 - spend}% goes to your pockets, each its own share.</p>
      <div className="mt-5">
        <SplitBar shares={d.shares} order={d.order} />
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
        {kinds.map((k) => (
          <li key={k} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)]" style={{ background: BAR[k] }} />
            <span className="flex-1 text-on-tux-muted">{POCKET_INFO[k].name}</span>
            <span className="num font-semibold">{k === "spend" ? spend : d.shares[k]}%</span>
          </li>
        ))}
      </ul>
      <div className="mt-6">
        <Button variant="amber" icon={<Pockets size={18} />} onClick={onChange}>
          Change the split
        </Button>
      </div>
    </section>
  );
}

/* Joshua 6 Dec: "what is buffer tho, let split explain these things", then "put it under the info icon":
   what each pocket is for, behind the (i) under the main card */
const FOR: Record<PocketKind, string> = {
  bills: "Rent, subscriptions and anything due on a date. Pawket keeps enough here for what’s coming, so a bill never eats into your spending money.",
  tax: "Put aside for this year’s income tax, so the bill doesn’t catch you out when it’s due.",
  goals: "Saving for things you’ve chosen, like a laptop or rent upfront. Each goal fills from here.",
  buffer: "A cushion for slow months and surprises: a client who pays late, a phone that breaks. Aim for about one month of costs.",
  spend: "Whatever’s left once the pockets have their share. This is the money that’s safe to use day to day.",
};


/* what a payment of a given size turns into, pocket by pocket */
function TryPayment({ d }: { d: SplitPage }) {
  const fmt = useMoney();
  const [amt, setAmt] = useState<"100" | "500" | "1000">("500");
  const usdc = Number(amt);
  const kinds: PocketKind[] = [...d.order, "spend"];
  const spend = spendOf(d.shares, d.order);
  // the program gives the goals only what they still need, and the rest of their share to Spend
  const goalsShare = (usdc * d.shares.goals) / 100;
  const over = goalsShare - Math.min(goalsShare, d.goalsRoomUsdc ?? goalsShare);
  return (
    <section className="enter" style={{ "--i": 2 } as React.CSSProperties} aria-label="Try a payment">
      <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">Try a payment</h2>
      <Segmented
        label="Payment size"
        value={amt}
        onChange={setAmt}
        options={[
          { value: "100", label: "100 USDC" },
          { value: "500", label: "500 USDC" },
          { value: "1000", label: "1,000 USDC" },
        ]}
      />
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-[3px]">
        {kinds.map((k, i) => {
          const L = LOOK[k];
          const pct = k === "spend" ? spend : d.shares[k];
          const part = (usdc * pct) / 100 + (k === "spend" ? over : k === "goals" ? -over : 0);
          return (
            <div key={k} className={`flex items-center gap-3 bg-card px-4 py-3 shadow-[0_0_0_1px_var(--border)] ${segRadius(i, kinds.length)}`}>
              <Shape name={L.shape} fill={`var(${L.bg})`} className="size-9">
                <span className="grid" style={{ color: `var(${L.on})` }}>
                  <L.Icon size={16} />
                </span>
              </Shape>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">{POCKET_INFO[k].name}</span>
                <span className="block text-[12.5px] text-muted">{k === "spend" ? "What’s left" : `${i + 1}${["st", "nd", "rd", "th"][Math.min(i, 3)]} to fill`}, {pct}%</span>
              </span>
              <span className="num text-right">
                <span className="block text-[15px] font-semibold">{fmt.m(part * d.rate, part)}</span>
                <span className="block text-[12px] text-muted">{fmt.other(part * d.rate, part)}</span>
              </span>
            </div>
          );
        })}
      </div>
      {over > 0 && (
        <p className="mt-2 px-1 text-[12.5px] text-muted">
          {d.goalsRoomUsdc ? "Your goals need less than their share, so the rest goes to Spend." : "You have no goal to fill, so the Goals share goes to Spend."}{" "}
          <Link href="/goals" className="underline underline-offset-2">
            See your goals
          </Link>
        </p>
      )}
    </section>
  );
}

/* the order the pockets are listed in (moved here from Me) */
function Order({ d, preview, fail, onSaved }: { d: SplitPage; preview: boolean; fail: boolean; onSaved: (o: FundedPocket[]) => void }) {
  const [draft, setDraft] = useState(d.order);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const changed = draft.join() !== d.order.join();
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = preview ? await mockSaveFundingOrder(draft, { fail }) : await saveFundingOrder(draft);
    setBusy(false);
    if (r.ok) {
      onSaved(r.order);
      setSaved(true);
    } else setErr(r.reason);
  };
  return (
    <section id="order" className="enter scroll-mt-24" style={{ "--i": 3 } as React.CSSProperties} aria-label="The order you see them in">
      <h2 className="px-1 text-[22px] font-normal tracking-[-0.02em]">The order you see them in</h2>
      <p className="mb-2.5 mt-1 px-1 text-[13.5px] leading-snug text-muted">Each pocket takes its own share of every payment, so this order doesn’t change the split. It’s how your pockets are listed. Spend always comes last.</p>
      <OrderContent
        order={draft}
        onChange={(o) => {
          setDraft(o);
          setSaved(false);
        }}
      />
      {err && (
        <div className="mt-3">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      {saved && !changed && (
        <p className="mt-3 flex items-center gap-2 px-1 text-[13.5px] font-medium" role="status">
          <CheckCircle on /> Saved. Your pockets now show in this order.
        </p>
      )}
      {changed && (
        <div className="mt-4 flex gap-2">
          <Button type="button" variant="tonal" onClick={() => setDraft(d.order)} disabled={busy}>
            Undo
          </Button>
          <Button type="button" block loading={busy} onClick={save}>
            Save the order
          </Button>
        </div>
      )}
    </section>
  );
}

function Stepper({ name, value, canUp, onDown, onUp }: { name: string; value: number; canUp: boolean; onDown: () => void; onUp: () => void }) {
  const btn = "grid size-10 place-items-center rounded-full bg-sunken text-[20px] font-medium transition-[scale,opacity] active:scale-95 disabled:opacity-35";
  return (
    <div className="flex items-center gap-2">
      <button type="button" className={btn} onClick={onDown} disabled={value <= 0} aria-label={`Less to ${name}`}>
        −
      </button>
      <span className="num w-12 text-center text-[17px] font-semibold" aria-live="polite">
        {value}%
      </span>
      <button type="button" className={btn} onClick={onUp} disabled={!canUp} aria-label={`More to ${name}`}>
        +
      </button>
    </div>
  );
}

function SplitSheet({ open, d, preview, fail, onClose, onSaved }: { open: boolean; d: SplitPage; preview: boolean; fail: boolean; onClose: () => void; onSaved: (s: Shares) => void }) {
  const [draft, setDraft] = useState(d.shares);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // closing throws away unsaved changes, so the sheet opens on the saved split next time
  const close = () => {
    setDraft(d.shares);
    setErr(null);
    onClose();
  };
  const spend = spendOf(draft, d.order);
  const changed = d.order.some((k) => draft[k] !== d.shares[k]);
  const set = (k: FundedPocket, v: number) => setDraft({ ...draft, [k]: v, spend: 0 });
  const save = async () => {
    setBusy(true);
    setErr(null);
    const next = { ...draft, spend };
    const r = preview ? await mockSaveSplit(next, { fail }) : await saveSplit(next);
    setBusy(false);
    if (r.ok) onSaved(r.shares);
    else setErr(r.reason);
  };
  return (
    <Sheet open={open} onClose={() => !busy && close()} title="Change the split">
      <p className="text-[14px] leading-relaxed text-muted">Set each pocket’s share. Spend gets whatever is left.</p>
      <div className="mt-4">
        <SplitBar shares={{ ...draft, spend }} order={d.order} />
      </div>
      <div className="mt-4 grid gap-[3px]">
        {d.order.map((k, i) => (
          <div key={k} className={`flex items-center gap-3 bg-card px-4 py-2.5 shadow-[0_0_0_1px_var(--border)] ${segRadius(i, d.order.length + 1)}`}>
            <span className="size-3 shrink-0 rounded-full shadow-[inset_0_0_0_1px_var(--border-strong)]" style={{ background: BAR[k] }} />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">{POCKET_INFO[k].name}</span>
              {k === "tax" && (
                <Link href="/tax" className="block text-[12.5px] text-muted underline underline-offset-2">
                  Is it enough? Check on Tax
                </Link>
              )}
            </span>
            <Stepper name={POCKET_INFO[k].name} value={draft[k]} canUp={spend >= STEP} onDown={() => set(k, Math.max(0, draft[k] - STEP))} onUp={() => set(k, draft[k] + STEP)} />
          </div>
        ))}
        <div className={`flex items-center gap-3 bg-sunken px-4 py-3.5 ${segRadius(d.order.length, d.order.length + 1)}`}>
          <Lock size={14} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">Spend</span>
            <span className="block text-[12.5px] text-muted">What’s left</span>
          </span>
          <span className="num w-[136px] text-center text-[17px] font-semibold">{spend}%</span>
        </div>
      </div>
      {spend < 15 && <p className="mt-3 px-1 text-[13px] font-medium text-error">Only {spend}% of each payment would be left to spend.</p>}
      <p className="mt-3 px-1 text-[12.5px] text-muted">Changes apply to the next payment. What’s already in your pockets stays.</p>
      {err && (
        <div className="mt-3">
          <ErrorNote>{err}</ErrorNote>
        </div>
      )}
      <div className="mt-5 flex gap-2">
        <Button type="button" variant="tonal" onClick={close} disabled={busy}>
          Cancel
        </Button>
        <Button type="button" block loading={busy} disabled={!changed} onClick={save}>
          Save the split
        </Button>
      </div>
    </Sheet>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your split">
      <LoadingHero className="mt-14 h-[360px] rounded-[28px]">Loading your split</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-8 w-40 rounded-full`} />
        <div className={`${b} h-[300px]`} />
      </div>
    </div>
  );
}

export function SplitPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const fail = params.get("fail");
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<SplitPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    // a ?state= preview shows sample data; otherwise the signed-in account's own
    (demo ? getSampleSplit({ state: demo }) : getSplit())
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  const money = data ? { currency: data.currency, rate: data.rate } : { currency: "NGN" as const, rate: 1 };

  return (
    <MoneyProvider {...money}>
      <div className="mt-2">
        {error ? (
          <div className="card mx-auto max-w-[480px] p-6">
            <ErrorNote>{error} Your split still applies: this only affects what you see.</ErrorNote>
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
              <Peek mood="sharing" className="mt-14">
                <Hero d={data} onChange={() => setSheet(true)} />
              </Peek>
              {note && (
                <p className="flex items-center gap-2 px-1 text-[13.5px] font-medium" role="status">
                  <CheckCircle on /> {note}
                </p>
              )}
              <InfoNote label="What each pocket is for">
                <span className="grid gap-2">
                  {([...data.order, "spend"] as PocketKind[]).map((k) => (
                    <span key={k} className="block">
                      <b className="font-semibold text-text">{POCKET_INFO[k].name}.</b> {FOR[k]}
                    </span>
                  ))}
                  <span className="block">Amounts are worked out at today’s rate, so what lands in each pocket may differ a little on the day.</span>
                </span>
              </InfoNote>
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-7">
              <TryPayment d={data} />
              <Order d={data} preview={!!demo} fail={fail === "order"} onSaved={(order) => setData({ ...data, order })} />
              <Link
                href="/tax"
                className="state enter flex items-center gap-3 rounded-[24px] bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)]"
                style={{ "--i": 4 } as React.CSSProperties}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">Is {data.shares.tax}% enough for tax?</span>
                  <span className="block text-[13px] leading-snug text-muted">The Tax page checks your share against this year’s estimate.</span>
                </span>
                <ChevronRight size={18} className="shrink-0 text-muted" />
              </Link>
            </div>
          </div>
        )}
      </div>
      {data && (
        <SplitSheet
          open={sheet}
          d={data}
          preview={!!demo}
          fail={fail === "split"}
          onClose={() => setSheet(false)}
          onSaved={(shares) => {
            setData({ ...data, shares });
            setSheet(false);
            setNote("Saved. Your next payment is split this way.");
          }}
        />
      )}
    </MoneyProvider>
  );
}
