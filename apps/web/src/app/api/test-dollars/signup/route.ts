// POST: the signed-in user's one-time 50 test dollars. Devnet only. Body: { wallet } (the passkey wallet's account,
// whose vault the user recorded as their wallet).
import { UNREACHABLE, session } from "@/lib/data/shared";
import { grantSignup, onDevnet } from "@/lib/testdollars/grant";
import { defaultDeps } from "@/lib/testdollars/deps";
import { MESSAGES } from "@/lib/testdollars/messages";
import { readBody } from "@/lib/read-body";

/** Longest the sign-in check may take; the grant's budgets count from the request's start, so all ends inside 60 s. */
const SESSION_DEADLINE_MS = 8_000;

/** The body is a few dozen bytes: one larger, or not here by then, is not a request from Pawket. */
const MAX_BODY = 2048;
const BODY_DEADLINE_MS = 1_500;

/** The platform limit every budget here assumes. */
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const start = performance.now();
  // Configuration and network first: on a deployment without test dollars, nobody's sign-in state matters.
  const deps = defaultDeps(start);
  if (!deps || !(await onDevnet(deps.chain))) return Response.json({ ok: false, message: MESSAGES.unavailable }, { status: 503 });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), SESSION_DEADLINE_MS)));
  const s = await Promise.race([session(), late]).finally(() => clearTimeout(timer));
  if (s === "late") return Response.json({ ok: false, message: MESSAGES.busy }, { status: 503 });
  if (!s.ok && s.reason === UNREACHABLE) return Response.json({ ok: false, message: MESSAGES.unreachable }, { status: 503 });
  if (!s.ok) return Response.json({ ok: false, message: MESSAGES.signedOut }, { status: 401 });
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
  const { wallet } = body as Record<string, unknown>;
  const r = await grantSignup(deps, s.data.userId, wallet);
  return r.ok ? Response.json(r) : Response.json({ ok: false, message: r.message }, { status: r.status });
}
