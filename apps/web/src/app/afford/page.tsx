import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { AffordView } from "./AffordView";

export const metadata: Metadata = { title: "Can I afford this?" };

// Demo: ?amount=60000 prefills; ?fail=1 shows the error state (mock data only).
// Mock answers: up to ₦400,000 = yes; up to ₦665,598 = yes but the laptop goal slips; more = no.
export default function AffordPage() {
  return (
    <AppShell active="afford">
      <Suspense>
        <AffordView />
      </Suspense>
    </AppShell>
  );
}
