// Test dollars: fixed rules. Server only (the routes and lib/testdollars import
// this; nothing in a client component may).
import { PublicKey } from "@solana/web3.js";

/** Pawket's test-dollar mint on devnet: classic SPL Token, 6 decimals, no freeze authority. */
export const TEST_DOLLAR_MINT = new PublicKey("7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z");
export const DECIMALS = 6;
/**
 * The transaction that created TEST_DOLLAR_MINT (devnet slot 530547496, 7 Dec 2026), before any grant. A node that
 * finds it when asked to search its history really keeps history that far back; one that does not (many keep only
 * the last few minutes) answers "no trace" for any older transaction, which would prove nothing.
 */
export const HISTORY_CANARY = "DQKkhyg1y6ypSwTm6rNnTwDGWxVMXqt3k9BBkWGVNFG82gMXy2fCFCLkT33WczEPAR2nxE4VAiVbL4tMMSZThjw";
const UNIT = BigInt(10 ** DECIMALS);

/** Every amount below is an integer count of base units (millionths of a test dollar). */
export const SIGNUP_GRANT = BigInt(50) * UNIT;
/** The most one pay-page grant may ever be: 1000 test dollars. */
export const MAX_PAY_GRANT = BigInt(1000) * UNIT;
/** The most the pay-page route gives out in any 24 hours, across everyone: 20,000 test dollars. */
export const GLOBAL_DAILY_CAP = BigInt(20_000) * UNIT;

/** Devnet's genesis hash. The routes mint only when the RPC reports this one. */
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

export const DEFAULT_RPC_URL = "https://api.devnet.solana.com";

/** The server-only settings, or null when anything is missing, so a route can say "not available". */
export type Settings = { rpcUrl: string; authoritySecret: string };

export function readSettings(env: Record<string, string | undefined> = process.env): Settings | null {
  if (env.PAWKET_SOLANA_CLUSTER?.trim() !== "devnet") return null;
  const authoritySecret = env.TEST_DOLLAR_MINT_AUTHORITY_SECRET?.trim();
  if (!authoritySecret) return null;
  return { rpcUrl: env.SOLANA_RPC_URL?.trim() || DEFAULT_RPC_URL, authoritySecret };
}
