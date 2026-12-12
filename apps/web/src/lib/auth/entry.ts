// Where a person starts, from what the server knows about them now: signed out goes to sign-in, an account whose
// wallet and settings are stored goes Home, anyone else to setup. Server only.
import { getProfile } from "@/lib/data/profile";
import { SIGNED_OUT, UNREACHABLE } from "@/lib/data/shared";
import { getWalletAddress } from "@/lib/data/wallet";

export type Entry = "/signin" | "/signin?error=unreachable" | "/signin?error=failed" | "/setup" | "/home";

/** Only a signed-out person goes to the plain sign-in page; a signed-in one whose data could not be read is told why. */
const failed = (reason: string): Entry => (reason === SIGNED_OUT ? "/signin" : reason === UNREACHABLE ? "/signin?error=unreachable" : "/signin?error=failed");

export async function entryPath(): Promise<Entry> {
  const wallet = await getWalletAddress();
  if (!wallet.ok) return failed(wallet.reason);
  if (!wallet.data) return "/setup";
  const profile = await getProfile();
  if (!profile.ok) return failed(profile.reason);
  return profile.data ? "/home" : "/setup";
}
