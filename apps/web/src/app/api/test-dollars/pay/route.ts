// POST { invoiceId, wallet }: test dollars for a client opening an open invoice. Devnet only. No account needed.
import { grantForInvoice, onDevnet } from "@/lib/testdollars/grant";
import { defaultDeps } from "@/lib/testdollars/deps";
import { MESSAGES } from "@/lib/testdollars/messages";
import { readBody } from "@/lib/read-body";

const MAX_BODY = 2048;
/** The body is a few dozen bytes: one that has not arrived by then is not coming. */
const BODY_DEADLINE_MS = 1_500;

/** The platform limit every budget here assumes. */
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const start = performance.now();
  const unavailable = () => Response.json({ ok: false, message: MESSAGES.unavailable }, { status: 503 });
  // Availability before anything else, the body included: an unconfigured deployment, or an RPC that is not devnet,
  // answers unavailable whatever was sent.
  const deps = defaultDeps(start);
  if (!deps || !(await onDevnet(deps.chain))) return unavailable();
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
  const r = await grantForInvoice(deps, invoiceId, wallet);
  return r.ok ? Response.json(r) : Response.json({ ok: false, message: r.message }, { status: r.status });
}
