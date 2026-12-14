import { PreviewNote } from "@/components/ui/PreviewNote";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { TaxPanel } from "./TaxView";

export const metadata: Metadata = { title: "Tax" };

// Tax: preparation and records only; Pawket never files or pays for you. Every number shows its
// source and "an estimate, not tax advice".
// Demo states (mock data only): ?state=new | loading | error, ?year=2025 or ?country=GB (refused),
// ?fail=share | send.
export default function TaxPage() {
  return (
    <AppShell active="tax">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Tax</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">What you’ll likely owe this year, how it’s worked out, and what to do about it.</p>
        </header>
        <PreviewNote className="mt-5" />
        <Suspense>
          <TaxPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
