"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { LOOK, type Look } from "@/components/pockets/look";
import { Button } from "@/components/ui/Button";
import { CardStack, type StackItem } from "@/components/ui/CardStack";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Segmented } from "@/components/ui/Segmented";
import { Soon } from "@/components/ui/Soon";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { CreditCard, Debt as DebtIcon, Person, Plus } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { isOn } from "@/lib/features";
import { billDate } from "@/lib/format";
import { debtPlan, getDebts, type Debt, type DebtsPage, type HomeState } from "@/lib/mock";

/* Debts (FRONTEND_SCOPE "Debt management", LOCKED for the hackathon): what you owe, a plan to clear it
   a bit at a time, the debt-free date, and what paying a little more would change. The plan works on
   sample numbers so the idea shows; adding or paying a debt stays off until the feature unlocks. */

const LOOKS: Look[] = [LOOK.bills, LOOK.tax, LOOK.goals, LOOK.spend];
const ICON: Record<Debt["kind"], Look["Icon"]> = { loan: DebtIcon, instalments: CreditCard, person: Person };

function Hero({ d, extra, first }: { d: DebtsPage; extra: number; first: "cost" | "small" }) {
  const fmt = useMoney();
  const on = isOn("debts");
  const left = d.debts.reduce((a, x) => a + x.leftLocal, 0);
  const paid = d.debts.reduce((a, x) => a + (x.totalLocal - x.leftLocal), 0);
  const plan = debtPlan(d.debts, extra, first, d.today);
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Debt-free by" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-medium text-on-tux-muted">{d.debts.length ? "Debt-free by" : "Debts"}</p>
        {!on && <Soon dark />}
      </div>
      <p className="mt-3 text-[clamp(2.2rem,10vw,3rem)] font-light leading-none tracking-[-0.045em]">{d.debts.length ? billDate(plan.date) : "Nothing owed"}</p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        {d.debts.length
          ? `${fmt.short(left)} left across ${d.debts.length} debts, about ${plan.months} months at this pace.`
          : "Add what you owe, to a lender or a friend, and Pawket plans how to clear it."}
      </p>
      {d.debts.length > 0 && (
        <div className="mt-5 grid grid-cols-2 gap-2">
          <div className="frost rounded-[18px] px-4 py-3">
            <p className="text-[12px] text-on-tux-muted">Still owed</p>
            <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(left)}</p>
          </div>
          <div className="frost rounded-[18px] px-4 py-3">
            <p className="text-[12px] text-on-tux-muted">Paid off so far</p>
            <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(paid)}</p>
          </div>
        </div>
      )}
      <div className="mt-5">
        <Button variant="amber" icon={<Plus size={18} />} disabled={!on}>
          Add a debt
        </Button>
      </div>
    </section>
  );
}

