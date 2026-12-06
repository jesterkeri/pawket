import type { Metadata } from "next";
import { Suspense } from "react";
import { SignupFlow } from "./SignupFlow";

export const metadata: Metadata = { title: "Get started" };

// ?fail=google | email | wallet shows that step's error state (mock data only); read on the client.
export default function SignupPage() {
  return (
    <Suspense>
      <SignupFlow />
    </Suspense>
  );
}
