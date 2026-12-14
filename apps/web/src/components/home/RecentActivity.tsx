"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { ChevronRight } from "@/components/ui/icons";
import { useMoney } from "@/components/ui/money";
import { shortDate } from "@/lib/format";
import type { ActivityItem, CurrencyCode } from "@/lib/mock";

type Tab = "in" | "out";
const TABS: { key: Tab; label: string }[] = [
  { key: "in", label: "Received" },
  { key: "out", label: "Sent" },
];

const initials = (name: string) =>
  name
    .replace(/&/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/* The joining curve under the open folder tab: a quarter circle cut out of the card colour. */
function Curve({ side }: { side: "left" | "right" }) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute bottom-0 size-6 ${side === "right" ? "left-full" : "right-full"}`}
      style={{
        background: `radial-gradient(circle at ${side === "right" ? "100% 0" : "0 0"}, transparent 23.5px, var(--card) 24px)`,
      }}
    />
  );
}

/* Caracal's Paid/Unpaid folder, as Pawket's transaction history: Received and Sent, the latest five,
   each worth what it was on the day (CoinGecko rate then), each opening its transaction on Solana. */
export function RecentActivity({ items }: { items: ActivityItem[]; currency: CurrencyCode }) {
  const [tab, setTab] = useState<Tab>("in");
  const fmt = useMoney();
  const base = useId();
  const list = items.filter((i) => i.direction === tab);

  return (
    <section aria-label="Recent activity" className="flex h-full flex-col">
      {/* folder tabs */}
      <div className="flex items-end justify-between" role="tablist" aria-label="Recent activity">
        <div className="flex items-end">
          {TABS.map((t, i) => {
            const on = tab === t.key;
            const count = items.filter((x) => x.direction === t.key).length;
            return (
              <button
                key={t.key}
                role="tab"
                id={`${base}-${t.key}`}
                aria-selected={on}
                aria-controls={`${base}-panel`}
                onClick={() => setTab(t.key)}
                className={`relative flex items-center gap-2 rounded-t-[24px] px-4 pb-2 pt-2.5 text-[20px] font-normal tracking-[-0.02em] transition-colors lg:px-5 lg:text-[22px] ${
                  on ? "bg-card text-text" : "text-faint hover:text-muted"
                }`}
              >
                {on && i > 0 && <Curve side="left" />}
                {t.label}
                <span className={`grid h-6 min-w-6 place-items-center rounded-[8px] px-1.5 text-[12px] font-semibold tracking-normal ${on ? "bg-sunken text-muted" : "shadow-[inset_0_0_0_1px_var(--border-strong)]"}`}>
                  {count}
                </span>
                {on && <Curve side="right" />}
              </button>
            );
          })}
        </div>
        <Link href="/activity" className="mb-3 flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[14px] font-medium text-muted hover:text-text">
          See all <ChevronRight size={16} />
        </Link>
      </div>

      {/* folder body */}
      <div
        id={`${base}-panel`}
        role="tabpanel"
        aria-labelledby={`${base}-${tab}`}
        className={`flex flex-1 flex-col rounded-[24px] bg-card p-2 pb-3 lg:p-3 ${tab === "in" ? "rounded-tl-none" : ""}`}
      >
        {/* column labels, wide screens */}
        <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,1.3fr)_90px_minmax(0,1.1fr)] gap-3 px-4 pb-2 pt-2 text-[13px] text-muted lg:grid">
          <span className="pl-[56px]">{tab === "in" ? "From" : "To"}</span>
          <span>For</span>
          <span>Date</span>
          <span className="text-right">Amount</span>
        </div>

        {list.length ? (
          <ul key={tab} className="cascade grid gap-1.5">
            {list.map((a) => (
              <li key={a.id}>
                <a
                  href={a.txUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`${a.direction === "in" ? "From" : "To"} ${a.counterparty}, ${a.detail}, ${shortDate(a.at)}, ${fmt.m(a.localAtTime, a.amountUsdc)}. Opens the transaction on Solana Explorer.`}
                  className="state grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[18px] bg-[color-mix(in_srgb,var(--sunken)_70%,transparent)] px-3 py-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1.3fr)_90px_minmax(0,1.1fr)] lg:px-4"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      className={`grid size-11 shrink-0 place-items-center rounded-[14px] text-[13px] font-semibold ${
                        a.direction === "in" ? "bg-lavender text-on-lavender" : "bg-card text-muted shadow-[0_0_0_1px_var(--border)]"
                      }`}
                    >
                      {initials(a.counterparty)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-semibold">{a.counterparty}</span>
                      <span className="block truncate text-[13px] text-muted lg:hidden">
                        {shortDate(a.at)}, {a.detail}
                      </span>
                    </span>
                  </span>
                  <span className="hidden truncate text-[14px] text-muted lg:block">{a.detail}</span>
                  <span className="hidden text-[14px] text-muted lg:block">{shortDate(a.at)}</span>
                  <span className="text-right">
                    <span className={`num block whitespace-nowrap text-[15px] font-semibold ${a.direction === "in" ? "text-good-text" : ""}`}>
                      {a.direction === "in" ? "+" : "−"}
                      {fmt.m(a.localAtTime, a.amountUsdc)}
                    </span>
                    <span className="num block whitespace-nowrap text-[13px] text-muted">{fmt.other(a.localAtTime, a.amountUsdc)}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-8 text-center text-[14px] text-muted">
            {tab === "in" ? "Nothing received yet. Payments from your clients show up here." : "Nothing sent yet. Bills you pay show up here."}
          </p>
        )}

        <p className="mt-auto px-4 pt-3 text-[12px] text-muted">{items.some((i) => i.rateIsToday)
            ? "Each amount uses the CoinGecko rate on the day it moved, or today’s rate where CoinGecko has none for that day."
            : "Each amount uses the CoinGecko rate on the day it moved."}</p>
      </div>
    </section>
  );
}
