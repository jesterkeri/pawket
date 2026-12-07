// Solana Actions (Blink) for the same invoice: the same transaction as /api/pay/<id>, in the Actions format.
import { handleBuild, handleInfo, optionsResponse } from "@/lib/pay/handlers";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  return handleInfo("action", (await params).id, new URL(request.url).origin);
}
export async function POST(request: Request, { params }: Ctx) {
  return handleBuild("action", (await params).id, request);
}
export const OPTIONS = () => optionsResponse();
