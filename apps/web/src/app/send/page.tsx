import { PreviewNote } from "@/components/ui/PreviewNote";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { SendPanel } from "./SendView";

export const metadata: Metadata = { title: "Send money" };

// Send money, its own page (Joshua, 6 Dec: "Build a Send page"). Opens from Home's services row, the
// + menu and the desktop sidebar.
// Demo states (mock data only): ?state=new | loading | error, ?fail=send.
export default function SendPage() {
  return (
    <AppShell active="send">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <header className="enter">
          <h1 className="text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">Send money</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">USDC from your Spend pocket to any wallet, on Solana or another chain.</p>
        </header>
        <PreviewNote className="mt-5" />
        <Suspense>
          <SendPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
