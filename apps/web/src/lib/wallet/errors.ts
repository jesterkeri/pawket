// Turns any wallet error into one plain-English sentence for a person who has never used crypto.
// Passkey cancelled, passkeys not supported on this device, and network problems are named first;
// everything else falls back to the SDK's own plain-English text.
import type { WalletFailure } from "./types";

type Core = typeof import("@lazorkit/wallet/core");

export function explain(core: Core, error: unknown): string {
  const kind = core.errorKind(error);
  const name = (error as { name?: string } | null)?.name ?? "";
  if (kind === "rejected" || name === "NotAllowedError") {
    return "You closed the passkey prompt, so nothing was done. Try again when you are ready.";
  }
  if (kind === "unavailable") {
    return "This browser or device can't use passkeys. Try Chrome, Safari or Edge on a phone or computer with a screen lock.";
  }
  if (kind === "config") {
    return "Passkeys can't run on this web address. Open the app on its normal https address and try again.";
  }
  if (kind === "network") {
    return "We couldn't reach the network. Check your connection and try again.";
  }
  if (kind === "tx-unknown") {
    return "We're still checking whether that went through. Wait a moment before trying again.";
  }
  try {
    return core.describeError(error).message;
  } catch {
    return "Something went wrong with your wallet. Please try again.";
  }
}

export function fail(core: Core, error: unknown): WalletFailure {
  return { ok: false, reason: explain(core, error) };
}
