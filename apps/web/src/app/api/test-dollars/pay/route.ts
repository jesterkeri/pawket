// POST { invoiceId, wallet }: test dollars for a client opening an open invoice. Devnet only. No account needed.
import { grantForInvoice } from "@/lib/testdollars/grant";
import { defaultDeps } from "@/lib/testdollars/deps";
import { MESSAGES } from "@/lib/testdollars/messages";
import { readBody } from "@/lib/read-body";

export const dynamic = "force-dynamic";

const MAX_BODY = 2048;
/** The body is a few dozen bytes: one that has not arrived by then is not coming. */
const BODY_DEADLINE_MS = 1_500;

export async function POST(request: Request): Promise<Response> {
  const bad = () => Response.json({ ok: false, message: MESSAGES.badRequest }, { status: 400 });
  let body: unknown;
  try {
    const text = await readBody(request, MAX_BODY, BODY_DEADLINE_MS);
    if (text === null) return bad();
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
