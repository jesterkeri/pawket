import Link from "next/link";
import { Soon } from "@/components/ui/Soon";
import { isOn } from "@/lib/features";

/* The Pawket debit card, as its own feature tile on Bills; it opens the card page (/card) (Joshua, 6 Dec: important features sit
   outside the main card, each with its own design). Locked for the hackathon (lib/features.ts):
   it needs a licensed card-issuing partner, and Pawket never holds the money. */
export function CardFeature() {
  const on = isOn("card");
  return (
    <Link
      href="/card"
      aria-label="The Pawket card"
      className="state relative flex items-center gap-4 overflow-hidden rounded-[28px] bg-card p-5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)]"
    >
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-muted">
          The Pawket card {!on && <Soon />}
        </p>
        <p className="mt-1.5 text-[17px] font-semibold leading-snug tracking-[-0.01em]">Bills pay themselves, straight from your Bills pocket</p>
        <p className="mt-1.5 text-[13.5px] leading-snug text-muted">Subscriptions charge the card and the money comes out of Bills. No topping up, no surprises.</p>
      </div>
      <CardArt />
    </Link>
  );
}

/* a small tuxedo card with an amber chip, the cat's ears peeking over its top edge */
function CardArt() {
  return (
    <div className="relative mr-1 h-[96px] w-[118px] shrink-0" aria-hidden>
      {/* the card behind, lavender */}
      <div className="absolute right-0 top-4 h-[70px] w-[108px] rotate-[9deg] rounded-[12px] bg-lavender shadow-[0_8px_18px_-10px_rgb(77_51_168/0.5)]" />
      <div className="absolute left-0 top-5 h-[72px] w-[112px] -rotate-[7deg]">
        {/* ears */}
        <svg viewBox="0 0 112 20" className="absolute -top-[13px] left-0 h-[20px] w-[112px]">
          <path d="M64 19 L71 4 Q72.5 1.5 74.5 4 L80 19 Z" fill="var(--pc-fur)" />
          <path d="M68 19 L72.3 9 L76.5 19 Z" fill="var(--pc-ear)" />
          <path d="M84 19 L89.5 4 Q91.5 1.5 93 4 L100 19 Z" fill="var(--pc-fur)" />
          <path d="M87.5 19 L91.7 9 L96 19 Z" fill="var(--pc-ear)" />
        </svg>
        <div className="relative h-full w-full overflow-hidden rounded-[12px] bg-[linear-gradient(135deg,var(--tux-hi),var(--tux)_55%,var(--tux-lo))] shadow-[0_12px_22px_-10px_rgb(0_0_0/0.55),inset_0_0_0_1px_rgb(255_255_255/0.12)]">
          <span className="absolute left-3 top-3 h-[13px] w-[18px] rounded-[4px] bg-[linear-gradient(135deg,#ffd34d,var(--amber))]" />
          <span className="absolute right-3 top-2.5 text-[10px] font-semibold tracking-[-0.01em] text-white/85">Pawket</span>
          <span className="num absolute bottom-2.5 left-3 text-[9.5px] tracking-[0.18em] text-white/70">•••• 4821</span>
          <span className="absolute -bottom-6 -right-6 size-16 rounded-full border-[6px] border-white/[0.06]" />
        </div>
      </div>
    </div>
  );
}
