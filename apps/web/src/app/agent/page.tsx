import type { Metadata } from "next";
import Link from "next/link";
import { Peek } from "@/components/brand/Peek";
import { AppShell } from "@/components/shell/AppShell";
import { Soon } from "@/components/ui/Soon";
import { ChevronRight } from "@/components/ui/icons";
import { isOn } from "@/lib/features";

export const metadata: Metadata = { title: "Ask Pawket" };

const ASKS = [
  "Can I afford a new laptop in February?",
  "What happens if no money comes in for three months?",
  "Which subscriptions could I drop?",
  "Why is my laptop goal behind?",
];

/* The Pawket agent (locked for the hackathon, see lib/features.ts). The full chat comes later;
   for now the page explains what it will do and points to what already works. */
export default function AgentPage() {
  const on = isOn("agent");
  return (
    <AppShell active="agent">
      <main className="mx-auto w-full max-w-[760px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <div className="flex items-center gap-3">
            <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Ask Pawket</h1>
            {!on && <Soon />}
          </div>
          <p className="mt-2 max-w-[520px] text-[15px] text-muted">
            Ask about your money in plain words. Pawket answers from your own numbers and only acts when you approve.
          </p>
        </header>

        <Peek mood="thinking" className="mt-[100px]">
          <section className="card enter p-5 lg:p-6" style={{ "--i": 1 } as React.CSSProperties} aria-label="Things you'll be able to ask">
            <p className="text-[13px] font-semibold text-muted">Things you’ll be able to ask</p>
            <ul className="mt-3 grid gap-[3px]">
              {ASKS.map((q, i) => (
                <li
                  key={q}
                  className={`bg-sunken/70 px-4 py-3.5 text-[15px] ${i === 0 ? "rounded-t-[18px]" : "rounded-t-[6px]"} ${i === ASKS.length - 1 ? "rounded-b-[18px]" : "rounded-b-[6px]"}`}
                >
                  “{q}”
                </li>
              ))}
            </ul>
            <div className="mt-4 flex h-[52px] items-center rounded-full bg-sunken px-5 text-[15px] text-faint" aria-disabled>
              {on ? "Ask anything about your money" : "Chat opens soon"}
            </div>
          </section>
        </Peek>

        <p className="mt-6 px-1 text-[14px] text-muted">Until then, these already answer from your numbers:</p>
        <div className="mt-2 grid gap-[3px]">
          <Link href="/afford" className="state flex items-center justify-between rounded-t-[18px] rounded-b-[6px] bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)]">
            <span className="text-[15px] font-medium">Can I afford this?</span>
            <ChevronRight size={16} className="text-muted" />
          </Link>
          <Link href="/home" className="state flex items-center justify-between rounded-b-[18px] rounded-t-[6px] bg-card px-4 py-3.5 shadow-[0_0_0_1px_var(--border)]">
            <span className="text-[15px] font-medium">Your updates from Pawket (the bell on Home)</span>
            <ChevronRight size={16} className="text-muted" />
          </Link>
        </div>
      </main>
    </AppShell>
  );
}