/* inside a debt card: how far along, what it costs, when it's next due */
function DebtBody({ x }: { x: Debt }) {
  const fmt = useMoney();
  const done = (x.totalLocal - x.leftLocal) / x.totalLocal;
  return (
    <div className="grid gap-3">
      <div>
        <div className="h-2.5 rounded-full bg-[color-mix(in_srgb,currentColor_14%,transparent)]">
          <div className="h-full rounded-full bg-current" style={{ width: `${Math.max(3, done * 100)}%` }} />
        </div>
        <p className="mt-2 text-[13px]">
          <b className="num font-semibold">{fmt.short(x.totalLocal - x.leftLocal)}</b> <span className="opacity-75">paid of {fmt.short(x.totalLocal)}</span>
        </p>
      </div>
      <ul className="grid gap-1 text-[13.5px]">
        {[
          ["Owed to", x.to],
          ["Each month", fmt.short(x.monthlyLocal)],
          ["Interest", x.monthlyRate ? `${(x.monthlyRate * 100).toFixed(1)}% a month on what’s left` : "None"],
          ["Next due", x.nextDue ? billDate(x.nextDue) : "No date set"],
        ].map(([k, v]) => (
          <li key={k} className="flex justify-between gap-3">
            <span className="opacity-70">{k}</span>
            <span className="num text-right font-medium">{v}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* pay a bit more each month, and in which order: the debt-free date and interest, before and after */
function Faster({ d, extra, setExtra, first, setFirst }: { d: DebtsPage; extra: number; setExtra: (v: number) => void; first: "cost" | "small"; setFirst: (v: "cost" | "small") => void }) {
  const fmt = useMoney();
  const base = debtPlan(d.debts, 0, first, d.today);
  const now = debtPlan(d.debts, extra, first, d.today);
  const sooner = base.months - now.months;
  const saved = base.interestLocal - now.interestLocal;
  return (
    <section className="card p-5 lg:p-6" aria-label="Clear it faster">
      <h2 className="text-[17px] font-semibold">Clear it faster</h2>
      <p className="mt-0.5 text-[13px] text-muted">Put a little more toward your debts each month.</p>
      <Segmented
        className="mt-4"
        label="Extra each month"
        value={String(extra) as "0" | "20000" | "50000" | "100000"}
        onChange={(v) => setExtra(Number(v))}
        options={[
          { value: "0", label: "No extra" },
          { value: "20000", label: "+₦20k" },
          { value: "50000", label: "+₦50k" },
          { value: "100000", label: "+₦100k" },
        ]}
      />
      <p className="mt-4 text-[13px] font-medium text-muted">Which one first?</p>
      <Segmented
        className="mt-2"
        label="Which one first"
        value={first}
        onChange={setFirst}
        options={[
          { value: "cost", label: "Costs most" },
          { value: "small", label: "Smallest" },
        ]}
      />
      <p className="mt-2 px-1 text-[12.5px] text-muted">
        {first === "cost" ? "Clearing the one with interest first saves the most money." : "Clearing the smallest first gets one off your list sooner, which keeps you going."}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-[18px] bg-sunken px-4 py-3">
          <p className="text-[12px] text-muted">Debt-free</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{billDate(now.date)}</p>
          <p className="text-[11.5px] text-muted">{sooner > 0 ? `${sooner} ${sooner === 1 ? "month" : "months"} sooner` : "As planned"}</p>
        </div>
        <div className="rounded-[18px] bg-sunken px-4 py-3">
          <p className="text-[12px] text-muted">Interest you pay</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(now.interestLocal)}</p>
          <p className="text-[11.5px] text-muted">{saved > 0 ? `${fmt.short(saved)} less` : "At this pace"}</p>
        </div>
      </div>
    </section>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your debts">
      <LoadingHero className="mt-14 h-[320px] rounded-[28px]">Adding up what you owe</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-[220px]`} />
        <div className={`${b} h-[260px]`} />
      </div>
    </div>
  );
}

export function DebtsPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<DebtsPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extra, setExtra] = useState(0);
  const [first, setFirst] = useState<"cost" | "small">("cost");
  const on = isOn("debts");

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    getDebts({ state: demo ?? "ready" })
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  const money = data ? { currency: data.currency, rate: data.rate } : { currency: "NGN" as const, rate: 1 };
  const items: StackItem[] =
    data?.debts.map((x, i) => ({
      key: x.id,
      look: { ...LOOKS[i % LOOKS.length], Icon: ICON[x.kind] },
      title: x.name,
      line: x.monthlyRate ? `${(x.monthlyRate * 100).toFixed(1)}% a month interest` : x.kind === "person" ? "No interest, no fixed date" : "No interest",
      aside: <DebtAside x={x} />,
      children: <DebtBody x={x} />,
    })) ?? [];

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
              <Peek mood="freeing" className="mt-14">
                <Hero d={data} extra={extra} first={first} />
              </Peek>
              <InfoNote label="How the plan works">
                <span className="grid gap-2">
                  <span className="block">Each debt gets its usual monthly payment. When one is cleared, what you paid on it moves to the next, so the rest go faster.</span>
                  <span className="block">Any extra goes to one debt first: the one that costs most in interest, or the smallest one.</span>
                  <span className="block">When this opens, Debts becomes a pocket that fills from each payment after Bills and Tax. Pawket never lends money.</span>
                </span>
              </InfoNote>
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-7">
              {!on && (
                <p className="enter rounded-[20px] bg-[color-mix(in_srgb,var(--lavender)_30%,var(--card))] px-4 py-3 text-[14px] leading-relaxed" role="status">
                  <b className="font-semibold">Debts is coming soon.</b> These are sample numbers, to show how it will work.
                </p>
              )}
              {data.debts.length > 0 && (
                <section className="enter" style={{ "--i": 1 } as React.CSSProperties} aria-label="What you owe">
                  <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">What you owe</h2>
                  <CardStack label="Your debts" items={items} />
                </section>
              )}
              {data.debts.length > 0 && <Faster d={data} extra={extra} setExtra={setExtra} first={first} setFirst={setFirst} />}
            </div>
          </div>
        )}
      </div>
    </MoneyProvider>
  );
}

function DebtAside({ x }: { x: Debt }) {
  const fmt = useMoney();
  return (
    <span className="text-right">
      <span className="block">{fmt.short(x.leftLocal)}</span>
      <span className="block text-[11.5px] font-medium opacity-70">left</span>
    </span>
  );
}
