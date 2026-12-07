"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { LOOK } from "@/components/pockets/look";
import { Button } from "@/components/ui/Button";
import { CardStack, type StackItem } from "@/components/ui/CardStack";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Soon } from "@/components/ui/Soon";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { Activity, Calendar, Lock, Shield, Wallet } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { isOn } from "@/lib/features";
import { billDate } from "@/lib/format";
import { getCard, type CardPage, type HomeState } from "@/lib/mock";

/* The Pawket card (FRONTEND_SCOPE "Debit card", LOCKED for the hackathon). Bills and subscriptions
   charge the card and the money comes out of the Bills pocket; everyday spending comes out of Spend; Tax
   and Goals are never touched. A licensed partner issues the card and turns USDC into the card's
   currency at the moment you pay. Pawket never holds the money. Sample numbers; actions are off. */

function Hero({ d }: { d: CardPage }) {
  const fmt = useMoney();
  const on = isOn("card");
  const left = Math.max(0, d.monthlyLimitLocal - d.spentThisMonthLocal);
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Your card">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-medium text-on-tux-muted">Your card</p>
        {!on && <Soon dark />}
      </div>
      {/* the card itself */}
      <div className="relative mx-auto mt-4 aspect-[1.586] w-full max-w-[340px] overflow-hidden rounded-[20px] bg-[linear-gradient(135deg,#3a3b42,#16161a_55%,#0b0b0c)] p-5 shadow-[0_18px_36px_-18px_rgb(0_0_0/0.7),inset_0_0_0_1px_rgb(255_255_255/0.1)]" aria-hidden>
        <span className="absolute left-5 top-5 h-[26px] w-[36px] rounded-[6px] bg-[linear-gradient(135deg,#ffd34d,var(--amber))]" />
        <span className="absolute right-5 top-5 text-[17px] font-semibold tracking-[-0.01em] text-white/90">Pawket</span>
        <span className="num absolute bottom-12 left-5 text-[17px] tracking-[0.2em] text-white/85">•••• •••• •••• {d.last4}</span>
        <span className="absolute bottom-5 left-5 text-[12px] font-medium uppercase text-white/60">{d.name}</span>
        <span className="absolute bottom-5 right-5 text-[12px] font-medium text-white/60">Debit</span>
        <span className="absolute -bottom-10 -right-10 size-36 rounded-full border-[14px] border-white/[0.04]" />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Spent this month</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(d.spentThisMonthLocal)}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Left of your limit</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(left)}</p>
        </div>
      </div>
      <div className="mt-5">
        <Button variant="amber" icon={<Lock size={18} />} disabled={!on}>
          Show card details
        </Button>
      </div>
    </section>
  );
}

