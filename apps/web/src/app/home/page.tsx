import type { Metadata } from "next";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { HomeView } from "./HomeView";

export const metadata: Metadata = { title: "Home" };

// Demo states (mock data only): ?state=new | loading | error
export default function HomePage() {
  return (
    <AppShell active="home">
      <Suspense>
        <HomeView />
      </Suspense>
    </AppShell>
  );
}
