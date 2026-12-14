import type { Metadata } from "next";
import { Suspense } from "react";
import { PreviewNote } from "@/components/ui/PreviewNote";
import { AppShell } from "@/components/shell/AppShell";
import { AffordView } from "./AffordView";

export const metadata: Metadata = { title: "Can I afford this?" };

// Demo: ?amount=60000 prefills; ?fail=1 shows the error state (mock data only).
// Mock answers: up to ₦400,000 = yes; up to ₦665,598 = yes but the laptop goal slips; more = no.
export default function AffordPage() {
  return (
    <AppShell active="afford">
      <main className="mx-auto w-full max-w-[1100px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Can I afford this?</h1>
          <p className="mt-2 max-w-[540px] text-[15px] text-muted">Check a purchase, or any change, before it happens. We look at what’s left after your bills, tax and goals.</p>
        </header>
        <PreviewNote className="mt-5" />
        <Suspense>
          <AffordView />
        </Suspense>
      </main>
    </AppShell>
  );
}
