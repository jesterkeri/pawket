"use server";
// Server side of the account service: the signed-in user, what is stored for them, and the chain read that makes
// account setup safe to run again. Every function is a server action the browser part (index.ts) calls.
import { Connection, PublicKey, SystemProgram } from "@solana/web3.js";
import { AccountLayout, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { decodeProfile, mintFor, profilePda } from "@pawket/pockets-client";
import { saveProfile as saveStoredProfile, getProfile, type StoredProfile } from "@/lib/data/profile";
import { getWalletAddress } from "@/lib/data/wallet";
import { SIGNED_OUT, fail, ok, session, type Result } from "@/lib/data/shared";
import { supabaseServer } from "@/lib/supabase/server";
import { COUNTRIES, type CountryCode, type FundedPocket, type SessionUser } from "@/lib/mock";
import { bpsToShares, indexesToOrder, orderToIndexes, sharesToBps, type Shares } from "./convert";
import { ACCOUNT_CHANGED, WALLET_CHANGED } from "./messages";

const DEFAULT_RPC = "https://api.devnet.solana.com";
const RPC_DEADLINE_MS = 12_000;
const UNREACHABLE_CHAIN = "We can't reach the network right now. Try again in a moment.";
/** The sign-up grant, in base units: its own constant is for the grant code only, and a test keeps the two equal. */
const SIGNUP_DOLLARS = BigInt(50_000_000);
const BAD_INPUT = "That doesn't look right, so it wasn't saved. Check the details and try again.";

/** How a signed-in user is shown: a demo account is named as one, a Google user by their Google profile name. Null when signed out or unconfirmable. */
export async function getSessionUser(): Promise<SessionUser | null> {
  try {
    const db = await supabaseServer();
    const { data, error } = await db.auth.getUser();
    if (error || !data.user) return null;
    const u = data.user;
    const email = u.email ?? "";
    if (u.app_metadata?.demo === true) return { name: "Demo account", email };
    const meta = u.user_metadata as Record<string, unknown> | null | undefined;
    for (const key of ["full_name", "name"]) {
      const v = meta?.[key];
      if (typeof v === "string" && v.trim()) return { name: v.trim(), email };
    }
    return { name: email.split("@")[0] || "You", email };
  } catch {
    return null;
  }
}

/** The signed-in account's id (null when signed out), or why it could not be told: what a page or a setup attempt
 *  is bound to. An auth service that did not answer is not a signed-out person. */
export async function accountId(): Promise<{ id: string | null } | { unreachable: string }> {
  const s = await session();
  if (s.ok) return { id: s.data.userId };
  return s.reason === SIGNED_OUT ? { id: null } : { unreachable: s.reason };
}

export type ChainProfile = { shares: Shares; order: FundedPocket[] };

/**
 * The on-chain pockets profile of a wallet, or null data when it has none yet. Public chain data, read with
 * SOLANA_RPC_URL (default: public devnet). Refuses a split that is not in whole percents (this app never writes one).
 */
export async function readChainProfile(owner: string): Promise<Result<ChainProfile | null>> {
  // a server action any browser can call: only for someone signed in, so it is no free way to Pawket's node
  const s = await session();
  if (!s.ok) return s;
  let key: PublicKey;
  try {
    key = new PublicKey(owner);
  } catch {
    return fail("That doesn't look like a Solana wallet address.");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const conn = new Connection(process.env.SOLANA_RPC_URL || DEFAULT_RPC, "confirmed");
    const late = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error("timeout")), RPC_DEADLINE_MS)));
    const info = await Promise.race([conn.getAccountInfo(profilePda(key)[0]), late]);
    // Anyone can send SOL to the profile's address before it is made: a plain empty account there is still no profile
    // (the program's init makes it over those lamports).
    if (!info || (info.owner.equals(SystemProgram.programId) && info.data.length === 0)) return ok(null);
    const p = decodeProfile(info.data);
    const shares = bpsToShares(p.sharesBps);
    if (!shares) return fail("Your split on the network isn't in whole percents, so we can't use it here.");
    return ok({ shares, order: indexesToOrder(p.order) });
  } catch {
    return fail(UNREACHABLE_CHAIN);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The test dollars waiting in a wallet for setup to move into Spend: its token account, and what it holds in base units,
 * never more than the sign-up grant (the rest, if any, is the person's to move). 0 when it has none.
 */
export async function readSignupDollars(owner: string): Promise<Result<{ account: string; amount: number }>> {
  const s = await session();
  if (!s.ok) return s;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const account = getAssociatedTokenAddressSync(mintFor("devnet"), new PublicKey(owner), true);
    const conn = new Connection(process.env.SOLANA_RPC_URL || DEFAULT_RPC, "confirmed");
    const late = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error("timeout")), RPC_DEADLINE_MS)));
    const info = await Promise.race([conn.getAccountInfo(account), late]);
    const held = info && info.data.length >= AccountLayout.span ? AccountLayout.decode(info.data).amount : BigInt(0);
    return ok({ account: account.toBase58(), amount: Number(held < SIGNUP_DOLLARS ? held : SIGNUP_DOLLARS) });
  } catch {
    return fail(UNREACHABLE_CHAIN);
  } finally {
    clearTimeout(timer);
  }
}

