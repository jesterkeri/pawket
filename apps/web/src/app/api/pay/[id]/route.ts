// Solana Pay transaction request for one invoice. GET: label and icon. POST {account}: the transaction.
import { clientOf, defaultDeps, handleBuild, handleInfo, optionsResponse } from "@/lib/pay/handlers";

// The host stops a function at this many seconds. A request spends at most 51.5 s (see REQUEST_BUDGET_MS in handlers.ts).
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  return handleInfo("pay", (await params).id, new URL(request.url).origin, defaultDeps, clientOf(request));
}
export async function POST(request: Request, { params }: Ctx) {
  return handleBuild("pay", (await params).id, request);
}
export const OPTIONS = () => optionsResponse();
