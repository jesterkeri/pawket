// Test dollars: fixed rules. Server only (the routes and lib/testdollars import
// this; nothing in a client component may).
import { PublicKey } from "@solana/web3.js";

/** Pawket's test-dollar mint on devnet: classic SPL Token, 6 decimals, no freeze authority. */
export const TEST_DOLLAR_MINT = new PublicKey("7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z");
export const DECIMALS = 6;
const UNIT = BigInt(10 ** DECIMALS);

/** Test-dollar amounts here (SIGNUP_GRANT, MAX_PAY_GRANT, GLOBAL_DAILY_CAP) are integer counts of base units (millionths
 *  of a test dollar). SIGNUP_DEPOSIT_LAMPORTS is devnet SOL, in lamports (billionths of a SOL). */
export const SIGNUP_GRANT = BigInt(50) * UNIT;
/** Devnet SOL sent with the sign-up grant, in the same all-or-nothing transaction (so once per account, like the test
 *  dollars): the new wallet pays the small account deposits for its pockets and invoices, which the wallet's relayer does
 *  not. 0.02 SOL covers the pockets (about 0.0043 SOL) and about ten invoices (about 0.0014 SOL each). Payers on the
 *  pay page get none: the sponsor pays their fee. */
export const SIGNUP_DEPOSIT_LAMPORTS = 20_000_000; // lamports: 0.02 SOL
/** LazorKit's v2 wallet program on devnet (the passkey wallets Pawket makes, @lazorkit/wallet 4.0.0-next.1). A sign-up
 *  grant goes only to the vault of a wallet account of this program: its address is the program address for
 *  ["lk2:vault", wallet], and the wallet account's first byte is LAZORKIT_WALLET_ACCOUNT. Both checked against the SDK's
 *  own findVaultPda and against wallets on devnet. */
export const LAZORKIT_PROGRAM = new PublicKey("57bTNWqtYTJbWuLWASKo6GqUTAK6oFDUR5c6hEc6V8nv");
export const LAZORKIT_VAULT_SEED = "lk2:vault";
export const LAZORKIT_WALLET_ACCOUNT = 0x21;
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
