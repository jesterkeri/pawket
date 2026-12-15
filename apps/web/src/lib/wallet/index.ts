// Passkey wallet for Pawket, on Solana devnet, via LazorKit (embedded mode).
// Client-side only: every function loads the SDK on first call, so nothing here runs during SSR.
// The user's address is the smart wallet's VAULT (the account that holds the funds and signs
// as `owner` when LazorKit executes an instruction for it). No seed phrase or user key exists.
import type { TransactionInstruction } from "@solana/web3.js";
import { fail, isTooLarge } from "./errors";
import type { SendResult, WalletResult } from "./types";

export type { SendResult, WalletResult } from "./types";

type Core = typeof import("@lazorkit/wallet/core");
type Client = import("@lazorkit/wallet/core").LazorkitClient;

// "create" lets the SDK make a new passkey if the user has none here; "connect" never does.
let intent: "create" | "connect" = "connect";
// Set when the device refused to make a passkey because it holds one LazorKit asked it to refuse (a passkey of this app
// it has seen here, such as the last person's on a shared computer).
let refusedAsKnown = false;
let loaded: Promise<{ core: Core; client: Client }> | null = null;
// Permanent: every passkey and wallet is bound to it. Never derive it from location.
const RP_ID = process.env.NEXT_PUBLIC_WALLET_RP_ID || "localhost";

/** Why the wallet did not start, in words (the SDK's own text is not for people). */
const WALLET_START = "The wallet couldn't start. Check your connection and try again.";

function setup() {
  if (typeof window === "undefined") throw new Error("The wallet only runs in the browser.");
  loaded ??= import("@lazorkit/wallet/core").then((core) => {
    // Pawket's own relayer (app/api/relay) unless another is set: LazorKit's default devnet relayer refuses every
    // request without an API key since 15 Dec.
    const relayer = process.env.NEXT_PUBLIC_RELAYER_URL || `${window.location.origin}/api/relay`;
    const base = core.builtinEmbeddedUi();
    const client = core.createLazorkitClient({
      mode: "embedded",
      rpId: RP_ID,
      appName: "Pawket",
      cluster: "devnet",
      rpcUrl: process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com",
      paymasterConfig: { paymasterUrl: relayer },
      // Pawket shows its own review screen, so skip the SDK's.
      confirm: false,
      ui: {
        progress: (step) => base.progress(step),
        chooseWallet: (choices) => base.chooseWallet(choices),
        reviewTransaction: (review) => base.reviewTransaction(review),
        close: () => base.close(),
        // No passkey found: create one only when the caller asked for a new wallet, and never
        // loop: after a failed wallet creation, stop and let the caller show the error.
        noPasskey: async (ctx) => {
          if (ctx.notice === "exists") refusedAsKnown = true;
          return intent === "create" && !ctx.notice ? { action: "create", name: ctx.suggestedName } : { action: "not-now" };
        },
      },
    });
    return { core, client };
  }).catch((e: unknown) => {
    // a failed start (a dropped connection while loading, say) is tried again next time, not kept
    loaded = null;
    throw e;
  });
  return loaded;
}

async function run(wanted: "create" | "connect"): Promise<WalletResult> {
  let ctx;
  try {
    ctx = await setup();
  } catch {
    return { ok: false, reason: WALLET_START };
  }
  intent = wanted;
  refusedAsKnown = false;
  try {
    const wallet = await ctx.client.connect();
    const address = wallet.vaultPda ?? ctx.client.getState().address;
    if (!address) return { ok: false, reason: "Your wallet was made but its address could not be read. Try again." };
    // the wallet account the vault belongs to, and this passkey's credential: what linking the wallet to the account
    // proves (the server checks the passkey's signature against the key stored on chain for them)
    return { ok: true, address, account: wallet.smartWallet, credentialId: wallet.credentialId };
  } catch (e) {
    if (refusedAsKnown) {
      // forget the passkeys LazorKit has seen here, so the next try is not refused the same way
      await disconnectWallet();
      return { ok: false, reason: KNOWN_PASSKEY };
    }
    return fail(ctx.core, e);
  }
}

/** Why a new passkey was not made when the device already held one this browser had seen. */
export const KNOWN_PASSKEY =
  "This device already has a Pawket passkey from an earlier sign-in, so it didn’t make a new one. Pawket has cleared that from this browser: press Try again to make yours.";

/** First sign-in on this device: asks for a passkey and creates the wallet if none exists. */
export const createWallet = (): Promise<WalletResult> => run("create");

/** Returning user: signs in with an existing passkey. Never creates a new one. */
export const connectWallet = (): Promise<WalletResult> => run("connect");

/** Forgets what LazorKit keeps in this browser for the next person here (a shared computer): the connected wallet (kept
 *  across reloads), the passkeys it has seen (which it would ask the device to refuse when a new one is made), passkeys
 *  still waiting for their wallet, and its stored keys. The passkeys and wallets themselves stay. Best effort. */
export async function disconnectWallet(): Promise<void> {
  try {
    const ctx = await setup();
    await ctx.client.disconnect();
    ctx.core.forgetEmbeddedDevice(RP_ID);
    await ctx.core.forgetStoredKeys();
  } catch {
    // nothing stored, or the SDK could not load: there is nothing to forget
  }
}

/** What the passkey's signature over a message is, as the server checks it (LazorKit's signMessage). */
export type Signed = { signature: string; clientDataJsonBase64: string; authenticatorDataBase64: string };

/** One passkey prompt: the connected wallet's passkey signs `message` (LazorKit signs it under its own message tag, so
 *  the signature can never approve a transaction). */
export async function signMessage(message: string): Promise<{ ok: true; signed: Signed } | { ok: false; reason: string }> {
  let ctx;
  try {
    ctx = await setup();
  } catch {
    return { ok: false, reason: WALLET_START };
  }
  try {
    const r = await ctx.client.signMessage(message);
    return { ok: true, signed: { signature: r.signature, clientDataJsonBase64: r.clientDataJsonBase64, authenticatorDataBase64: r.authenticatorDataBase64 } };
  } catch (e) {
    return fail(ctx.core, e);
  }
}

/**
 * Executes `instructions` from the user's smart wallet. One passkey prompt; fees are paid by the
 * relayer. Instructions that need the user as `owner: Signer` must name the vault address
 * (the address returned above) as that signer.
 */
export async function signAndSend(instructions: TransactionInstruction[]): Promise<SendResult> {
  let ctx;
  try {
    ctx = await setup();
  } catch {
    return { ok: false, reason: WALLET_START };
  }
  try {
    const signature = await ctx.client.signAndSend({ instructions });
    return { ok: true, signature };
  } catch (e) {
    return isTooLarge(e) ? { ...fail(ctx.core, e), tooLarge: true } : fail(ctx.core, e);
  }
}
