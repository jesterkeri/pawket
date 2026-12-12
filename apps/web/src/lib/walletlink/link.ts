// Linking a passkey wallet to a Pawket account, only on proof that the account's passkey controls it. Server only.
//
// 1. start: the signed-in account names its wallet (the vault and the LazorKit wallet account whose vault it is) and
//    gets a challenge for that account and vault, single use, for 5 minutes (database: 20261212130000_wallet_links.sql).
// 2. The browser has the passkey sign linkMessage(vault, challenge) with LazorKit's signMessage.
// 3. finish: the signature is checked against the key stored on chain for that wallet (verifyWalletMessage: never a key
//    the browser sends), under Pawket's relying party and origin; only then is the challenge used and the wallet linked.
//    One vault belongs to one account: a vault already linked to another account is refused, and that account's link
//    and grant are untouched.
import { PublicKey } from "@solana/web3.js";
import { lazorkitVault } from "@/lib/testdollars/chain";

export type LinkStore = {
  /** A new challenge id, or null when the account has too many open. */
  challenge(userId: string, address: string): Promise<string | null>;
  /** Whether this account has this challenge open for this vault. */
  isOpen(userId: string, address: string, nonce: string): Promise<boolean>;
  link(userId: string, address: string, account: string, nonce: string): Promise<string>;
};

/** What LazorKit's signMessage returns, as the browser sends it on. */
export type Signed = { signature: string; clientDataJsonBase64: string; authenticatorDataBase64: string };

/** True only when the passkey with `credentialId` on the wallet `account` signed `message` (the key read from chain), and
 *  `account` is a wallet of LazorKit's devnet v2 program (the program whose vault `address` is). */
/** true: the passkey controls the wallet; false: not shown; "unusable": it does, but the wallet is not one Pawket can
 *  use (no v2 wallet, or a vault it cannot spend from). */
export type Verify = (p: { message: string; account: string; credentialId: string; signed: Signed }) => Promise<boolean | "unusable">;

export type LinkResult = { ok: true; data: Record<string, string> } | { ok: false; status: number; message: string };

/** Thrown by a Verify whose node is not devnet: linking is not set up right on this server (not a passing fault). */
export class NotDevnetError extends Error {
  override name = "NotDevnetError";
}

export const LINK_MESSAGES = {
  unavailable: "Linking a wallet isn't set up on this server yet.",
  // the request names the account it was made for, and another one is signed in now (another tab signed in)
  otherAccount: "You're now signed in to a different account, so nothing was linked. Reload the page to continue.",
  signedOut: "You're signed out. Sign in again to link your wallet.",
  unreachable: "We can't check your sign-in right now. Try again in a moment.",
  badRequest: "That request didn't look right. Reload the page and try again.",
  notPasskeyWallet: "That isn't a Pawket passkey wallet. Set up your wallet in Pawket, then try again.",
  tooMany: "Too many tries to link a wallet. Wait five minutes, then try again.",
  // also what a just-made wallet gets while the node has not seen it yet, so it says only what is known
  notProven: "Pawket couldn't confirm on the network that this passkey controls this wallet, so it wasn't linked. If you just made the wallet, wait a moment and try again.",
  expired: "That link request expired or was already used. Try again.",
  // the account's current wallet has sign-up test dollars on the way: it keeps them until that settles
  grantPending: "Your test dollars for your current wallet aren't confirmed yet, so your wallet can't change just now. Try again in a few minutes.",
  vaultPending: "Test dollars sent to this wallet earlier aren't confirmed yet, so it can't be linked just now. Try again in a few minutes.",
  taken: "This wallet is already linked to another Pawket account. Sign in to that account, or set up a separate wallet for this one.",
  busy: "We couldn't link your wallet just now. Try again in a moment.",
  // the passkey does control it, but it is no v2 wallet or its vault is not one it can spend from: waiting won't help
  unusable: "This wallet can't be used with Pawket, so it wasn't linked. Set up a new wallet in Pawket, then try again.",
} as const;

/** The exact words the passkey signs. The challenge id ties them to one account (it was issued to it) and they name the
 *  vault, so a signature links only that vault to only that account, once. */
export const linkMessage = (address: string, nonce: string) =>
  `Pawket: link this wallet to your Pawket account.\nWallet: ${address}\nCode: ${nonce}`;

const refuse = (status: number, message: string): LinkResult => ({ ok: false, status, message });

/** Solana's canonical text for a key, or null (canonical, so one wallet cannot pass as two). */
function key(v: unknown): PublicKey | null {
  if (typeof v !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v)) return null;
  try {
    const k = new PublicKey(v);
    return k.toBase58() === v ? k : null;
  } catch {
    return null;
  }
}

