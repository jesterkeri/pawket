import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { ArrowLeft } from "@/components/ui/icons";
import { NewInvoice } from "./NewInvoice";

export const metadata: Metadata = { title: "New invoice" };

// Demo states (mock data only): ?draft=INV-0014 edits that draft, ?fail=save.
export default function NewInvoicePage() {
  return (
    <AppShell active="invoices">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-8 lg:px-10 lg:pt-10">
        <header className="enter">
          <Link href="/invoices" className="state -ml-2 inline-flex h-10 items-center gap-1.5 rounded-full px-2 text-[14px] font-medium text-muted">
            <ArrowLeft /> Invoices
          </Link>
          <h1 className="mt-2 text-[34px] font-medium leading-[1.08] tracking-[-0.035em] lg:text-[40px]">New invoice</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted lg:mt-2">Say what you did and what it costs. Pawket turns it into a link your client can pay.</p>
        </header>
        <Suspense>
          <NewInvoice />
        </Suspense>
      </main>
    </AppShell>
  );
}
