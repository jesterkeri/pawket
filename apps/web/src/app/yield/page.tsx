import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { MoneyHeader } from "@/components/shell/MoneyHeader";
import { YieldPanel } from "./YieldView";

export const metadata: Metadata = { title: "Yield" };

// Yield on savings (USDC only). The 4th Money tab (Joshua, 6 Dec). Locked for the hackathon.
// Demo states (mock data only): ?state=new | loading | error.
export default function YieldPage() {
  return (
    <AppShell active="yield">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <MoneyHeader active="yield" />
        <Suspense>
          <YieldPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
