import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { MoneyHeader } from "@/components/shell/MoneyHeader";
import { ActivityPanel } from "./ActivityView";

export const metadata: Metadata = { title: "Activity" };

// Demo states (mock data only): ?state=new | loading | error, ?pocket=bills|tax|goals|buffer|spend filters.
export default function ActivityPage() {
  return (
    <AppShell active="activity">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <MoneyHeader active="activity" />
        <Suspense>
          <ActivityPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