/** The vault and the wallet account it is the vault of, or null. */
function wallet(body: Record<string, unknown>): { address: string; account: string } | null {
  const address = key(body.address);
  const account = key(body.account);
  return address && account && lazorkitVault(account).equals(address) ? { address: address.toBase58(), account: account.toBase58() } : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const b64 = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && BASE64.test(v);

function logFailure(what: string, e: unknown) {
  // never the error's text: it can carry addresses or keys
  console.error(`wallet link: ${what} (${e instanceof Error ? e.name : typeof e})`);
}

/** Step 1: a challenge for this account to link this vault. */
/** A request that names the account it was made for (body.user) is refused when another account is signed in now. */
const otherAccount = (userId: string, body: Record<string, unknown>) => body.user !== undefined && body.user !== userId;

export async function startLink(store: LinkStore, userId: string, body: Record<string, unknown>): Promise<LinkResult> {
  if (otherAccount(userId, body)) return refuse(409, LINK_MESSAGES.otherAccount);
  const w = wallet(body);
  if (!w) return refuse(400, LINK_MESSAGES.notPasskeyWallet);
  let nonce: string | null;
  try {
    nonce = await store.challenge(userId, w.address);
  } catch (e) {
    logFailure("could not make a challenge", e);
    return refuse(503, LINK_MESSAGES.busy);
  }
  if (!nonce) return refuse(429, LINK_MESSAGES.tooMany);
  return { ok: true, data: { nonce, message: linkMessage(w.address, nonce) } };
}

/** Step 3: link the vault, if this account's passkey signed this account's challenge for it. */
/** settle: settles old test-dollar reservations from the chain (testdollars/grant.ts settleStale), never throws. */
export async function finishLink(deps: { store: LinkStore; verify: Verify; settle?: () => Promise<void> }, userId: string, body: Record<string, unknown>): Promise<LinkResult> {
  if (otherAccount(userId, body)) return refuse(409, LINK_MESSAGES.otherAccount);
  const w = wallet(body);
  if (!w) return refuse(400, LINK_MESSAGES.notPasskeyWallet);
  const { nonce, credentialId, signature, clientDataJsonBase64, authenticatorDataBase64 } = body;
  if (typeof nonce !== "string" || !UUID.test(nonce) || !b64(credentialId, 1024) || !b64(signature, 128) || !b64(clientDataJsonBase64, 4096) || !b64(authenticatorDataBase64, 2048))
    return refuse(400, LINK_MESSAGES.badRequest);
  // the challenge first: a code this account was not given costs no read of the chain
  try {
    if (!(await deps.store.isOpen(userId, w.address, nonce))) return refuse(409, LINK_MESSAGES.expired);
  } catch (e) {
    logFailure("could not read the challenge", e);
    return refuse(503, LINK_MESSAGES.busy);
  }
  let proven: boolean | "unusable";
  try {
    proven = await deps.verify({ message: linkMessage(w.address, nonce), account: w.account, credentialId, signed: { signature, clientDataJsonBase64, authenticatorDataBase64 } });
  } catch (e) {
    // the chain could not be read: not verified
    logFailure("could not read the wallet's key", e);
    return refuse(503, e instanceof Error && e.name === "NotDevnetError" ? LINK_MESSAGES.unavailable : LINK_MESSAGES.busy);
  }
  if (proven === "unusable") return refuse(409, LINK_MESSAGES.unusable);
  if (!proven) return refuse(403, LINK_MESSAGES.notProven);
  let outcome: string;
  try {
    outcome = await deps.store.link(userId, w.address, w.account, nonce);
    // Held back by a grant that may still land (the account's own on its current vault, or a deleted account's on this
    // one): settle old reservations from the chain (nothing else this person does would), then try once more; a grant
    // that may still land keeps it held back.
    if ((outcome === "pending" || outcome === "vault_pending") && deps.settle) {
      await deps.settle();
      outcome = await deps.store.link(userId, w.address, w.account, nonce);
    }
  } catch (e) {
    logFailure("could not save the link", e);
    return refuse(503, LINK_MESSAGES.busy);
  }
  if (outcome === "ok") return { ok: true, data: { address: w.address } };
  if (outcome === "taken") return refuse(409, LINK_MESSAGES.taken);
  if (outcome === "bad_challenge") return refuse(409, LINK_MESSAGES.expired);
  if (outcome === "pending") return refuse(409, LINK_MESSAGES.grantPending);
  if (outcome === "vault_pending") return refuse(409, LINK_MESSAGES.vaultPending);
  logFailure("unexpected answer from the database", new Error(outcome));
  return refuse(503, LINK_MESSAGES.busy);
}

/** The database functions, through the service role (see testdollars/store.ts serviceRpc). */
export function linkStoreOver(rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>): LinkStore {
  return {
    async challenge(userId, address) {
      const v = await rpc("wallet_link_challenge", { p_user_id: userId, p_address: address });
      return typeof v === "string" ? v : null;
    },
    async isOpen(userId, address, nonce) {
      return (await rpc("wallet_link_open", { p_user_id: userId, p_address: address, p_nonce: nonce })) === true;
    },
    async link(userId, address, account, nonce) {
      const v = await rpc("link_wallet", { p_user_id: userId, p_address: address, p_account: account, p_nonce: nonce });
      if (typeof v !== "string") throw new Error("unexpected answer from link_wallet");
      return v;
    },
  };
}
