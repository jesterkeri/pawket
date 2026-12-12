import type { Metadata } from "next";
import { Suspense } from "react";
import { SetupFlow } from "./SetupFlow";

export const metadata: Metadata = { title: "Set up Pawket" };

export default function SetupPage() {
  return (
    <Suspense>
      <SetupFlow />
    </Suspense>
  );
}
