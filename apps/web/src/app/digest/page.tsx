import { PreviewNote } from "@/components/ui/PreviewNote";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { DigestPanel } from "./DigestView";

export const metadata: Metadata = { title: "Your week" };

// The weekly digest, kakeibo's weekly look back. Opens from "Your week" in the updates bell.
// Demo states (mock data only): ?state=new | loading | error.
export default function DigestPage() {
  return (
    <AppShell active="digest">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Your week</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">What came in, where it went, and what the exchange rate did. A look back before the next week starts.</p>
        </header>
        <PreviewNote className="mt-5" />
        <Suspense>
          <DigestPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
