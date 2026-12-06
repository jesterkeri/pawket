import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { BillsView } from "./BillsView";

export const metadata: Metadata = { title: "Bills" };

// Demo states (mock data only): ?state=new | loading | error, and ?fail=save to see saving a bill fail.
export default function BillsPage() {
  return (
    <AppShell active="bills">
      <Suspense>
        <BillsView />
      </Suspense>
    </AppShell>
  );
}
