// Where a person starts, from what the server knows about them now: signed out goes to sign-in, an account whose
// wallet and settings are stored goes Home, anyone else to setup. Server only.
import { getProfile } from "@/lib/data/profile";
import { UNREACHABLE } from "@/lib/data/shared";
import { getWalletAddress } from "@/lib/data/wallet";

export type Entry = "/signin" | "/signin?error=unreachable" | "/setup" | "/home";

export async function entryPath(): Promise<Entry> {
  const wallet = await getWalletAddress();
  if (!wallet.ok) return wallet.reason === UNREACHABLE ? "/signin?error=unreachable" : "/signin";
  if (!wallet.data) return "/setup";
  const profile = await getProfile();
  if (!profile.ok) return profile.reason === UNREACHABLE ? "/signin?error=unreachable" : "/signin";
  return profile.data ? "/home" : "/setup";
}
