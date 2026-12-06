import Link from "next/link";
import { Calendar, Flag, Tax, Wallet } from "@/components/ui/icons";
import { Shape, type ShapeName } from "@/components/ui/Shape";
import { currencySymbol, money, splitFigure, usdc } from "@/lib/format";
import { POCKET_INFO, type CurrencyCode, type Pocket, type PocketKind } from "@/lib/mock";

/* Caracal's stacked pot cards with Pawket's five pockets: bold solid cards that overlap,
   each lit softly from the top left, with an expressive shape behind its icon.
   Spend sits last, black and open, because it is the money you can use. */
type Look = { bg: string; on: string; shape: ShapeName; shapeFill: string; iconColor: string; Icon: typeof Tax; ring?: boolean };
const LOOK: Record<Exclude<PocketKind, "spend">, Look> = {
  bills: { bg: "--pk-bills", on: "--pk-bills-on", shape: "cookie", shapeFill: "rgb(255 255 255 / 0.16)", iconColor: "currentColor", Icon: Calendar },
  tax: { bg: "--pk-tax", on: "--pk-tax-on", shape: "clover", shapeFill: "var(--pk-tax-on)", iconColor: "var(--pk-tax)", Icon: Tax },
  goals: { bg: "--pk-goals", on: "--pk-goals-on", shape: "flower", shapeFill: "var(--pk-goals-on)", iconColor: "var(--pk-goals)", Icon: Flag },
  buffer: { bg: "--pk-buffer", on: "--pk-buffer-on", shape: "sunny", shapeFill: "var(--pk-buffer-on)", iconColor: "var(--pk-buffer)", Icon: Wallet, ring: true },
};

/* the soft lit-to-deep sheen Caracal's pots have */
const sheen = (v: string) =>
  `linear-gradient(155deg, color-mix(in srgb, var(${v}) 82%, #fff) 0%, var(${v}) 50%, color-mix(in srgb, var(${v}) 88%, #000) 100%)`;

export function PocketStack({ pockets, currency }: { pockets: Pocket[]; currency: CurrencyCode }) {
  const spend = pockets.find((p) => p.kind === "spend");
  const others = pockets.filter((p) => p.kind !== "spend");
  const fig = spend ? splitFigure(spend.localValue) : null;

  return (
    <div className="flex flex-col">
      {others.map((p, i) => {
        const L = LOOK[p.kind as Exclude<PocketKind, "spend">];
        const full = p.targetUsdc ? Math.round((p.balanceUsdc / p.targetUsdc) * 100) : null;
        return (
          <Link
            key={p.kind}
            href={`/pockets#${p.kind}`}
            className={`group state relative flex items-center gap-3.5 rounded-[28px] px-4 pb-10 pt-3.5 ${i ? "-mt-[26px]" : ""} ${
              L.ring ? "shadow-[0_0_0_1px_var(--border)]" : ""
            }`}
            style={{ zIndex: i + 1, background: sheen(L.bg), color: `var(${L.on})` }}
          >
            <Shape name={L.shape} fill={L.shapeFill}>
              <span className="grid" style={{ color: L.iconColor }}>
                <L.Icon size={18} />
              </span>
            </Shape>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">{POCKET_INFO[p.kind].name}</span>
              <span className="block truncate text-[12.5px] opacity-70">
                {full !== null ? `${full}% full` : POCKET_INFO[p.kind].line}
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
          className="group state relative -mt-[26px] block rounded-[28px] p-4 pb-5 text-white shadow-[0_0_0_1px_rgb(255_255_255/0.08)]"
          style={{ zIndex: others.length + 1, background: "linear-gradient(155deg, #26262a 0%, #0b0b0c 48%, #050506 100%)" }}
        >
          <span className="flex items-center gap-3.5">
            <Shape name="burst" fill="var(--amber)">
              <Wallet size={18} className="text-[#0b0b0c]" />
            </Shape>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">Spend</span>
              <span className="block truncate text-[12.5px] text-white/62">{POCKET_INFO.spend.line}</span>
            </span>
          </span>
          <span className="mt-4 flex items-end justify-between gap-3">
            <span className="num text-[36px] font-light leading-none tracking-[-0.045em]">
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
