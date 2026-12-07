// POST { invoiceId, wallet }: test dollars for a client opening an open invoice. Devnet only. No account needed.
import { grantForInvoice } from "@/lib/testdollars/grant";
import { defaultDeps } from "@/lib/testdollars/deps";
import { MESSAGES } from "@/lib/testdollars/messages";

export const dynamic = "force-dynamic";

const MAX_BODY = 2048;

export async function POST(request: Request): Promise<Response> {
  const bad = () => Response.json({ ok: false, message: MESSAGES.badRequest }, { status: 400 });
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return bad();
    body = JSON.parse(text);
  } catch {
    return bad();
  }
  if (typeof body !== "object" || body === null) return bad();
  const { invoiceId, wallet } = body as Record<string, unknown>;
  const deps = defaultDeps();
  if (!deps) return Response.json({ ok: false, message: MESSAGES.unavailable }, { status: 503 });
  const r = await grantForInvoice(deps, invoiceId, wallet);
  return r.ok ? Response.json(r) : Response.json({ ok: false, message: r.message }, { status: r.status });
}
