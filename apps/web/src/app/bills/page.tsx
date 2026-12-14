import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { PreviewNote } from "@/components/ui/PreviewNote";
import { MoneyHeader } from "@/components/shell/MoneyHeader";
import { BillsPanel } from "./BillsView";

export const metadata: Metadata = { title: "Bills" };

// Demo states (mock data only): ?state=new | loading | error, ?fail=save, ?add=1 opens "Add a bill".
export default function BillsPage() {
  return (
    <AppShell active="bills">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <MoneyHeader active="bills" />
        <PreviewNote className="mt-5" />
        <Suspense>
          <BillsPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
