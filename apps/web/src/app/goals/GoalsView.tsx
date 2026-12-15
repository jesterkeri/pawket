"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { CatTile } from "@/components/brand/TuxedoCat";
import { Button } from "@/components/ui/Button";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { CoinGeckoCredit } from "@/components/ui/CoinGeckoCredit";
import { InfoNote } from "@/components/ui/InfoNote";
import { ErrorNote } from "@/components/ui/bits";
import { Check, ChevronRight, Gift, Heart, Home, Laptop, Lock, Plane, Plus, Spark } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { Shape, type ShapeName } from "@/components/ui/Shape";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { billDate, currencyPlural, money, splitFigure } from "@/lib/format";
import { getGoals as getSampleGoals, type Goal, type GoalIcon, type GoalsPage, type HomeState } from "@/lib/mock";
import { getGoals } from "@/lib/services/read";
import { GoalDetailSheet, GoalFormSheet, MoveGoalSheet } from "./GoalSheets";

/* each goal's picture: an M3 shape behind a line icon */
export const GOAL_LOOK: Record<GoalIcon, { Icon: typeof Laptop; shape: ShapeName; fill: string; ink: string }> = {
  laptop: { Icon: Laptop, shape: "cookie", fill: "var(--lavender)", ink: "var(--on-lavender)" },
  gift: { Icon: Gift, shape: "flower", fill: "var(--amber)", ink: "#0b0b0c" },
  plane: { Icon: Plane, shape: "clover", fill: "var(--ink)", ink: "var(--on-ink)" },
  home: { Icon: Home, shape: "sunny", fill: "var(--pk-bills)", ink: "#ffffff" },
  heart: { Icon: Heart, shape: "burst", fill: "var(--lavender)", ink: "var(--on-lavender)" },
  spark: { Icon: Spark, shape: "sunny", fill: "var(--amber)", ink: "#0b0b0c" },
};

/** "By 28 Feb, 12 weeks left" */
export function dueText(g: Goal) {
  const day = (iso: string) => billDate(iso).replace(/^\S+ /, "");
  if (g.unnamed) return "Edit it to add its name and date";
  if (g.status === "reached") return g.reachedAt ? `Reached ${day(g.reachedAt)}` : `For ${day(g.dueDate)}`;
  if (g.dueDate < new Date().toISOString().slice(0, 10)) return `Was due ${day(g.dueDate)}`;
  const w = g.weeksLeft;
  const left = w < 1 ? "this week" : w < 9 ? `${w} ${w === 1 ? "week" : "weeks"} left` : `${Math.round(w / 4.35)} months left`;
  return `By ${day(g.dueDate)}, ${left}`;
}

export function GoalStatus({ g }: { g: Goal }) {
  const fmt = useMoney();
  if (g.status === "reached")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--good)_14%,transparent)] px-2.5 py-0.5 text-[12px] font-semibold text-good-text">
        <Check size={12} /> Reached
      </span>
    );
  if (g.status === "behind")
    return <span className="num rounded-full bg-error-soft px-2.5 py-0.5 text-[12px] font-semibold text-error">Behind {fmt.short(g.behindByLocal ?? 0)}</span>;
  return <span className="rounded-full bg-[color-mix(in_srgb,var(--good)_14%,transparent)] px-2.5 py-0.5 text-[12px] font-semibold text-good-text">On track</span>;
}

