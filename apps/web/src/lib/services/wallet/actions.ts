"use server";

import { getProfile } from "@/lib/data/profile";
import { getWalletAddress, hideToken as saveHidden, listHiddenTokens, unhideToken as saveUnhidden } from "@/lib/data/wallet";
import { checkWallet } from "@/lib/live/wallet";
import type { WalletPage } from "@/lib/mock";

// Server side of the wallet screen. Each action returns a result instead of throwing, because Next hides the
// message of an error thrown out of a server action in production. ./index.ts turns a failure back into an Error.

export type WalletActionResult<T> = { ok: true; data: T } | { ok: false; reason: string };

const NO_WALLET = "You don’t have a wallet yet. Set it up from Home, then check back here.";

/** The signed-in user's wallet, checked now, with the tokens they hid left out. */
export async function loadWallet(): Promise<WalletActionResult<WalletPage>> {
  const addr = await getWalletAddress();
  if (!addr.ok) return { ok: false, reason: addr.reason };
  if (!addr.data) return { ok: false, reason: NO_WALLET };
  // the profile only gives the currency values are shown in: without it (setup not finished, or not readable just now)
  // the wallet is still checked, in US dollars
  const profile = await getProfile();
  const currency = profile.ok && profile.data ? profile.data.currency : "USD";
  const hidden = await listHiddenTokens();
  if (!hidden.ok) return { ok: false, reason: hidden.reason };
  const checked = await checkWallet(addr.data, { currency });
  if (!checked.ok) return { ok: false, reason: checked.error.message };
  const skip = new Set(hidden.data);
  // only tokens still held count as hidden, so "N hidden" is true of this wallet
  const held = checked.data.tokens.filter((t) => skip.has(t.id)).map((t) => t.id);
  return { ok: true, data: { ...checked.data, tokens: checked.data.tokens.filter((t) => !skip.has(t.id)), hidden: held } };
}

export async function hideTokenAction(id: string): Promise<WalletActionResult<{ id: string }>> {
  const r = await saveHidden(id);
  return r.ok ? { ok: true, data: r.data } : { ok: false, reason: r.reason };
}

/** Show tokens again. Each is removed from the hidden list; the first failure stops and is reported. */
export async function unhideTokensAction(ids: string[]): Promise<WalletActionResult<{ ids: string[] }>> {
  for (const id of ids) {
    const r = await saveUnhidden(id);
    if (!r.ok) return { ok: false, reason: r.reason };
  }
  return { ok: true, data: { ids } };
}
