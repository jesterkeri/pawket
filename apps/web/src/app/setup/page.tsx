import type { Metadata } from "next";
import { Suspense } from "react";
import { SetupFlow } from "./SetupFlow";

export const metadata: Metadata = { title: "Set up Pawket" };

// Demo error state: /setup?fail=wallet (mock data only).
export default function SetupPage() {
  return (
    <Suspense>
      <SetupFlow />
    </Suspense>
  );
}
