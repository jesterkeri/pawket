import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { MoneyHeader } from "@/components/shell/MoneyHeader";
import { SplitPanel } from "./SplitView";

export const metadata: Metadata = { title: "Split" };

// The split: each pocket's share of every payment and the order they fill. A Money tab (Joshua, 6 Dec:
// "Money, Tax keeps its share"); Tax keeps a shortcut to its own share.
// Demo states (mock data only): ?state=loading | error, ?fail=split | order.
export default function SplitPage() {
  return (
    <AppShell active="split">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <MoneyHeader active="split" />
        <Suspense>
          <SplitPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
