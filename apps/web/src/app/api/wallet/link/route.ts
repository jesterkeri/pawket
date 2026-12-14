// POST { address, account, nonce, credentialId, signature, clientDataJsonBase64, authenticatorDataBase64 }: links the
// passkey wallet to the signed-in account when its passkey signed the account's challenge (see lib/walletlink).
import { finishLink, LINK_MESSAGES } from "@/lib/walletlink/link";
import { answer, linkDeps, signedInBody } from "@/lib/walletlink/server";

export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const deps = linkDeps(performance.now());
  if (!deps) return answer({ ok: false, status: 503, message: LINK_MESSAGES.unavailable });
  const r = await signedInBody(request);
  if ("ok" in r) return answer(r);
  return answer(await finishLink(deps, r.userId, r.body));
}
