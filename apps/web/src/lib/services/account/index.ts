// Account service, browser side: setup, split and order changes, country, sign-out. Same names and return types as
// the mock's (without the `mock` prefix). Anything that needs the passkey runs here; what must be stored goes through
// the server actions in ./actions. Devnet only.
import { deposit, initProfile, setSplit } from "@pawket/pockets-client";
import { PublicKey } from "@solana/web3.js";
import { connectWallet, createWallet as createPasskeyWallet, disconnectWallet, signAndSend, signMessage } from "@/lib/wallet";
import { signOut as authSignOut } from "@/lib/auth/session";
import { COUNTRIES, type CountryCode, type CountryOption, type FundedPocket, type PocketKind, type Profile, type WalletResult } from "@/lib/mock";
import { accountId, loadAccount, readChainProfile, readSignupDollars, storeCountry, storeSetup, storeSplit } from "./actions";
import { ACCOUNT_CHANGED, CHANGE_NOT_SAVED, WALLET_CHANGED } from "./messages";
import { DEFAULT_SHARES, orderToIndexes, sharesToBps, splitIsValid, type Shares } from "./convert";

export { useSessionUser } from "./use-session-user";
export { getSessionUser } from "./actions";

type Fail = { ok: false; reason: string };
const NOT_MADE = "We couldn’t change your split. Your old split still applies.";
const sameShares = (a: Shares, b: Shares) => (["bills", "tax", "goals", "buffer"] as const).every((k) => a[k] === b[k]);

/**
 * Answers of the sign-up route on which setup carries on instead of stopping (asking again right away would not
 * change them, and the wallet may already hold what the next step needs); if the profile send then fails, setup names
 * the answer. The wording is the
 * route's own (the tests check it against the route's messages); this browser file may not import the server-only
 * test dollar code.
 */
export const FINAL_ANSWERS: readonly string[] = [
  "Test dollars aren't available right now. Try again later.",
  "Test dollars were already sent to this account, its wallet or its email.",
  "Your earlier test dollars aren't confirmed yet. Check your balance in a minute.",
  "Test dollars for this wallet or email are still being confirmed. Try again in a few minutes.",
  "Sign in with your Google account to get your test dollars.",
  "We've reached today's limit for test dollars. Try again tomorrow.",
  "Test dollars are busy right now. Try again in a few minutes.",
];
const SIGNUP_CAP_PREFIX = "We've reached today's limit for new test dollar accounts.";

/** How the link route starts its answer for a wallet linked to another account (src/lib/walletlink, server side). */
const TAKEN = "This wallet is already linked to another Pawket account.";

/** A route's JSON answer: `ok` and its fields, or the route's own words (or ours when it gave none). */
async function post(path: string, body: unknown, unreachable: string): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; reason: string; status?: number }> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    return { ok: false, reason: unreachable };
  }
  let data: Record<string, unknown> | null = null;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {}
  if (res.ok && data?.ok === true) return { ok: true, data };
  return { ok: false, reason: typeof data?.message === "string" ? data.message : unreachable, status: res.status };
}

/**
 * Links the passkey wallet to the signed-in account: the server issues words naming the wallet and a one-time code, the
 * passkey signs them (one prompt), and the server checks the signature against the key stored on chain before it links
 * (src/lib/walletlink on the server). A wallet already linked to this account is not asked again. Null when linked.
 * Both requests name the account setup is for (`me`), so the server links nothing for an account signed in meanwhile;
 * `changed` is checked once more just before asking, so that case is told early.
 */
async function linkWallet(w: { address: string; account?: string; credentialId?: string }, me: string, changed: () => Promise<string | null>): Promise<string | null> {
  const current = await loadAccount();
  const moved = await changed();
  if (moved) return moved;
  if (current.ok && current.data.address === w.address) return null;
  if (!w.account || !w.credentialId) return "Your wallet was made, but its details could not be read. Try again.";
  const NO_LINK = "Your wallet is ready, but we couldn't link it to your account. Check your connection and try again.";
  const start = await post("/api/wallet/link/start", { user: me, address: w.address, account: w.account }, NO_LINK);
  if (!start.ok) return start.reason;
  const { nonce, message } = start.data;
  if (typeof nonce !== "string" || typeof message !== "string") return NO_LINK;
  const signed = await signMessage(message);
  if (!signed.ok) {
    // perhaps a wallet left connected here by someone else, whose passkey this person cannot use: forget it, so trying
    // again asks for a passkey instead of this wallet's
    await disconnectWallet();
    return signed.reason;
  }
  const done = await post("/api/wallet/link", { user: me, address: w.address, account: w.account, nonce, credentialId: w.credentialId, ...signed.signed }, NO_LINK);
  if (done.ok) return null;
  if (done.status === 409 && done.reason.startsWith(TAKEN)) {
    // another account's wallet: forget it here, so Try again asks for a passkey (another one, or a new wallet)
    await disconnectWallet();
    return `${done.reason} To make a separate wallet, press Try again and choose another passkey, or close the passkey list to make a new one.`;
  }
  return done.reason;
}

