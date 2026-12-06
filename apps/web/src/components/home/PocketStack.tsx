"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { LOOK, NEXT, sheen } from "@/components/pockets/look";
import { ChevronRight } from "@/components/ui/icons";
import { Shape } from "@/components/ui/Shape";
import { useCountUp } from "@/components/ui/motion";
import { useMoney } from "@/components/ui/money";
import { splitFigure } from "@/lib/format";
import { POCKET_INFO, type CurrencyCode, type Pocket, type PocketKind } from "@/lib/mock";

/* Caracal's stacked pot cards with Pawket's five pockets: bold solid cards that overlap, each lit
   softly from the top left, with an expressive shape behind its icon. Tapping a card opens it in
   place (one open at a time, all closed to start): the full amount, how full it is, and one link onward. */
/* The open pocket's amount counts up from zero each time it opens. */
function Rolling({ value, run, sym }: { value: number; run: boolean; sym: string }) {
  const fig = splitFigure(useCountUp(value, { run }));
  return (
    <span aria-hidden>
      {sym}
      {fig.whole}
      <span className="text-[0.5em] opacity-60">.{fig.cents}</span>
    </span>
  );
}

export function PocketStack({ pockets, rate }: { pockets: Pocket[]; currency: CurrencyCode; rate: number }) {
  const [open, setOpen] = useState<PocketKind | null>(null);
  const base = useId();
  const fmt = useMoney();

  return (
    <div className="flex flex-col">
      {pockets.map((p, i) => {
        const L = LOOK[p.kind];
        const isOpen = open === p.kind;
        const isLast = i === pockets.length - 1;
        const full = p.targetUsdc ? p.balanceUsdc / p.targetUsdc : null;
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
                {fmt.m(p.localValue, p.balanceUsdc)}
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
                  className={`px-4 transition-[opacity,translate] duration-300 ease-[var(--ease-enter)] ${isOpen ? "translate-y-0 opacity-100 delay-75" : "translate-y-2 opacity-0"} ${isLast ? "pb-4" : "pb-[42px]"}`}
                >
                  <div className="mt-2 flex items-end justify-between gap-3">
                    <span className="num text-[36px] font-light leading-none tracking-[-0.045em]">
                      <span className="sr-only">{fmt.m(p.localValue, p.balanceUsdc)}</span>
                      <Rolling value={fmt.value(p.localValue, p.balanceUsdc)} run={isOpen} sym={fmt.sym} />
                    </span>
                    <span className="num pb-1 text-[13px] opacity-70">{fmt.other(p.localValue, p.balanceUsdc)}</span>
                  </div>

                  {full !== null && p.targetUsdc ? (
                    <p className="mt-2 text-[13px] opacity-75">
                      {Math.round(full * 100)}% of {fmt.m(p.targetUsdc * rate, p.targetUsdc)}, {p.targetLabel}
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
