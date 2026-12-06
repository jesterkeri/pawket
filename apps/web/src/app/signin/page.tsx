import type { Metadata } from "next";
import { Suspense } from "react";
import { Wordmark } from "@/components/brand/TuxedoCat";
import { HeroTick, NetworkPill } from "@/components/ui/bits";
import { SignInCard } from "./SignInCard";

export const metadata: Metadata = { title: "Sign in" };

const POINTS = [
  "Invoices anyone can pay from a Solana wallet",
  "Every payment fills Bills, Tax and Goals first",
  "See what’s safe to spend, in your currency",
];

// Demo error states: ?fail=google | email (mock data only).
export default function SignInPage() {
  return (
    <main className="wash flex min-h-dvh flex-col lg:flex-row">
      {/* hero card: on phones it sits on top; on desktop it is the left half */}
      <section className="hero m-3 flex flex-col gap-[18px] rounded-[24px] px-[18px] pb-5 pt-4 lg:sticky lg:top-4 lg:m-4 lg:min-h-[calc(100dvh-32px)] lg:w-[48%] lg:max-w-[720px] lg:gap-0 lg:rounded-[32px] lg:px-12 lg:pb-12 lg:pt-10">
        <div className="flex items-center justify-between">
          <Wordmark size={32} tone="light" />
          <NetworkPill dark />
        </div>
        <div className="lg:mt-auto lg:max-w-[34rem]">
          <p className="enter text-[13px] font-medium text-on-tux-muted lg:text-[15px]" style={{ "--i": 0 } as React.CSSProperties}>
            For freelancers paid in crypto
          </p>
          <h1
            className="enter mt-1.5 text-[clamp(1.5rem,6.8vw,1.875rem)] font-medium leading-[1.06] tracking-[-0.045em] [text-wrap:balance] lg:mt-3 lg:text-[clamp(2.75rem,4.2vw,4rem)]"
            style={{ "--i": 1 } as React.CSSProperties}
          >
            Get paid by anyone. Know what you can spend.
          </h1>
          <ul className="mt-3.5 grid gap-2 lg:mt-6 lg:gap-3">
            {POINTS.map((p, i) => (
              <li
                key={p}
                className="enter flex items-center gap-2.5 text-[13px] leading-[1.35] text-white/92 lg:gap-3 lg:text-[16px]"
                style={{ "--i": 2 + i } as React.CSSProperties}
              >
                <HeroTick />
                {p}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="flex flex-1 items-start justify-center px-3 pb-10 pt-[104px] lg:items-center lg:px-10 lg:pt-28">
        <Suspense>
          <SignInCard />
        </Suspense>
      </div>
    </main>
  );
}
