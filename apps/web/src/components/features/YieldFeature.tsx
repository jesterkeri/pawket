"use client";

import { Soon } from "@/components/ui/Soon";
import { isOn } from "@/lib/features";

/* Yield on savings (Joshua, 6 Dec: in the services grid). Opt-in only and non-custodial, after Caracal's
   Blend design: the user's own wallet lends their savings USDC to a Solana lending protocol; Pawket
   shows the protocol's live variable rate and the risk, never holds or pools the money, gives no
   advice, and one tap brings it back. Locked for the hackathon. */
export function YieldFeature() {
  const on = isOn("yield");
  return (
    <div>
      <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-muted">Yield {!on && <Soon />}</p>
      <p className="mt-1.5 text-[17px] font-semibold leading-snug tracking-[-0.01em]">Let your savings earn while they wait</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-[18px] bg-sunken px-4 py-3">
          <p className="text-[12px] text-muted">Rate today</p>
          <p className="num mt-0.5 text-[20px] font-semibold">5.8%</p>
          <p className="text-[11.5px] text-muted">a year, changes daily</p>
        </div>
        <div className="rounded-[18px] bg-sunken px-4 py-3">
          <p className="text-[12px] text-muted">On ₦1,000,000 saved</p>
          <p className="num mt-0.5 text-[20px] font-semibold">₦4,830</p>
          <p className="text-[11.5px] text-muted">about a month</p>
        </div>
      </div>
      <ul className="mt-4 grid gap-1.5 text-[13.5px] leading-snug text-muted">
        <li>Your own wallet lends your savings to a Solana lending protocol. Pawket never holds it.</li>
        <li>The rate moves with demand, and lending has risk: the protocol could be hacked or paused.</li>
        <li>Off by default. One tap brings your money back to your savings.</li>
      </ul>
      <p className="mt-3 text-[12px] text-muted">Sample rate for the design. Not financial advice.</p>
    </div>
  );
}
