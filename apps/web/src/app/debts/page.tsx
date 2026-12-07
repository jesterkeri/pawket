import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { DebtsPanel } from "./DebtsView";

export const metadata: Metadata = { title: "Debts" };

// Debt management. LOCKED for the hackathon (lib/features.ts "debts"): sample numbers, actions off.
// Opens from the Debts tile in the services row. Demo states (mock data only): ?state=new | loading | error.
export default function DebtsPage() {
  return (
    <AppShell active="debts">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Debts</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">What you owe, a plan to clear it a bit at a time, and the day you’re free of it.</p>
        </header>
        <Suspense>
          <DebtsPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
