"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Peek } from "@/components/brand/Peek";
import { segRadius } from "@/components/pockets/OrderList";
import { Button } from "@/components/ui/Button";
import { InfoNote } from "@/components/ui/InfoNote";
import { LoadingHero } from "@/components/ui/LoadingHero";
import { Soon } from "@/components/ui/Soon";
import { StickyColumn } from "@/components/ui/StickyColumn";
import { ErrorNote } from "@/components/ui/bits";
import { Lock, TrendUp } from "@/components/ui/icons";
import { MoneyProvider, useMoney } from "@/components/ui/money";
import { isOn } from "@/lib/features";
import { billDate, splitFigure } from "@/lib/format";
import { getYield, type HomeState, type YieldPage, type YieldSource } from "@/lib/mock";

/* Yield (Joshua, 6 Dec: "a 4th tab in money", "just yield since we only deal with usdc"). Opt-in,
   per goal or pocket: the user's own wallet lends that USDC to a Solana lending protocol and it earns
   the protocol's variable rate. Pawket shows the live rate and the risks, never holds or pools the
   money, gives no advice, and one tap brings it back. Locked for the hackathon (sample numbers). */

const monthly = (usdc: number, apy: number) => (usdc * apy) / 100 / 12;

function Hero({ d }: { d: YieldPage }) {
  const fmt = useMoney();
  const earning = d.sources.filter((s) => s.earning);
  const lentUsdc = earning.reduce((a, s) => a + s.savedUsdc, 0);
  const lentLocal = earning.reduce((a, s) => a + s.savedLocal, 0);
  const earnedUsdc = d.sources.reduce((a, s) => a + s.earnedUsdc, 0);
  const fig = splitFigure(fmt.value(lentLocal, lentUsdc));
  const perMonth = monthly(lentUsdc, d.apy);
  return (
    <section className="hero rounded-[28px] p-6 lg:p-7" aria-label="Earning now">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-medium text-on-tux-muted">Earning now</p>
        {!isOn("yield") && <Soon dark />}
      </div>
      <p className="num mt-3 whitespace-nowrap text-[clamp(2.4rem,11vw,3.25rem)] font-light leading-none tracking-[-0.05em]">
        {fmt.sym}
        {fig.whole}
        <span className="align-top text-[0.42em] text-on-tux-muted">.{fig.cents}</span>
      </p>
      <p className="mt-2 text-[13px] text-on-tux-muted">
        {earning.length ? `From ${earning.length} of your savings, at ${d.apy}% a year today.` : "Nothing is earning yet. Pick which savings can."}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">Earned so far</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(earnedUsdc * fmt.rate, earnedUsdc)}</p>
        </div>
        <div className="frost rounded-[18px] px-4 py-3">
          <p className="text-[12px] text-on-tux-muted">About a month</p>
          <p className="num mt-0.5 text-[17px] font-semibold">{fmt.short(perMonth * fmt.rate, perMonth)}</p>
        </div>
      </div>
      <div className="mt-5">
        <Button variant="amber" icon={<TrendUp size={18} />} disabled={!isOn("yield")}>
          Choose what earns
        </Button>
      </div>
    </section>
  );
}

function Rate({ d }: { d: YieldPage }) {
  return (
    <section aria-label="The rate" className="rounded-[28px] bg-card p-5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)]">
      <p className="text-[13px] font-semibold text-muted">The rate</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-[18px] bg-sunken px-4 py-3">
          <p className="text-[12px] text-muted">Today</p>
          <p className="num mt-0.5 text-[22px] font-semibold">{d.apy}%</p>
          <p className="text-[11.5px] text-muted">a year, changes daily</p>
        </div>
        <div className="rounded-[18px] bg-sunken px-4 py-3">
          <p className="text-[12px] text-muted">Last 30 days</p>
          <p className="num mt-0.5 text-[22px] font-semibold">{d.apy30}%</p>
          <p className="text-[11.5px] text-muted">on average</p>
        </div>
      </div>
      <ul className="mt-4 grid gap-1.5 text-[13.5px] leading-snug text-muted">
        <li>Your own wallet lends the USDC to a Solana lending protocol. Pawket never holds it.</li>
        <li>The rate goes up and down with demand. It isn’t fixed or promised.</li>
        <li>Lending has risk: the protocol could be hacked or paused, and getting money back can wait if everything is borrowed.</li>
      </ul>
    </section>
  );
}