function GoalCard({ g, onOpen }: { g: Goal; onOpen: () => void }) {
  const fmt = useMoney();
  const L = GOAL_LOOK[g.icon];
  const share = g.targetLocal ? g.coveredLocal / g.targetLocal : 0;
  return (
    <button type="button" onClick={onOpen} className="state group w-full rounded-[24px] bg-card p-4 text-left shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-5">
      <span className="flex items-center gap-3">
        <Shape name={L.shape} fill={L.fill} className="size-11">
          <span className="grid" style={{ color: L.ink }}>
            <L.Icon size={20} />
          </span>
        </Shape>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-semibold">{g.name}</span>
          <span className="block truncate text-[13px] text-muted">
            {g.locked && (
              <span className="mr-1 inline-flex items-center gap-1 font-medium text-text">
                <Lock size={12} /> Locked vault,
              </span>
            )}
            {dueText(g)}
          </span>
        </span>
        <GoalStatus g={g} />
      </span>
      <span className="mt-4 flex items-baseline justify-between gap-3">
        <span className="num min-w-0 truncate">
          <span className="text-[22px] font-medium tracking-[-0.03em]">{fmt.m(g.coveredLocal, g.coveredUsdc)}</span>
          <span className="ml-1.5 text-[13px] text-muted">of {fmt.short(g.targetLocal)}</span>
        </span>
        <span className="num shrink-0 text-[13px] font-semibold text-muted">{Math.min(100, Math.round(share * 100))}%</span>
      </span>
      {/* the wavy progress line lives in the opened goal only (Joshua, 6 Dec) */}
      <span className="mt-2 flex items-center justify-between gap-3 text-[13px] text-muted">
        <span className="num">{g.weeksLeft >= 4 ? `${fmt.short(g.monthlyLocal)} a month gets you there on time` : `${fmt.short(g.shortfallLocal)} still to save`}</span>
        <ChevronRight size={16} className="shrink-0" />
      </span>
    </button>
  );
}

function Summary({ d, goals, onAdd }: { d: GoalsPage; goals: Goal[]; onAdd: () => void }) {
  const fmt = useMoney();
  const still = goals.reduce((a, g) => a + g.shortfallLocal, 0);
  const monthly = goals.reduce((a, g) => a + g.monthlyLocal, 0);
  const fig = splitFigure(fmt.value(d.savedLocal, d.savedUsdc));
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Saved for your goals">
      <p className="text-[15px] font-medium text-on-tux-muted">Saved for your goals</p>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        In your Goals pocket. {d.shareToSpend ? `${d.sharePercent}% of every payment is for goals: with none to fill, it goes to Spend.` : `${d.sharePercent}% of every payment goes here, to your oldest goal first.`}
      </p>

      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Still to save</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(still)}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Each month</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(monthly)}</p>
        </div>
      </div>

      {/* one main action on the card (Joshua, 6 Dec: a second button wrapping under the first is a design mistake) */}
      <div className="mt-5">
        <Button variant="amber" icon={<Plus size={20} />} onClick={onAdd}>
          Add a goal
        </Button>
      </div>
    </section>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your goals">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Adding up your goals</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-8 w-40 rounded-full`} />
        <div className={`${b} h-[176px]`} />
        <div className={`${b} h-[176px]`} />
      </div>
    </div>
  );
}

/* The what-if simulator, as its own tile under the Goals card (important features sit outside the main
   card). It opens in Can I afford this?, where the simulator lives. */
function WhatIfTile({ monthly }: { monthly: number }) {
  const fmt = useMoney();
  return (
    <Link
      href="/afford?whatif=save-more"
      className="state enter flex items-center gap-4 rounded-[24px] bg-card p-4 shadow-[0_0_0_1px_var(--border),var(--shadow-card)] lg:p-5"
      style={{ "--i": 1 } as React.CSSProperties}
    >
      <Shape name="sunny" fill="var(--lavender)" className="size-11 shrink-0">
        <span className="grid text-on-lavender">
          <Spark size={20} />
        </span>
      </Shape>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold">What if I save more?</span>
        <span className="num block text-[13px] leading-snug text-muted">See how adding to your {fmt.short(monthly)} a month moves every date.</span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-muted" />
    </Link>
  );
}

