"use client";

import { segRadius } from "@/components/pockets/OrderList";
import { Soon } from "@/components/ui/Soon";
import { isOn } from "@/lib/features";

/* Debt management (FRONTEND_SCOPE, locked): what you owe, a plan to clear it from each payment, the
   debt-free date, and what paying a bit more early would change. */
const DEBTS = [
  { name: "Laptop loan", left: "₦420,000", line: "₦70,000 a month, 6 months left" },
  { name: "Owe Tunde", left: "₦50,000", line: "No date set" },
];

export function DebtFeature() {
  const on = isOn("debts");
  return (
    <div>
      <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-muted">Debts {!on && <Soon />}</p>
      <p className="mt-1.5 text-[17px] font-semibold leading-snug tracking-[-0.01em]">Clear what you owe, a bit from every payment</p>
      <ul className="mt-4 grid gap-[3px]">
        {DEBTS.map((d, i) => (
          <li key={d.name} className={`flex items-center gap-3 bg-sunken px-4 py-3 ${segRadius(i, DEBTS.length)}`}>
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-medium">{d.name}</span>
              <span className="block text-[12.5px] text-muted">{d.line}</span>
            </span>
            <span className="num text-[14.5px] font-semibold">{d.left}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 rounded-[18px] bg-[color-mix(in_srgb,var(--good)_10%,transparent)] px-4 py-3 text-[13.5px] leading-snug">
        <b className="font-semibold">Debt-free by May 2027.</b> Putting ₦20,000 more a month into the loan gets you there in April.
      </div>
    </div>
  );
}