/** Asks for the sign-up test dollars (the server sends them only to the wallet linked to the account). `stop`: a reason
 *  when trying again now could help. `refused`: the route's answer when they were not sent now and setup carries on
 *  (the wallet may already hold what the next step needs); setup names it if that step then fails. */
/** `me`: the account setup is for, named so the server sends nothing for another account signed in meanwhile. */
async function requestTestDollars(me: string): Promise<{ stop: string | null; refused: string | null }> {
  let res: Response;
  try {
    res = await fetch("/api/test-dollars/signup", { method: "POST", headers: { "x-pawket-account": me } });
  } catch {
    return { stop: "Your wallet is ready, but we couldn't reach the service that sends test dollars. Try again.", refused: null };
  }
  let body: { ok?: boolean; message?: string } | null = null;
  try {
    body = (await res.json()) as { ok?: boolean; message?: string };
  } catch {}
  if (res.ok && body?.ok) return { stop: null, refused: null };
  const message = typeof body?.message === "string" ? body.message : null;
  if (message && (FINAL_ANSWERS.includes(message) || message.startsWith(SIGNUP_CAP_PREFIX))) return { stop: null, refused: message };
  return { stop: message ?? "Your wallet is ready, but we couldn't send your test dollars. Try again.", refused: null };
}

/**
 * Sets up the account. Safe to run again after any step fails: the passkey wallet is reused, a wallet already linked
 * to the account is not linked again (each link is a fresh proof), the sign-up test dollars (and the devnet SOL for the profile's deposit) are granted
 * once by the server (a second ask is answered "already sent"), the on-chain profile is made only if the chain does
 * not have it, and the settings are overwritten with the same values. The test dollars end in Spend, where Home shows
 * them: moved in by the transaction that makes the profile, or by one of their own when the two do not fit together.
 */
export async function createWallet(profile: Profile): Promise<WalletResult> {
  // A server action whose request itself fails (offline, the host's 5xx) throws; setup awaits this with no catch, so
  // it is turned into a reason here. Every step is safe to run again (the wallet, grant and profile are each made once).
  try {
    return await setUp(profile);
  } catch {
    return { ok: false, reason: "Pawket couldn’t finish setting up your wallet: the connection dropped. Check your connection and try again." };
  }
}