/* Goals: its own page on desktop, the Goals tab of Money on phones. */
export function GoalsPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const fail = params.get("fail");
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<GoalsPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Goal | null>(null);
  const [form, setForm] = useState<{ open: boolean; goal: Goal | null }>(() => ({ open: params.get("add") === "1", goal: null }));
  const [move, setMove] = useState<{ goal: Goal | null; preset?: number; out?: boolean }>({ goal: null });
  const [cheer, setCheer] = useState(false);

  // ?add=1 (from the + menu) opens the form once
  useEffect(() => {
    if (params.get("add") === "1") {
      const u = new URL(window.location.href);
      u.searchParams.delete("add");
      window.history.replaceState(null, "", u.pathname + u.search + u.hash);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    (demo ? getSampleGoals({ state: demo }) : getGoals())
      .then((d) => {
        if (!live) return;
        setData(d);
        // /goals#goal_laptop (from the bell or Can I afford this?) opens that goal
        const hit = d.goals.find((g) => `#${g.id}` === window.location.hash);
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
    if (demo === "error") window.history.replaceState(null, "", "/goals");
    setAttempt((a) => a + 1);
  };

  const money_ = data ? { currency: data.currency, rate: data.rate.usdcToLocal } : { currency: "NGN" as const, rate: 1 };
  const goals = data?.goals ?? [];
  const reached = data?.reached ?? [];
  const alerted = goals.find((g) => g.rateAlert);
  // any change moves Spend and what the share fills, so the page is read again (what is on screen stays till then)
  const reload = () => setAttempt((a) => a + 1);
  const celebrate = () => {
    setCheer(true);
    setTimeout(() => setCheer(false), 4000);
  };

  return (
    <MoneyProvider {...money_}>
      <div className="mt-2">
        {error ? (
          <div className="card mx-auto max-w-[480px] p-6">
            <ErrorNote>{error} Your savings are safe: this only affects what you see.</ErrorNote>
            <Button className="mt-4" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : !data ? (
          <Skeleton />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start lg:gap-6">
            <StickyColumn className="grid gap-4">
              <Peek mood={cheer ? "hooray" : "saving"} className="mt-14">
                <Summary d={data} goals={goals} onAdd={() => setForm({ open: true, goal: null })} />
              </Peek>
              {goals.length > 0 && <WhatIfTile monthly={goals.reduce((a, g) => a + g.monthlyLocal, 0)} />}
              <InfoNote label="How goals are counted">
                {data.currency === "USD"
                  ? "Goals are saved as USDC, in your own pockets. Only you can move the money."
                  : `Goals are saved as USDC and shown in ${currencyPlural(data.currency)} at today’s rate, so what they’re worth moves with it. 1 USDC is ${money(data.rate.usdcToLocal, data.currency)} today.`}
              </InfoNote>
              {data.currency !== "USD" && <CoinGeckoCredit label="Today’s rate from" className="px-1" />}
            </StickyColumn>

            <div className="grid min-w-0 gap-6">
              {alerted?.rateAlert && <RateNote g={alerted} onCatchUp={() => setMove({ goal: alerted, preset: alerted.behindByLocal })} />}

              {goals.length + reached.length === 0 ? (
                <div className="card enter flex flex-col items-center gap-3 p-8 text-center">
                  <CatTile size={48} />
                  <p className="text-[17px] font-semibold">No goals yet</p>
                  <p className="max-w-[340px] text-[14px] text-muted">
                    A laptop, a trip, your rent for next year. Set a price and a date, and Pawket saves for it from every payment.
                  </p>
                  <Button className="mt-2" icon={<Plus size={20} />} onClick={() => setForm({ open: true, goal: null })}>
                    Add your first goal
                  </Button>
                </div>
              ) : goals.length === 0 ? null : (
                <section className="enter" style={{ "--i": 2 } as React.CSSProperties} aria-label="Saving now">
                  <div className="mb-2.5 flex items-baseline justify-between gap-3 px-1">
                    <h2 className="flex items-center gap-2 text-[22px] font-normal tracking-[-0.02em]">
                      Saving now
                      <span className="grid h-6 min-w-6 place-items-center rounded-[8px] bg-sunken px-1.5 text-[12px] font-semibold tracking-normal text-muted">
                        {goals.length}
                      </span>
                    </h2>
                    <span className="text-[13px] text-muted">Soonest first</span>
                  </div>
                  <div className="cascade grid gap-3">
                    {[...goals]
                      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
                      .map((g) => (
                        <GoalCard key={g.id} g={g} onOpen={() => setOpen(g)} />
                      ))}
                  </div>
                </section>
              )}

              {reached.length > 0 && (
                <section className="enter" style={{ "--i": 3 } as React.CSSProperties} aria-label="Reached">
                  <h2 className="mb-2.5 flex items-center gap-2 px-1 text-[22px] font-normal tracking-[-0.02em]">
                    Reached
                    <span className="grid h-6 min-w-6 place-items-center rounded-[8px] bg-sunken px-1.5 text-[12px] font-semibold tracking-normal text-muted">
                      {reached.length}
                    </span>
                  </h2>
                  <div className="grid gap-[3px]">
                    {reached.map((g, i) => (
                      <ReachedRow key={g.id} g={g} first={i === 0} last={i === reached.length - 1} onOpen={() => setOpen(g)} />
                    ))}
                  </div>
                  <p className="mt-2 px-1 text-[12.5px] text-muted">The money stays in the goal until you move it to Spend.</p>
                </section>
              )}
            </div>
          </div>
        )}
      </div>

      <GoalDetailSheet
        goal={open}
        sample={!!demo}
        failDelete={fail === "delete"}
        onClose={() => setOpen(null)}
        onMove={(g, out) => {
          setOpen(null);
          setMove({ goal: g, out });
        }}
        onEdit={(g) => {
          setOpen(null);
          setForm({ open: true, goal: g });
        }}
        onDeleted={() => {
          reload();
          setOpen(null);
        }}
      />
      <MoveGoalSheet
        goal={move.goal}
        out={!!move.out}
        preset={move.preset}
        spend={{ local: data?.spendLocal ?? 0, usdc: data?.spendUsdc ?? 0 }}
        sample={!!demo}
        fail={fail === "move"}
        onClose={() => setMove({ goal: null })}
        onMoved={() => {
          if (!move.out) celebrate();
          reload();
          setMove({ goal: null });
        }}
      />
      <GoalFormSheet
        // a price is turned into USDC, so not before the rate and the currency are known
        open={form.open && !!data}
        goal={form.goal}
        currency={money_.currency}
        sample={!!demo}
        fail={fail === "save"}
        onClose={() => setForm({ open: false, goal: null })}
        onSaved={() => {
          reload();
          setForm({ open: false, goal: null });
        }}
      />
    </MoneyProvider>
  );
}

function RateNote({ g, onCatchUp }: { g: Goal; onCatchUp: () => void }) {
  const fmt = useMoney();
  const a = g.rateAlert!;
  return (
    <div className="enter rounded-[20px] bg-amber-soft p-4 text-on-amber-soft" style={{ "--i": 1 } as React.CSSProperties} role="status">
      <p className="text-[14px] leading-relaxed">
        <b className="font-semibold">
          The naira got stronger, so your {g.name.toLowerCase()} savings are worth {fmt.short(a.lostLocal)} less.
        </b>{" "}
        It went from ₦{a.fromRate.toLocaleString("en-US", { minimumFractionDigits: 2 })} to ₦{a.toRate.toLocaleString("en-US", { minimumFractionDigits: 2 })} per USDC
        since {billDate(a.since)}.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="md" onClick={onCatchUp}>
          Catch up from Spend
        </Button>
        <span className="text-[13px]">or Pawket spreads it over the months left.</span>
      </div>
    </div>
  );
}

function ReachedRow({ g, first, last, onOpen }: { g: Goal; first: boolean; last: boolean; onOpen: () => void }) {
  const fmt = useMoney();
  const L = GOAL_LOOK[g.icon];
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`state flex w-full items-center gap-3 bg-card text-left px-3.5 py-3 shadow-[0_0_0_1px_var(--border)] ${first ? "rounded-t-[20px]" : "rounded-t-[6px]"} ${
        last ? "rounded-b-[20px]" : "rounded-b-[6px]"
      }`}
    >
      <Shape name={L.shape} fill="var(--sunken)" className="size-10">
        <span className="grid text-muted">
          <L.Icon size={18} />
        </span>
      </Shape>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{g.name}</span>
        <span className="block truncate text-[13px] text-muted">{dueText(g)}</span>
      </span>
      <span className="num text-[15px] font-semibold">{fmt.short(g.targetLocal)}</span>
    </button>
  );
}
