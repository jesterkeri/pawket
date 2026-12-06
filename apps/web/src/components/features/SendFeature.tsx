"use client";

import { useMoney } from "@/components/ui/money";
import { Soon } from "@/components/ui/Soon";
import { isOn } from "@/lib/features";

/* Transfer at the live rate, as its own feature tile on the Send page's "To a bank" tab (Joshua, 6 Dec: important features
   sit outside the main card, each with its own design). Locked for the hackathon: bank payouts go
   through a licensed payout partner and Pawket never holds the money. The strip shows the idea:
   type it in naira, see exactly what leaves in USDC at the live CoinGecko rate. */
export function SendFeature() {
  const on = isOn("transfer");
  const fmt = useMoney();
  const naira = 50000;
  const usdc = naira / fmt.rate;
  const two = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <section aria-label="Send money at the live rate" className="relative overflow-hidden rounded-[28px] bg-card p-5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)]">
      <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-muted">
        Send money {!on && <Soon />}
      </p>
      <p className="mt-1.5 text-[17px] font-semibold leading-snug tracking-[-0.01em]">Send in naira, at the live rate</p>

      {/* the live-rate strip */}
      <div className="mt-3.5 flex items-center gap-2 rounded-[20px] bg-sunken/80 p-2" aria-hidden>
        <span className="num flex-1 rounded-[14px] bg-card px-3 py-2.5 text-[16px] font-semibold shadow-[0_0_0_1px_var(--border)]">₦{naira.toLocaleString("en-US")}</span>
        <span className="grid size-9 shrink-0 place-items-center rounded-full fill-amber">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12h13M13 6l6 6-6 6" />
          </svg>
        </span>
        <span className="num flex-1 rounded-[14px] bg-card px-3 py-2.5 text-right text-[16px] font-semibold shadow-[0_0_0_1px_var(--border)]">{two(usdc)} USDC</span>
      </div>
      <p className="mt-2 flex items-center gap-1.5 px-1 text-[12.5px] text-muted">
        <span className="relative grid size-2 place-items-center">
          <span className="live-dot absolute inset-0 rounded-full bg-amber" />
          <span className="relative size-2 rounded-full bg-amber" />
        </span>
        <span className="num">Live: ₦{two(fmt.rate)} per USDC</span>
      </p>
      <p className="mt-2.5 text-[13.5px] leading-snug text-muted">You see the rate, the fee and exactly what arrives before you confirm. To a bank account or any wallet.</p>
    </section>
  );
}
