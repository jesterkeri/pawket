"use client";

import { Soon } from "@/components/ui/Soon";
import { Check, Lock } from "@/components/ui/icons";
import { isOn } from "@/lib/features";

/* Milestone payments, as their own feature tile on Invoices (for freelancers; escrow for buying and
   selling between people is a different feature with its own page, /escrow) (Joshua, 6 Dec: important
   features sit outside the main card, each with its own design). Locked for the hackathon: it needs
   its own program review and an arbitration design before any real money. The track shows the idea:
   the client funds each milestone up front, it is held by a program (never by Pawket), and it is
   released when they approve the work or after an inspection period. */
const STEPS = [
  { name: "Design", amount: "$300", state: "paid" as const, line: "Approved, paid to you" },
  { name: "Build", amount: "$500", state: "held" as const, line: "Funded, held until approved" },
  { name: "Launch", amount: "$200", state: "next" as const, line: "Funded when Build is done" },
];

export function MilestoneFeature() {
  const on = isOn("milestones");
  return (
    <section aria-label="Milestone payments" className="relative overflow-hidden rounded-[28px] bg-card p-5 shadow-[0_0_0_1px_var(--border),var(--shadow-card)]">
      <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-muted">
        Milestone payments {!on && <Soon />}
      </p>
      <p className="mt-1.5 text-[17px] font-semibold leading-snug tracking-[-0.01em]">Get paid as you go, with the money set aside first</p>

      {/* the milestone track */}
      <ol className="mt-4 grid gap-[3px]" aria-hidden>
        {STEPS.map((s, i) => (
          <li
            key={s.name}
            className={`flex items-center gap-3 px-3 py-2.5 ${s.state === "next" ? "bg-sunken/60" : "bg-sunken"} ${
              i === 0 ? "rounded-t-[18px] rounded-b-[6px]" : i === STEPS.length - 1 ? "rounded-b-[18px] rounded-t-[6px]" : "rounded-[6px]"
            }`}
          >
            <span
              className={`grid size-8 shrink-0 place-items-center rounded-full ${
                s.state === "paid" ? "bg-good text-white" : s.state === "held" ? "fill-amber" : "text-muted shadow-[inset_0_0_0_1.5px_var(--border-strong)]"
              }`}
            >
              {s.state === "paid" ? <Check size={15} /> : s.state === "held" ? <Lock size={14} /> : <span className="text-[13px] font-semibold">{i + 1}</span>}
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block text-[14.5px] font-medium ${s.state === "next" ? "text-muted" : ""}`}>{s.name}</span>
              <span className="block truncate text-[12.5px] text-muted">{s.line}</span>
            </span>
            <span className={`num text-[14.5px] font-semibold ${s.state === "next" ? "text-muted" : ""}`}>{s.amount}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[13.5px] leading-snug text-muted">
        Your client funds each milestone up front. It’s held by a program on Solana, never by Pawket, and comes to you when they approve the work or after 7 days.
      </p>
    </section>
  );
}
