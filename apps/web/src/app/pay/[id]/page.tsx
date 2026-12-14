import type { Metadata } from "next";
import { Suspense } from "react";
import { PayView } from "./PayView";

export const metadata: Metadata = { title: "Pay" };
// The page's server actions (reading the invoice, building the payment) run under this page's limit: the same 60 s as
// the pay routes, which the browser waits a little longer than.
export const maxDuration = 60;

// The public pay page a client opens from an invoice's link (no sign-in).
// A real invoice's link is /pay/<invoice id>. Sample invoices (/pay/INV-...) are a preview on sample data:
// ?state=paid | cancelled | missing | scam, ?fail=pay, ?reject=1.
export default function PayPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense>
      <PayFor params={params} />
    </Suspense>
  );
}

// reads the invoice id inside the Suspense boundary, so the page shell can render first
async function PayFor({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PayView id={decodeURIComponent(id)} />;
}