async function setUp(profile: Profile): Promise<WalletResult> {
  const country = COUNTRIES.find((c) => c.code === profile.country);
  const wantedOrder = orderToIndexes(profile.fundingOrder);
  const wantedBps = sharesToBps(DEFAULT_SHARES);
  if (!country || !wantedOrder || !wantedBps) return { ok: false, reason: "Setting up your wallet didn’t work. Go back, check your choices, and try again." };
  // the account this attempt is for: each step that writes for it checks it is still the one signed in
  const who = await accountId();
  if ("unreachable" in who) return { ok: false, reason: who.unreachable };
  if (!who.id) return { ok: false, reason: "You’re signed out. Sign in again to continue." };
  const me = who.id;
  // the reason to stop, or null while the same account is signed in
  const changed = async () => {
    const now = await accountId();
    if ("unreachable" in now) return now.unreachable;
    if (!now.id) return "You’re signed out. Sign in again to continue.";
    return now.id === me ? null : ACCOUNT_CHANGED;
  };

  const wallet = await createPasskeyWallet();
  if (!wallet.ok) return wallet;
  const owner = wallet.address;

  const linked = await linkWallet(wallet, me, changed);
  if (linked) return { ok: false, reason: linked };
  const after = await changed();
  if (after) return { ok: false, reason: after };

  // Before the profile: the sign-up grant brings the devnet SOL the wallet pays the profile's account deposit with
  // (the wallet's relayer pays only the fee). It needs the linked wallet, and is sent once whatever the retries.
  const dollars = await requestTestDollars(me);
  if (dollars.stop) return { ok: false, reason: dollars.stop };
  // the profile's deposit is paid with what the sign-up test dollars bring: when they were not sent now, a failed
  // profile send says so, in the route's words
  const withGrant = (reason: string) => (dollars.refused ? `${reason} Your sign-up test dollars, which pay for this step, weren’t sent this time: ${dollars.refused}` : reason);

  let key: PublicKey;
  try {
    key = new PublicKey(owner);
  } catch {
    return { ok: false, reason: "Your wallet was made but its address could not be read. Try again." };
  }
  // A profile already on chain is never made twice; if the chain has one it is the truth for what we store.
  const existing = await readChainProfile(owner);
  if (!existing.ok) return { ok: false, reason: existing.reason };
  // what the sign-up sent, into Spend: the owner's own deposit, so the split takes none of it
  // shortcut: setup run again after the person took the dollars back to their wallet moves up to 50 in again (still theirs,
  // and they sign it); fix with a stored marker when the next migration goes in
  const toSpend = async () => {
    const d = await readSignupDollars(owner);
    if (!d.ok) return d;
    const a = d.data;
    return { ok: true as const, ix: a.amount > 0 ? [deposit({ payer: key, payerToken: new PublicKey(a.account), profileOwner: key, cluster: "devnet", amount: BigInt(a.amount), useSplit: false, goalIds: [] })] : [] };
  };
  let shares: Shares = DEFAULT_SHARES;
  let order: FundedPocket[] = profile.fundingOrder;
  let inSpend = false;
  if (existing.data) {
    shares = existing.data.shares;
    order = existing.data.order;
    // setup run again after the person went back and chose another order: the chain takes the new order (its shares kept)
    if (order.join() !== profile.fundingOrder.join()) {
      const bps = sharesToBps(shares);
      if (!bps || !splitIsValid(bps, wantedOrder)) return { ok: false, reason: "Setting up your wallet didn’t work. Go back, check your choices, and try again." };
      const sent = await signAndSend([setSplit({ owner: key, shares: bps, order: wantedOrder })]);
      if (!sent.ok) return { ok: false, reason: sent.reason };
      order = profile.fundingOrder;
    }
  } else {
    if (!splitIsValid(wantedBps, wantedOrder)) return { ok: false, reason: "Setting up your wallet didn’t work. Go back, check your choices, and try again." };
    const make = initProfile({ payer: key, owner: key, cluster: "devnet", shares: wantedBps, order: wantedOrder });
    const dollarsIn = await toSpend();
    if (!dollarsIn.ok) return { ok: false, reason: dollarsIn.reason };
    let sent = await signAndSend([make, ...dollarsIn.ix]);
    inSpend = sent.ok;
    if (!sent.ok && sent.tooLarge && dollarsIn.ix.length) sent = await signAndSend([make]);
    if (!sent.ok) {
      // the send may have landed even though we were told it failed: look before reporting
      const again = await readChainProfile(owner);
      if (!(again.ok && again.data)) return { ok: false, reason: withGrant(sent.reason) };
      shares = again.data.shares;
      order = again.data.order;
    }
  }

  const stored = await storeSetup({ country: country.code, fundingOrder: order, shares, account: me, wallet: owner });
  if (!stored.ok) return { ok: false, reason: stored.reason };

  if (!inSpend) {
    const left = await toSpend();
    const sent = left.ok && left.ix.length ? await signAndSend(left.ix) : left;
    // it may have landed even though we were told it failed: nothing left to move means it did
    const landed = !sent.ok && left.ok && left.ix.length > 0 ? await toSpend() : null;
    if (!sent.ok && !(landed?.ok && !landed.ix.length)) return { ok: false, reason: `Your pockets are ready, but your test dollars aren’t in them yet. ${sent.reason}` };
  }
  return { ok: true, address: owner };
}