function SourceRow({ s, i, n, apy }: { s: YieldSource; i: number; n: number; apy: number }) {
  const fmt = useMoney();
  const m = monthly(s.savedUsdc, apy);
  return (
    <div className={`flex items-center gap-3 bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)] ${segRadius(i, n)}`}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{s.name}</span>
        <span className="num block truncate text-[13px] text-muted">
          {s.vaultUntil
            ? `Locked vault until ${billDate(s.vaultUntil)}, so it can’t earn`
            : `${fmt.short(s.savedLocal, s.savedUsdc)} saved, ${s.earning ? "earning" : "could earn"} about ${fmt.short(m * fmt.rate, m)} a month`}
        </span>
      </span>
      {s.vaultUntil ? (
        <Lock size={16} className="mr-2 shrink-0 text-muted" />
      ) : (
      <button
        type="button"
        role="switch"
        aria-checked={s.earning}
        aria-label={`Earn on ${s.name}`}
        disabled={!isOn("yield")}
        className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-60 ${s.earning ? "bg-ink" : "bg-border-strong"}`}
      >
        <span className={`absolute left-0 top-1 size-6 rounded-full bg-card transition-[translate] duration-300 ease-[var(--spring-fast)] ${s.earning ? "translate-x-[24px]" : "translate-x-1"}`} />
      </button>
      )}
    </div>
  );
}

function Skeleton() {
  const b = "shimmer rounded-[24px]";
  return (
    <div className="mt-2 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]" aria-busy="true" aria-label="Loading yield">
      <LoadingHero className="mt-14 h-[330px] rounded-[28px]">Reading today’s rate</LoadingHero>
      <div className="grid content-start gap-3">
        <div className={`${b} h-8 w-40 rounded-full`} />
        <div className={`${b} h-[260px]`} />
      </div>
    </div>
  );
}

export function YieldPanel() {
  const params = useSearchParams();
  const demo = params.get("state") as HomeState | "loading" | null;
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<YieldPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo === "loading") return;
    let live = true;
    getYield({ state: demo ?? "ready" })
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [demo, attempt]);

  const money = data ? { currency: data.currency, rate: data.rate.usdcToLocal } : { currency: "NGN" as const, rate: 1 };
  const goals = data?.sources.filter((s) => s.kind === "goal") ?? [];
  const pockets = data?.sources.filter((s) => s.kind === "pocket") ?? [];

  return (
    <MoneyProvider {...money}>
      <div className="mt-2">
        {error ? (
          <div className="card mx-auto max-w-[480px] p-6">
            <ErrorNote>{error} Your savings are safe: this only affects what you see.</ErrorNote>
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
              <Peek mood="growing" className="mt-14">
                <Hero d={data} />
              </Peek>
              <InfoNote label="About the rate">
                The rate comes from the lending protocol and changes every day. Amounts are worked out at today’s rate and may differ. Not financial advice.
              </InfoNote>
            </StickyColumn>

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-7">
              {!isOn("yield") && (
                <p className="enter rounded-[20px] bg-[color-mix(in_srgb,var(--lavender)_30%,var(--card))] px-4 py-3 text-[14px] leading-relaxed" role="status">
                  <b className="font-semibold">Yield is coming soon.</b> These are sample numbers, to show how it will work.
                </p>
              )}
              <section className="enter" style={{ "--i": 1 } as React.CSSProperties} aria-label="Goals">
                <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">Your goals</h2>
                <div className="grid grid-cols-[minmax(0,1fr)] gap-[3px]">
                  {goals.map((s, i) => (
                    <SourceRow key={s.id} s={s} i={i} n={goals.length} apy={data.apy} />
                  ))}
                </div>
                <p className="mt-2 px-1 text-[12.5px] text-muted">Only Flexible goals can earn. A Locked vault stays put until its date.</p>
              </section>
              <section className="enter" style={{ "--i": 2 } as React.CSSProperties} aria-label="Pockets">
                <h2 className="mb-2.5 px-1 text-[22px] font-normal tracking-[-0.02em]">Pockets</h2>
                <div className="grid grid-cols-[minmax(0,1fr)] gap-[3px]">
                  {pockets.map((s, i) => (
                    <SourceRow key={s.id} s={s} i={i} n={pockets.length} apy={data.apy} />
                  ))}
                </div>
                <p className="mt-2 px-1 text-[12.5px] text-muted">Bills and Tax never earn: that money has to be there on the day.</p>
              </section>
              <Rate d={data} />
            </div>
          </div>
        )}
      </div>
    </MoneyProvider>
  );
}
