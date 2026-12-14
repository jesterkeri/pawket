"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { ArrowUpRight, ChevronRight } from "@/components/ui/icons";
import { Shape } from "@/components/ui/Shape";
import { useMoney } from "@/components/ui/money";
import { money } from "@/lib/format";
import type { CurrencyCode, HomeSummary } from "@/lib/mock";

const two = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function BarsIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M7 17v-5M12 17V7M17 17v-8" />
    </svg>
  );
}

/* "Money in": the last six months as pill bars, this month dark with its value on a stem. A month with money in opens
   that month in Activity. Phones: a row that opens on tap. Wide screens: always open. */
export function MoneyIn({ data }: { data: HomeSummary["moneyIn"]; currency: CurrencyCode }) {
  const [open, setOpen] = useState(false);
  const fmt = useMoney();
  const id = useId();
  const max = Math.max(...data.months.map((m) => m.usdc), 1);
  const last = data.months.length - 1;
  const h = (v: number) => Math.round(64 + 92 * (v / max)); // 64..156 px, room for the label inside
  const nowH = h(data.months[last].usdc);
  const empty = data.months.every((m) => m.usdc === 0);

  return (
    <section className="h-full overflow-hidden rounded-[28px] bg-[var(--mi-card)] text-[var(--mi-on)]" aria-label="Money in">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        className="group flex w-full items-center gap-3.5 p-4 text-left lg:pointer-events-none lg:p-5"
      >
        <Shape name="cookie" fill="var(--mi-on)">
          <span className="grid text-[var(--mi-card)]">
            <BarsIcon />
          </span>
        </Shape>
        <span className="min-w-0 flex-1">
          <span className="block text-[18px] font-medium tracking-[-0.01em]">Money in</span>
          <span className="num block truncate text-[13px] opacity-70">
            {Number.isInteger(data.thisMonthUsdc) ? whole.format(data.thisMonthUsdc) : two.format(data.thisMonthUsdc)} USDC this month
          </span>
        </span>
        {/* closed on phones: a tiny preview of the bars, then the open button */}
        <span className={`h-7 items-end gap-[2px] lg:hidden ${open ? "hidden" : "flex"}`} aria-hidden>
          {data.months.map((m, i) => (
            <span
              key={m.label}
              className="w-1 rounded-full"
              style={{ height: `${8 + 20 * (m.usdc / max)}px`, background: i === last ? "var(--mi-on)" : "color-mix(in srgb, var(--mi-on) 28%, transparent)" }}
            />
          ))}
        </span>
        <span className="grid size-10 shrink-0 place-items-center rounded-[20px] bg-[color-mix(in_srgb,var(--mi-on)_10%,transparent)] transition-[border-radius] duration-300 group-active:rounded-[12px] lg:hidden">
          <ChevronRight size={18} className={`transition-transform duration-300 ease-[var(--spring-fast)] ${open ? "rotate-90" : ""}`} />
        </span>
        <span className="hidden h-8 items-center rounded-full bg-[color-mix(in_srgb,var(--mi-on)_10%,transparent)] px-3.5 text-[13px] font-medium lg:inline-flex">
          Last 6 months
        </span>
      </button>

      <div
        id={id}
        className={`grid transition-[grid-template-rows] duration-500 ease-[var(--spring-default)] lg:grid-rows-[1fr] ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="px-4 pb-5 lg:px-5">
            {/* bars */}
            <div key={open ? "open" : "shut"} className="relative grid h-[204px] grid-cols-6 items-end gap-2" role="group" aria-label="Money in, last six months">
              {data.months.map((m, i) => {
                const now = i === last;
                return (
                  <div key={m.label} className="relative flex h-full flex-col justify-end">
                    {now && !empty && (
                      <>
                        <span className="absolute right-0 top-0 z-[1] flex h-9 items-center gap-2 whitespace-nowrap rounded-full bg-[#0b0b0c] py-1 pl-1 pr-3.5 text-[13px] font-semibold text-white">
                          <span className="grid size-7 place-items-center rounded-full bg-lavender text-on-lavender">
                            <ArrowUpRight size={14} />
                          </span>
                          <span className="num">{two.format(m.usdc)} USDC</span>
                        </span>
                        <span className="absolute left-1/2 top-9 w-[1.5px] -translate-x-1/2 bg-[color-mix(in_srgb,var(--mi-on)_40%,transparent)]" style={{ bottom: nowH }} />
                      </>
                    )}
                    {(() => {
                      const bar = {
                        className: "mi-bar flex items-end justify-center rounded-full pb-3 text-[13px] font-semibold",
                        style: {
                          height: h(m.usdc),
                          animationDelay: `${i * 50}ms`,
                          background: now ? "linear-gradient(160deg, var(--mi-now-hi), var(--mi-now-lo))" : "var(--mi-past)",
                          color: now ? "var(--mi-now-on)" : undefined,
                        },
                      };
                      const said = `${m.label}: ${two.format(m.usdc)} USDC`;
                      return m.key && m.usdc > 0 ? (
                        <Link href={`/activity?month=${m.key}`} {...bar} className={`${bar.className} state`} aria-label={`${said}. See it in Activity`}>
                          {m.label}
                        </Link>
                      ) : (
                        <span {...bar} role="img" aria-label={said}>
                          {m.label}
                        </span>
                      );
                    })()}
                  </div>
                );
              })}
            </div>

            {/* totals */}
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[color-mix(in_srgb,var(--mi-on)_12%,transparent)] pt-4">
              <div>
                <p className="text-[13px] opacity-70">This month</p>
                <p className="num mt-1 flex flex-wrap items-center gap-2 text-[19px] font-semibold tracking-[-0.01em]">
                  {fmt.m(data.thisMonthLocal, data.months[data.months.length - 1].usdc)}
                  {data.changePercent !== null && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${
                        data.changePercent >= 0 ? "bg-[color-mix(in_srgb,var(--good)_18%,transparent)] text-good-text" : "bg-error-soft text-error"
                      }`}
                    >
                      {data.changePercent >= 0 ? "Up" : "Down"} {Math.abs(data.changePercent)}%
                    </span>
                  )}
                </p>
              </div>
              <div>
                <p className="text-[13px] opacity-70">Monthly average</p>
                <p className="num mt-1 text-[19px] font-semibold tracking-[-0.01em]">{fmt.usd ? money(data.averageUsdc, "USD") : `${two.format(data.averageUsdc)} USDC`}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
