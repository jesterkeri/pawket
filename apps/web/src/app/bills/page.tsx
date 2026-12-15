import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { MoneyHeader } from "@/components/shell/MoneyHeader";
import { BillsPanel } from "./BillsView";

export const metadata: Metadata = { title: "Bills" };

// The bills saved to the account (services/read/bills.ts). Demo states (sample data only): ?state=new | loading | error, ?fail=save, ?add=1 opens "Add a bill".
export default function BillsPage() {
  return (
    <AppShell active="bills">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <MoneyHeader active="bills" />
        <Suspense>
          <BillsPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
