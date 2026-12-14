import type { WalletPage } from "@/lib/mock";
import { hideTokenAction, loadWallet, unhideTokensAction, type WalletActionResult } from "./actions";

// Real versions of getWallet and mockHideToken (lib/mock). Safe to import from a client component: the work
// runs in the server actions. A failure becomes an Error carrying the plain-English reason, as the page expects.

function value<T>(r: WalletActionResult<T>): T {
  if (!r.ok) throw new Error(r.reason);
  return r.data;
}

/** The signed-in user's wallet page. Tokens they hid are left out. Throws with a plain reason when there is no wallet or a check fails. */
export async function getWallet(): Promise<WalletPage> {
  return value(await loadWallet());
}

/** Hides a token from Pawket's view. Nothing is sent, signed or swapped. */
export async function hideToken(id: string): Promise<{ ok: true; id: string }> {
  return { ok: true, id: value(await hideTokenAction(id)).id };
}

/** Shows hidden tokens again. The page's "Show them again" needs to call this, then load the wallet again. */
export async function unhideTokens(ids: string[]): Promise<{ ok: true; ids: string[] }> {
  return { ok: true, ids: value(await unhideTokensAction(ids)).ids };
}
