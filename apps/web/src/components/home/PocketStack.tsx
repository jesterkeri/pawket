import Link from "next/link";
import { Calendar, Flag, Tax, Wallet } from "@/components/ui/icons";
import { money, splitFigure, usdc, currencySymbol } from "@/lib/format";
import { POCKET_INFO, type CurrencyCode, type Pocket, type PocketKind } from "@/lib/mock";

/* Caracal's stacked pot cards, with Pawket's five pockets. Each card overlaps the one above;
   Spend sits last, black and open, because it is the money you can use. */
const LOOK: Record<Exclude<PocketKind, "spend">, { card: string; Icon: typeof Tax }> = {
  bills: { card: "bg-[var(--pk-bills)] shadow-[0_0_0_1px_var(--border)]", Icon: Calendar },
  tax: { card: "bg-[var(--pk-tax)]", Icon: Tax },
  goals: { card: "bg-[var(--pk-goals)]", Icon: Flag },
  buffer: { card: "bg-[var(--pk-buffer)]", Icon: Wallet },
};

/* The icon disc doubles as a fill gauge: the ring shows how full the pocket is. */
function Gauge({ full, Icon }: { full: number; Icon: typeof Tax }) {
  const r = 19;
  const len = 2 * Math.PI * r;
  return (
    <span className="relative grid size-11 shrink-0 place-items-center">
      <svg viewBox="0 0 44 44" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="22" cy="22" r={r} fill="none" stroke="currentColor" strokeOpacity="0.14" strokeWidth="3" />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${(len * Math.min(full, 1)).toFixed(2)} ${len.toFixed(2)}`}
        />
      </svg>
      <Icon size={18} />
    </span>
  );
}

export function PocketStack({ pockets, currency }: { pockets: Pocket[]; currency: CurrencyCode }) {
  const spend = pockets.find((p) => p.kind === "spend");
  const others = pockets.filter((p) => p.kind !== "spend");
  const fig = spend ? splitFigure(spend.localValue) : null;

  return (
    <div className="flex flex-col">
      {others.map((p, i) => {
        const { card, Icon } = LOOK[p.kind as Exclude<PocketKind, "spend">];
        const full = p.targetUsdc ? p.balanceUsdc / p.targetUsdc : 0;
        return (
          <Link
            key={p.kind}
            href={`/pockets#${p.kind}`}
            className={`state relative flex items-center gap-3.5 rounded-[26px] px-4 pb-8 pt-4 ${card} ${i ? "-mt-5" : ""}`}
            style={{ zIndex: i + 1 }}
          >
            <Gauge full={full} Icon={Icon} />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">{POCKET_INFO[p.kind].name}</span>
              <span className="block truncate text-[12.5px] text-muted">
                {p.targetUsdc ? `${Math.round(full * 100)}% full` : POCKET_INFO[p.kind].line}
                <span className="hidden xl:inline">, {p.sharePercent}% of each payment</span>
              </span>
            </span>
            <span className="num whitespace-nowrap text-[15px] font-semibold">{money(p.localValue, currency)}</span>
          </Link>
        );
      })}

      {spend && fig && (
        <Link
          href="/pockets#spend"
          className="state relative -mt-5 block rounded-[26px] bg-[#0b0b0c] p-4 pb-5 text-white shadow-[0_0_0_1px_rgb(255_255_255/0.08)]"
          style={{ zIndex: others.length + 1 }}
        >
          <span className="flex items-center gap-3.5">
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-amber text-[#0b0b0c]">
              <Wallet size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">Spend</span>
              <span className="block truncate text-[12.5px] text-white/62">{POCKET_INFO.spend.line}</span>
            </span>
          </span>
          <span className="mt-4 flex items-end justify-between gap-3">
            <span className="num text-[34px] font-light leading-none tracking-[-0.04em]">
              {currencySymbol(currency)}
              {fig.whole}
              <span className="text-[0.5em] text-white/55">.{fig.cents}</span>
            </span>
            <span className="num pb-1 text-[13px] text-white/70">{usdc(spend.balanceUsdc)}</span>
          </span>
        </Link>
      )}
    </div>
  );
}
