import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { EscrowPanel } from "./EscrowView";

export const metadata: Metadata = { title: "Escrow" };

// Escrow: buying and selling between people, like Binance P2P (Joshua, 6 Dec). Locked for the hackathon
// (lib/features.ts "escrow"): designed with sample deals, its actions show Coming soon.
// Demo states (mock data only): ?state=new | loading | error, #DL-0006 opens that deal.
export default function EscrowPage() {
  return (
    <AppShell active="escrow">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Escrow</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">Buy and sell with people safely. The money waits in the middle until the item arrives.</p>
        </header>
        <Suspense>
          <EscrowPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
