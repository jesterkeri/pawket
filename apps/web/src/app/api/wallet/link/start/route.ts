// POST { address, account }: a challenge for the signed-in account to link this passkey wallet (see lib/walletlink).
import { startLink, LINK_MESSAGES } from "@/lib/walletlink/link";
import { answer, linkDeps, signedInBody } from "@/lib/walletlink/server";

export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const deps = linkDeps(performance.now());
  if (!deps) return answer({ ok: false, status: 503, message: LINK_MESSAGES.unavailable });
  const r = await signedInBody(request);
  if ("ok" in r) return answer(r);
  return answer(await startLink(deps.store, r.userId, r.body));
}
