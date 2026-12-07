import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { WalletPanel } from "./WalletView";

export const metadata: Metadata = { title: "Your wallet" };

// Token safety + scam-token flag for the user's own wallet. Opens from Me and the bell.
// Demo states (mock data only): ?state=new | loading | error.
export default function WalletPage() {
  return (
    <AppShell active="wallet">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Your wallet</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">Every token in your wallet, checked with CoinGecko. Anyone can send you a token, so not all of them are safe.</p>
        </header>
        <Suspense>
          <WalletPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