/** The passkey wallet for this account, or the reason there is none. It must be the wallet stored for the account. */
export async function ownWallet(): Promise<{ ok: true; owner: PublicKey; address: string } | Fail> {
  const account = await loadAccount();
  if (!account.ok) return { ok: false, reason: account.reason };
  if (!account.data.address) return { ok: false, reason: "Finish setting up your wallet first." };
  const w = await connectWallet();
  if (!w.ok) return w;
  if (w.address !== account.data.address) {
    // forget the wallet this browser kept (another account's, say), so trying again asks for a passkey
    await disconnectWallet();
    return { ok: false, reason: "That passkey isn’t the one for this account’s wallet. Try again, and choose the passkey you set up with." };
  }
  return { ok: true, owner: new PublicKey(w.address), address: w.address };
}

/** The account signed in now, which a change is then saved for only, or why there is none. */
export async function startAccount(): Promise<{ ok: true; id: string } | Fail> {
  const who = await accountId();
  if ("unreachable" in who) return { ok: false, reason: who.unreachable };
  return who.id ? { ok: true, id: who.id } : { ok: false, reason: "You’re signed out. Sign in again to continue." };
}

async function changeSplit(next: { shares?: Shares; order?: FundedPocket[] }, failReason: string): Promise<{ ok: true; shares: Shares; order: FundedPocket[] } | Fail> {
  const me = await startAccount();
  if (!me.ok) return me;
  const w = await ownWallet();
  if (!w.ok) return { ok: false, reason: w.reason };
  const chain = await readChainProfile(w.address);
  if (!chain.ok) return { ok: false, reason: failReason };
  if (!chain.data) return { ok: false, reason: "Your pockets aren’t set up on the network yet. Finish setting up your wallet first." };
  const shares = next.shares ?? chain.data.shares;
  const order = next.order ?? chain.data.order;
  const bps = sharesToBps(shares);
  const idx = orderToIndexes(order);
  if (!bps || !idx || !splitIsValid(bps, idx)) return { ok: false, reason: failReason };

  // Unchanged on chain: skip the signature, just make sure it is stored.
  const unchanged = sameShares(shares, chain.data.shares) && order.join() === chain.data.order.join();
  if (!unchanged) {
    const sent = await signAndSend([setSplit({ owner: w.owner, shares: bps, order: idx })]);
    if (!sent.ok) return { ok: false, reason: sent.reason };
  }
  const stored = await storeSplit({ shares, fundingOrder: order, account: me.id, wallet: w.address });
  if (!stored.ok && (stored.reason === ACCOUNT_CHANGED || stored.reason === WALLET_CHANGED)) return { ok: false, reason: CHANGE_NOT_SAVED };
  if (!stored.ok) return { ok: false, reason: "Your change was made, but we couldn’t finish saving it. Try again." };
  return { ok: true, shares, order };
}

/** Saves every pocket's share at once (percents; Spend is what is left). On chain first, then stored. */
export async function saveSplit(shares: Record<PocketKind, number>): Promise<{ ok: true; shares: Record<PocketKind, number> } | Fail> {
  const r = await changeSplit({ shares }, NOT_MADE);
  return r.ok ? { ok: true, shares: r.shares } : r;
}

/** Saves the order pockets fill in. On chain first, then stored. */
export async function saveFundingOrder(order: FundedPocket[]): Promise<{ ok: true; order: FundedPocket[] } | Fail> {
  const r = await changeSplit({ order }, "We couldn’t save the new order. Your old order still applies.");
  return r.ok ? { ok: true, order: r.order } : r;
}

/** Changes the country, which sets the tax rules and the currency amounts show in. */
export async function saveCountry(code: CountryCode): Promise<{ ok: true; country: CountryOption } | Fail> {
  const country = COUNTRIES.find((c) => c.code === code);
  if (!country) return { ok: false, reason: "We couldn’t change your country. Nothing changed." };
  const me = await startAccount();
  if (!me.ok) return me;
  const r = await storeCountry(code, me.id);
  return r.ok ? { ok: true, country } : { ok: false, reason: r.reason === ACCOUNT_CHANGED ? CHANGE_NOT_SAVED : r.reason };
}

/**
 * Signs the account out everywhere it is signed in (Supabase's default, global sign-out); when Supabase cannot be
 * reached, this browser's session is still cleared. The wallet and its money stay where they are. Throws (with a plain
 * reason) only if even clearing this browser failed, so the screen can stay put and say so.
 */
export async function signOut(): Promise<void> {
  const r = await authSignOut();
  if (!r.ok) throw new Error(r.reason);
  // the next person to sign in on this browser must not be handed this account's wallet
  await disconnectWallet();
}