/** The wallet address and settings stored for the signed-in user. */
export async function loadAccount(): Promise<Result<{ address: string | null; profile: StoredProfile | null }>> {
  const a = await getWalletAddress();
  if (!a.ok) return a;
  const p = await getProfile();
  if (!p.ok) return p;
  return ok({ address: a.data, profile: p.data });
}

/**
 * Stores the settings setup chose (and what the chain holds). Safe to repeat: it is an upsert. Bound to the setup
 * attempt: only for the account it started with (`account`) while that account's linked wallet is the one it set up
 * (`wallet`), so an attempt outliving a change of account in this browser saves nothing to the new one.
 */
export async function storeSetup(input: { country: CountryCode; fundingOrder: FundedPocket[]; shares: Shares; account: string; wallet: string }): Promise<Result<StoredProfile>> {
  const c = COUNTRIES.find((x) => x.code === input.country);
  if (!c) return fail("We don't have that country yet.");
  if (!orderToIndexes(input.fundingOrder) || !sharesToBps(input.shares)) return fail(BAD_INPUT);
  const b = await bound(input.account, input.wallet);
  if (!b.ok) return b;
  return saveStoredProfile({ country: c.code, currency: c.currency, fundingOrder: input.fundingOrder, splitShares: input.shares });
}

/** Null while `account` is the one signed in and, when given, `wallet` is its wallet: what a save is bound to. */
async function bound(account: string, wallet?: string): Promise<Result<null>> {
  const s = await session();
  if (!s.ok) return s;
  if (s.data.userId !== account) return fail(ACCOUNT_CHANGED);
  if (wallet === undefined) return ok(null);
  const w = await getWalletAddress();
  if (!w.ok) return w;
  return w.data === wallet ? ok(null) : fail(WALLET_CHANGED);
}

/** Stores a split and/or order after the chain took it, only for the account and wallet it was made for. */
export async function storeSplit(input: { shares?: Shares; fundingOrder?: FundedPocket[]; account: string; wallet: string }): Promise<Result<StoredProfile>> {
  const patch: Partial<StoredProfile> = {};
  if (input.shares) {
    if (!sharesToBps(input.shares)) return fail(BAD_INPUT);
    patch.splitShares = input.shares;
  }
  if (input.fundingOrder) {
    if (!orderToIndexes(input.fundingOrder)) return fail(BAD_INPUT);
    patch.fundingOrder = input.fundingOrder;
  }
  const b = await bound(input.account, input.wallet);
  if (!b.ok) return b;
  return saveStoredProfile(patch);
}

/** Stores a new country (and its currency), only for the account it was chosen for. */
export async function storeCountry(code: CountryCode, account: string): Promise<Result<{ code: CountryCode }>> {
  const c = COUNTRIES.find((x) => x.code === code);
  if (!c) return fail("We don't have that country yet.");
  const b = await bound(account);
  if (!b.ok) return b;
  const r = await saveStoredProfile({ country: c.code, currency: c.currency });
  return r.ok ? ok({ code: c.code }) : r;
}
