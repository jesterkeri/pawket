import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { PreviewNote } from "@/components/ui/PreviewNote";
import { MoneyHeader } from "@/components/shell/MoneyHeader";
import { GoalsPanel } from "./GoalsView";

export const metadata: Metadata = { title: "Goals" };

// Demo states (mock data only): ?state=new | loading | error, ?fail=save | move | delete, ?add=1 opens "Add a goal",
// #goal_laptop opens that goal.
export default function GoalsPage() {
  return (
    <AppShell active="goals">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <MoneyHeader active="goals" />
        <PreviewNote className="mt-5" />
        <Suspense>
          <GoalsPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
