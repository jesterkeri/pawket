// Solana Pay transaction request for one invoice. GET: label and icon. POST {account}: the transaction.
import { handleBuild, handleInfo, optionsResponse } from "@/lib/pay/handlers";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  return handleInfo("pay", (await params).id, new URL(request.url).origin);
}
export async function POST(request: Request, { params }: Ctx) {
  return handleBuild("pay", (await params).id, request);
}
export const OPTIONS = () => optionsResponse();
