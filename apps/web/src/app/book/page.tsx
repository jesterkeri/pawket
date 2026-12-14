import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { PreviewNote } from "@/components/ui/PreviewNote";
import { MoneyHeader } from "@/components/shell/MoneyHeader";
import { BookPanel } from "./BookView";

export const metadata: Metadata = { title: "Book" };

// The book: what the Spend pocket went on, in kakeibo's four groups. A Money tab (Joshua, 7 Dec:
// "book should be in money page"). Demo states (mock data only): ?state=new | loading | error.
export default function BookPage() {
  return (
    <AppShell active="book">
      <main className="mx-auto w-full max-w-[1180px] px-4 pt-10 lg:px-10 lg:pt-12">
        <MoneyHeader active="book" />
        <PreviewNote className="mt-5" />
        <Suspense>
          <BookPanel />
        </Suspense>
      </main>
    </AppShell>
  );
}