function Switch({ on, label, disabled }: { on: boolean; label: string; disabled: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-60 ${on ? "bg-current" : "bg-[color-mix(in_srgb,currentColor_25%,transparent)]"}`}
    >
      <span className={`absolute left-0 top-1 size-6 rounded-full bg-white shadow-sm transition-[translate] duration-300 ${on ? "translate-x-[24px]" : "translate-x-1"}`} />
    </button>
  );
}

function Skeleton() {
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading your card">
      <LoadingHero className="mt-14 h-[420px] rounded-[28px]">Getting your card</LoadingHero>
      <div className="shimmer h-[260px] rounded-[24px]" />
    </div>
  );
}

export function CardPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<CardPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const on = isOn("card");

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    getCard({ state: demo ?? "ready" })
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
              <Peek mood="tapping" className="mt-14">
                <Hero d={data} />
              </Peek>
              <InfoNote label="How the card works">
                <span className="grid gap-2">
                  <span className="block">A licensed partner issues the card. When you pay, it changes the USDC in the right pocket into the card’s currency at that moment, and shows the rate and any fee.</span>
                  <span className="block">Bills and subscriptions come out of Bills; everything else out of Spend. Tax and Goals are never touched, and Pawket never holds your money.</span>
                </span>
              </InfoNote>
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-7">
              {!on && (
                <p className="enter rounded-[20px] bg-[color-mix(in_srgb,var(--lavender)_30%,var(--card))] px-4 py-3 text-[14px] leading-relaxed" role="status">
                  <b className="font-semibold">The Pawket card is coming soon.</b> These are sample numbers, to show how it will work.
                </p>
              )}
              <section className="enter" style={{ "--i": 1 } as React.CSSProperties} aria-label="About your card">
                <CardStack label="About your card" items={stack(data, on)} />
              </section>
            </div>
          </div>
        )}
      </div>
    </MoneyProvider>
  );
}

function stack(d: CardPage, on: boolean): StackItem[] {
  return [
    {
      key: "subs",
      look: { ...LOOK.bills, Icon: Calendar },
      title: "Pays itself",
      line: "Bills and subscriptions, straight from Bills",
      aside: `${d.subscriptions.length} on the card`,
      children: <Subs d={d} />,
    },
    {
      key: "from",
      look: { ...LOOK.tax, Icon: Wallet },
      title: "Where the money comes from",
      line: "Bills first, then Spend",
      children: (
        <ul className="grid gap-[3px] text-[13.5px]">
          {[
            ["Bills and subscriptions", "From Bills"],
            ["Shops, rides, eating out", "From Spend"],
            ["Tax and Goals", "Never touched"],
          ].map(([k, v]) => (
            <li key={k} className="flex items-center justify-between gap-3 rounded-[12px] bg-[color-mix(in_srgb,currentColor_8%,transparent)] px-3 py-2.5">
              <span>{k}</span>
              <b className="font-semibold">{v}</b>
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: "controls",
      look: { ...LOOK.goals, Icon: Shield },
      title: "Controls",
      line: "Freeze it, online payments, a monthly limit",
      aside: d.frozen ? "Frozen" : "On",
      children: <Controls d={d} on={on} />,
    },
    {
      key: "recent",
      look: { ...LOOK.spend, Icon: Activity },
      title: "Recent on the card",
      line: "Where each one came from",
      aside: `${d.recent.length} this month`,
      children: <Recent d={d} />,
    },
  ];
}

function Subs({ d }: { d: CardPage }) {
  const fmt = useMoney();
  return (
    <ul className="grid gap-[3px]">
      {d.subscriptions.map((s) => (
        <li key={s.id} className="flex items-center justify-between gap-3 rounded-[12px] bg-[color-mix(in_srgb,currentColor_8%,transparent)] px-3 py-2.5 text-[13.5px]">
          <span className="min-w-0">
            <span className="block truncate font-medium">{s.name}</span>
            <span className="block text-[12px] opacity-70">Next {billDate(s.next)}</span>
          </span>
          <span className="num shrink-0 font-semibold">{fmt.price(s.amount, s.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

function Controls({ d, on }: { d: CardPage; on: boolean }) {
  const fmt = useMoney();
  return (
    <div className="grid gap-3 text-[14px]">
      {[
        ["Freeze the card", "Stops every payment until you unfreeze it", d.frozen],
        ["Online payments", "Shops and subscriptions on the web", d.online],
      ].map(([k, line, v]) => (
        <div key={String(k)} className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{k}</span>
            <span className="block text-[12.5px] opacity-70">{line}</span>
          </span>
          <Switch on={Boolean(v)} label={String(k)} disabled={!on} />
        </div>
      ))}
      <div className="flex items-center justify-between gap-3 border-t border-current/15 pt-3">
        <span>
          <span className="block font-medium">Monthly limit</span>
          <span className="block text-[12.5px] opacity-70">For everyday spending from Spend</span>
        </span>
        <b className="num font-semibold">{fmt.short(d.monthlyLimitLocal)}</b>
      </div>
    </div>
  );
}

function Recent({ d }: { d: CardPage }) {
  const fmt = useMoney();
  return (
    <ul className="grid gap-[3px]">
      {d.recent.map((c) => (
        <li key={c.id} className="flex items-center justify-between gap-3 rounded-[12px] bg-[color-mix(in_srgb,currentColor_8%,transparent)] px-3 py-2.5 text-[13.5px]">
          <span className="min-w-0">
            <span className="block truncate font-medium">{c.what}</span>
            <span className="block text-[12px] opacity-70">
              {billDate(c.at)}, from {c.from === "bills" ? "Bills" : "Spend"}
            </span>
          </span>
          <span className="num shrink-0 text-right">
            <span className="block font-semibold">{fmt.short(c.local)}</span>
            {c.currency === "USD" && <span className="block text-[11.5px] opacity-70">${c.amount}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
