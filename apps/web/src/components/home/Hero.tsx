"use client";

import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { CatLink, useDayPart } from "@/components/brand/Peek";
import { CatPaws } from "@/components/brand/PeekingCat";
import { timeMood } from "@/components/brand/moods";
import { Calculator } from "@/components/ui/icons";
import { Sheet } from "@/components/ui/Sheet";
import { useCountUp } from "@/components/ui/motion";
import { setShowUsd, useShowUsd } from "@/components/ui/money";
import { BalanceSheet } from "./BalanceSheet";
import { clock, currencySymbol, money, splitFigure, usdc } from "@/lib/format";
import type { HomeSummary } from "@/lib/mock";


/* The card's outline: a rounded rectangle with a filleted bite around the round button in the
   bottom-right corner. The button's centre sits `c` in from both edges; the bite has radius `rn`;
   each fillet (radius `f`) touches one card edge and the bite. */
function heroPath(w: number, h: number, r = 32, c = 34, rn = 41, f = 18) {
  const cx = w - c;
  const cy = h - c;
  const k = rn + f;
  const off = Math.sqrt(k * k - (c - f) ** 2); // fillet centre's distance from the button centre, along the edge
  const fy = cy - off; // right-edge fillet centre (w - f, fy)
  const fx = cx - off; // bottom-edge fillet centre (fx, h - f)
  const tRight = [w - f + (f * (cx - (w - f))) / k, fy + (f * (cy - fy)) / k];
  const tBottom = [fx + (f * (cx - fx)) / k, h - f + (f * (cy - (h - f))) / k];
  const n = (v: number) => v.toFixed(2);
  return (
    `M${r} 0H${n(w - r)}A${r} ${r} 0 0 1 ${n(w)} ${r}V${n(fy)}` +
    `A${f} ${f} 0 0 1 ${n(tRight[0])} ${n(tRight[1])}` +
    `A${rn} ${rn} 0 0 0 ${n(tBottom[0])} ${n(tBottom[1])}` +
    `A${f} ${f} 0 0 1 ${n(fx)} ${n(h)}H${r}A${r} ${r} 0 0 1 0 ${n(h - r)}V${r}A${r} ${r} 0 0 1 ${r} 0Z`
  );
}

function Surface({ w, h }: { w: number; h: number }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  if (!w || !h) return null;
  const d = heroPath(w, h);
  const cx = w - 34;
  const cy = h - 34;
  return (
    <svg
      className="pointer-events-none absolute inset-0 -z-10 size-full overflow-visible [filter:drop-shadow(0_22px_30px_rgb(0_0_0/0.3))_drop-shadow(0_2px_4px_rgb(0_0_0/0.16))]"
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden
    >
      <defs>
        <clipPath id={`${id}c`}>
          <path d={d} />
        </clipPath>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: "var(--tux-hi)" }} />
          <stop offset="0.5" style={{ stopColor: "var(--tux)" }} />
          <stop offset="1" style={{ stopColor: "var(--tux-lo)" }} />
        </linearGradient>
        <filter id={`${id}b`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
      </defs>
      <path d={d} fill={`url(#${id}g)`} />
      <g clipPath={`url(#${id}c)`}>
        <g filter={`url(#${id}b)`} fill="none" stroke="rgb(255 255 255 / 0.09)" strokeWidth="22">
          {[110, 170, 230, 290, 350, 410, 470, 530].map((r) => (
            <circle key={r} cx={cx} cy={cy} r={r} />
          ))}
        </g>
        {/* inner edge highlight */}
        <path d={d} fill="none" stroke="rgb(255 255 255 / 0.14)" strokeWidth="3" />
      </g>
    </svg>
  );
}

