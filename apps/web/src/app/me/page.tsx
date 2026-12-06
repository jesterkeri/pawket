import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { MePanel } from "./MeView";

export const metadata: Metadata = { title: "Me" };

// Me = profile and settings (Joshua, 6 Dec: "profile = settings").
// Demo states (mock data only): ?state=loading | error, ?fail=country | order,
// #funding-order opens the funding order (Home links there).
export default function MePage() {
  return (
    <AppShell active="me">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Me</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">Your wallet, your Pawket and how the app works for you.</p>
        </header>
        <Suspense>
          <MePanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
