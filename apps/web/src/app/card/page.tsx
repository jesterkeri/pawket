import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { CardPanel } from "./CardView";

export const metadata: Metadata = { title: "The Pawket card" };

// The Pawket card. LOCKED for the hackathon (lib/features.ts "card"): sample numbers, actions off.
// Opens from the Card tile in services and the card tile on Bills. Demo states: ?state=loading | error.
export default function CardPage() {
  return (
    <AppShell active="card">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">The Pawket card</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">Bills and subscriptions pay themselves from your Bills pocket. Everything else comes from Spend.</p>
        </header>
        <Suspense>
          <CardPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
