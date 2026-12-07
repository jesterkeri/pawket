// POST: the signed-in user's one-time 50 test dollars. Devnet only. No body.
import { session } from "@/lib/data/shared";
import { grantSignup } from "@/lib/testdollars/grant";
import { defaultDeps } from "@/lib/testdollars/deps";
import { MESSAGES } from "@/lib/testdollars/messages";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const s = await session();
  if (!s.ok) return Response.json({ ok: false, message: MESSAGES.signedOut }, { status: 401 });
  const deps = defaultDeps();
  if (!deps) return Response.json({ ok: false, message: MESSAGES.unavailable }, { status: 503 });
  const r = await grantSignup(deps, s.data.userId);
  return r.ok ? Response.json(r) : Response.json({ ok: false, message: r.message }, { status: r.status });
}
