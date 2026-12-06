"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Calendar, ChevronRight, Flag, Tax, Wallet } from "@/components/ui/icons";
import { Shape, type ShapeName } from "@/components/ui/Shape";
import { currencySymbol, money, splitFigure, usdc } from "@/lib/format";
import { POCKET_INFO, type CurrencyCode, type Pocket, type PocketKind } from "@/lib/mock";

/* Caracal's stacked pot cards with Pawket's five pockets: bold solid cards that overlap, each lit
   softly from the top left, with an expressive shape behind its icon. Tapping a card opens it in
   place (one open at a time, all closed to start): the full amount, how full it is, and one link onward. */
type Look = { bg: string; on: string; shape: ShapeName; shapeFill: string; iconColor: string; Icon: typeof Tax; ring?: boolean; edge?: string };
const LOOK: Record<PocketKind, Look> = {
  bills: { bg: "--pk-bills", on: "--pk-bills-on", shape: "cookie", shapeFill: "rgb(255 255 255 / 0.16)", iconColor: "currentColor", Icon: Calendar },
  tax: { bg: "--pk-tax", on: "--pk-tax-on", shape: "clover", shapeFill: "var(--pk-tax-on)", iconColor: "var(--pk-tax)", Icon: Tax },
  goals: { bg: "--pk-goals", on: "--pk-goals-on", shape: "flower", shapeFill: "var(--pk-goals-on)", iconColor: "var(--pk-goals)", Icon: Flag },
  buffer: { bg: "--pk-buffer", on: "--pk-buffer-on", shape: "sunny", shapeFill: "var(--pk-buffer-on)", iconColor: "var(--pk-buffer)", Icon: Wallet, ring: true },
  spend: { bg: "--pk-spend", on: "--pk-spend-on", shape: "burst", shapeFill: "var(--amber)", iconColor: "#0b0b0c", Icon: Wallet, edge: "shadow-[0_0_0_1px_rgb(255_255_255/0.08)]" },
};

const NEXT: Record<PocketKind, { href: string; label: string }> = {
  bills: { href: "/bills", label: "See bills" },
  tax: { href: "/tax", label: "See tax estimate" },
  goals: { href: "/goals", label: "See goals" },
  buffer: { href: "/pockets#buffer", label: "Change target" },
  spend: { href: "/activity?pocket=spend", label: "See spending" },
};

/* the soft lit-to-deep sheen Caracal's pots have */
const sheen = (v: string) =>
  `linear-gradient(155deg, color-mix(in srgb, var(${v}) 82%, #fff) 0%, var(${v}) 50%, color-mix(in srgb, var(${v}) 88%, #000) 100%)`;

export function PocketStack({ pockets, currency, rate }: { pockets: Pocket[]; currency: CurrencyCode; rate: number }) {
  const [open, setOpen] = useState<PocketKind | null>(null);
  const base = useId();
  const sym = currencySymbol(currency);

  return (
    <div className="flex flex-col">
      {pockets.map((p, i) => {
        const L = LOOK[p.kind];
        const isOpen = open === p.kind;
        const isLast = i === pockets.length - 1;
        const full = p.targetUsdc ? p.balanceUsdc / p.targetUsdc : null;
        const fig = splitFigure(p.localValue);
        const panel = `${base}-${p.kind}`;
        return (
          <div
            key={p.kind}
            className={`relative rounded-[26px] ${i ? "-mt-[26px]" : ""} ${L.ring ? "shadow-[0_0_0_1px_var(--border)]" : (L.edge ?? "")}`}
            style={{ zIndex: i + 1, background: sheen(L.bg), color: `var(${L.on})` }}
          >
            <button
              type="button"
              onClick={() => setOpen(isOpen ? null : p.kind)}
              aria-expanded={isOpen}
              aria-controls={panel}
              className={`group flex w-full items-center gap-3 rounded-[26px] px-4 pt-3 text-left transition-[padding] duration-300 ${
                isOpen ? "pb-1" : isLast ? "pb-3" : "pb-9"
              }`}
            >
              <Shape name={L.shape} fill={L.shapeFill} className="size-10">
                <span className="grid" style={{ color: L.iconColor }}>
                  <L.Icon size={18} />
                </span>
              </Shape>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">{POCKET_INFO[p.kind].name}</span>
                <span className="block truncate text-[12.5px] opacity-70">
                  {full !== null ? `${Math.round(full * 100)}% full` : POCKET_INFO[p.kind].line}
                </span>
              </span>
              <span
                className={`num whitespace-nowrap text-[15px] font-semibold transition-opacity duration-200 ${isOpen ? "opacity-0" : "opacity-100"}`}
                aria-hidden={isOpen}
              >
                {money(p.localValue, currency)}
              </span>
            </button>

            <div
              id={panel}
              role="region"
              aria-label={POCKET_INFO[p.kind].name}
              className={`grid transition-[grid-template-rows] duration-500 ease-[var(--spring-default)] ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
            >
              <div className="min-h-0 overflow-hidden">
                <div
                  className={`px-4 transition-opacity duration-300 ${isOpen ? "opacity-100 delay-75" : "opacity-0"} ${isLast ? "pb-4" : "pb-[42px]"}`}
                >
                  <div className="mt-2 flex items-end justify-between gap-3">
                    <span className="num text-[36px] font-light leading-none tracking-[-0.045em]">
                      {sym}
                      {fig.whole}
                      <span className="text-[0.5em] opacity-60">.{fig.cents}</span>
                    </span>
                    <span className="num pb-1 text-[13px] opacity-70">{usdc(p.balanceUsdc)}</span>
                  </div>

                  {full !== null && p.targetUsdc ? (
                    <p className="mt-2 text-[13px] opacity-75">
                      {Math.round(full * 100)}% of {money(p.targetUsdc * rate, currency)}, {p.targetLabel}
                    </p>
                  ) : (
                    <p className="mt-2 text-[13px] opacity-75">Filled last, after Bills, Tax, Goals and Buffer.</p>
                  )}

                  <div className="mt-3 flex items-center justify-between gap-3">
                    <span className="text-[13px] opacity-75">{p.sharePercent}% of each payment</span>
                    <Link
                      href={NEXT[p.kind].href}
                      tabIndex={isOpen ? 0 : -1}
                      className="-mr-1.5 inline-flex h-9 items-center gap-1 rounded-[18px] bg-[color-mix(in_srgb,currentColor_10%,transparent)] pl-3.5 pr-2 text-[13px] font-semibold transition-[border-radius] duration-300 active:rounded-[10px]"
                    >
                      {NEXT[p.kind].label} <ChevronRight size={16} />
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
