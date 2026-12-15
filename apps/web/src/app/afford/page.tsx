import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { AffordView } from "./AffordView";

export const metadata: Metadata = { title: "Can I afford this?" };

// The account's own numbers (services/read/afford.ts). ?amount=60000 fills in the amount.
export default function AffordPage() {
  return (
    <AppShell active="afford">
      <main className="mx-auto w-full max-w-[1100px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Can I afford this?</h1>
          <p className="mt-2 max-w-[540px] text-[15px] text-muted">Check a purchase, or any change, before it happens. We look at what’s left after your bills, tax and goals.</p>
        </header>
        <Suspense>
          <AffordView />
        </Suspense>
      </main>
    </AppShell>
  );
}
