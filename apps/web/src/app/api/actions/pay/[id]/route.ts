// Solana Actions (Blink) for the same invoice: the same transaction as /api/pay/<id>, in the Actions format.
import { clientOf, defaultDeps, handleBuild, handleInfo, optionsResponse } from "@/lib/pay/handlers";

// The host stops a function at this many seconds. A request spends at most 51.5 s (see REQUEST_BUDGET_MS in handlers.ts).
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  return handleInfo("action", (await params).id, new URL(request.url).origin, defaultDeps, clientOf(request));
}
export async function POST(request: Request, { params }: Ctx) {
  return handleBuild("action", (await params).id, request);
}
export const OPTIONS = () => optionsResponse();