export function Hero({ data }: { data: HomeSummary }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // the flip: switches every amount in the app, not just this card
  const showUsd = useShowUsd();
  const [how, setHow] = useState(false);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.offsetWidth, h: el.offsetHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cur = data.profile.currency;
  const isLocalUsd = cur === "USD";
  const real = splitFigure(showUsd ? data.availableUsdc : data.availableLocal);
  // the big figure rolls up on arrival and when you switch currency
  const fig = splitFigure(useCountUp(showUsd ? data.availableUsdc : data.availableLocal));
  const sym = showUsd ? "$" : currencySymbol(cur);
  const empty = data.availableUsdc === 0 && data.setAsideUsdc === 0;
  const part = useDayPart();
  const mood = empty ? "sleepy" : timeMood("peek", part);
  const total = data.availableUsdc + data.setAsideUsdc;
  const freeShare = total ? Math.max(4, Math.round((data.availableUsdc / total) * 100)) : 0;
  const rateLine = `${currencySymbol(cur)}${data.rate.usdcToLocal.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

  return (
    <div className="relative h-full">
      {/* the cat peeks over the hero: head behind it, paws on its rim */}
      <CatLink mood={mood} />

      <div ref={box} className="relative isolate z-[1] flex h-full min-h-[248px] flex-col p-6 text-on-tux lg:min-h-[280px] lg:p-7">
        <Surface w={size.w} h={size.h} />

        <div className="flex items-center justify-between gap-3">
          <span className="text-[15px] font-medium text-on-tux-muted">Available to spend</span>
          {!isLocalUsd && (
            <div className="frost relative flex rounded-full p-[3px] text-[12px] font-semibold" role="group" aria-label="Show amounts in">
              <span
                aria-hidden
                className="absolute inset-y-[3px] left-[3px] w-12 rounded-full bg-white transition-[translate] duration-[460ms] ease-[var(--spring-default)]"
                style={{ translate: showUsd ? "100% 0" : "0 0" }}
              />
              {[false, true].map((usd) => (
                <button
                  key={String(usd)}
                  type="button"
                  aria-pressed={showUsd === usd}
                  onClick={() => setShowUsd(usd)}
                  className={`relative h-7 w-12 rounded-full transition-colors duration-200 ${showUsd === usd ? "text-[#0b0b0c]" : "text-on-tux"}`}
                >
                  {usd ? "USD" : cur}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* on wide screens the figure sits in the middle of the card, the split at the bottom */}
        <div className="lg:my-auto lg:py-3">
        <p className="num mt-5 whitespace-nowrap text-[clamp(2.4rem,11.2vw,3.75rem)] font-light leading-[1.02] tracking-[-0.05em] lg:mt-4">
          <span className="sr-only">{showUsd ? `${real.whole}.${real.cents} US dollars` : money(data.availableLocal, cur)}</span>
          <span aria-hidden>
            {sym}
            {fig.whole}
            <span className="align-top text-[0.42em] tracking-[-0.01em] text-on-tux-muted">.{fig.cents}</span>
          </span>
        </p>
        <p className="mt-2 text-[13px] text-on-tux-muted lg:text-[14px]">
          {empty ? (
            // money that came and went is not "nothing"
            data.recentActivity.length ? "Your pockets are empty right now" : "Nothing has arrived yet"
          ) : showUsd || isLocalUsd ? (
            <>
              <b className="font-semibold text-on-tux">{usdc(data.availableUsdc)}</b> in your Spend pocket
            </>
          ) : (
            <>
              <b className="font-semibold text-on-tux">{usdc(data.availableUsdc)}</b> at {rateLine}, CoinGecko {clock(data.rate.at)}
            </>
          )}
        </p>
        </div>

        {/* what's free vs what's set aside, leaving room for the button */}
        <div className="mr-[84px] mt-5 flex h-2 gap-1" aria-hidden>
          {empty ? (
            <span className="flex-1 rounded-full bg-white/16" />
          ) : (
            <>
              <span className="rounded-full bg-white" style={{ width: `${freeShare}%` }} />
              <span className="flex-1 rounded-full bg-white/26" />
            </>
          )}
        </div>
        <ul className="mr-[84px] mt-3 grid gap-1 text-[13px] text-on-tux-muted">
          {empty ? (
            <>
              <li>{data.recentActivity.length ? "Your next payment fills Bills, Tax, Goals and Buffer, then the rest shows here." : "Your first payment fills Bills, Tax, Goals and Buffer, then the rest shows here."}</li>
              {/* a new account: the sign-up test dollars are in the wallet, not here (setup may have gone on without them) */}
              {!data.recentActivity.length && (
                <li>
                  Looking for your sign-up test dollars? They go to{" "}
                  <Link href="/wallet" className="font-medium text-on-tux underline underline-offset-2">
                    Your wallet
                  </Link>
                  , not your pockets.
                </li>
              )}
            </>
          ) : (
            <>
              <li className="flex items-center gap-2">
                <span className="size-2 shrink-0 rounded-full bg-white" />
                Yours to spend
                <b className="num ml-auto whitespace-nowrap font-semibold text-on-tux">{showUsd ? `$${data.availableUsdc.toFixed(2)}` : money(data.availableLocal, cur)}</b>
              </li>
              <li className="flex items-center gap-2">
                <span className="size-2 shrink-0 rounded-full bg-white/40" />
                Set aside
                <b className="num ml-auto whitespace-nowrap font-semibold text-on-tux">{showUsd ? `$${data.setAsideUsdc.toFixed(2)}` : money(data.setAsideLocal, cur)}</b>
              </li>
            </>
          )}
        </ul>

        <button
          type="button"
          onClick={() => setHow(true)}
          aria-label="Your balance and how this is worked out"
          className="state absolute bottom-0 right-0 z-[3] flex size-[68px] flex-col items-center justify-center gap-0.5 rounded-[34px] fill-lavender transition-[border-radius] duration-300 ease-[var(--spring-fast)] active:rounded-[22px]"
        >
          <Calculator size={22} />
          <span className="text-[11px] font-semibold leading-none" aria-hidden>
            How?
          </span>
        </button>
      </div>

      <CatPaws mood={mood} className="pointer-events-none absolute -top-[7px] right-[34px] z-[2] h-[18.5px] w-[107px]" />

      <Sheet open={how} onClose={() => setHow(false)} title="Your balance">
        <BalanceSheet data={data} />
      </Sheet>
    </div>
  );
}
