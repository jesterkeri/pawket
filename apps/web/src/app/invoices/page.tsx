import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { InvoicesPanel } from "./InvoicesView";

export const metadata: Metadata = { title: "Invoices" };

// Demo states (mock data only): ?state=new | loading | error, ?fail=remind | cancel | send,
// #INV-0013 opens that invoice.
export default function InvoicesPage() {
  return (
    <AppShell active="invoices">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Invoices</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">Ask for what you’re owed, and see what’s on its way.</p>
        </header>
        <Suspense>
          <InvoicesPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
