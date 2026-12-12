// Where a person starts, from what the server knows about them now: signed out goes to sign-in, an account whose
// wallet and settings are stored goes Home, anyone else to setup. Server only.
import { getProfile } from "@/lib/data/profile";
import { SIGNED_OUT, UNREACHABLE } from "@/lib/data/shared";
import { getWalletAddress } from "@/lib/data/wallet";
import { supabaseEnvOrNull } from "@/lib/supabase/env";

export type Entry = "/signin" | "/signin?error=config" | "/signin?error=unreachable" | "/signin?error=account" | "/setup" | "/home";

/** Only a signed-out person goes to the plain sign-in page; a signed-in one whose account could not be read is told so. */
const failed = (reason: string): Entry => (reason === SIGNED_OUT ? "/signin" : reason === UNREACHABLE ? "/signin?error=unreachable" : "/signin?error=account");

export async function entryPath(): Promise<Entry> {
  // a server without its Supabase settings cannot sign anyone in; that is not a service that could not be reached
  if (!supabaseEnvOrNull()) return "/signin?error=config";
  const wallet = await getWalletAddress();
  if (!wallet.ok) return failed(wallet.reason);
  if (!wallet.data) return "/setup";
  const profile = await getProfile();
  if (!profile.ok) return failed(profile.reason);
  return profile.data ? "/home" : "/setup";
}
