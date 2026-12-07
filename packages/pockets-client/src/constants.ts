import { PublicKey } from "@solana/web3.js";

/** From `declare_id!` in programs/pockets/src/lib.rs. */
export const PROGRAM_ID = new PublicKey("65fNUkFcqv13aAmqNJuCGUtCBiVWAsAYqsbKfnCmAgcM");

export type Cluster = "devnet" | "mainnet";

export const DEVNET_MINT = new PublicKey("7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z");
export const MAINNET_USDC_MINT = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

/** The mint a profile holds on a cluster. The caller names the cluster; nothing guesses it. */
export function mintFor(cluster: Cluster): PublicKey {
  if (cluster === "devnet") return DEVNET_MINT;
  if (cluster === "mainnet") return MAINNET_USDC_MINT;
  throw new Error(`unknown cluster: ${String(cluster)}`);
}

export const DECIMALS = 6;
export const BPS = 10_000;
/** lib.rs MAX_GOALS: a split payment names every goal, so this keeps it in one transaction. */
export const MAX_GOALS = 16;
/** u64::MAX: "no target" in `targets`, and "no limit" in a pocket's room. */
export const U64_MAX = 18446744073709551615n;

/** Pocket indexes, as in allocate.rs. Spend is last and never in a split order. */
export const BILLS = 0;
export const TAX = 1;
export const GOALS = 2;
export const BUFFER = 3;
export const SPEND = 4;
/** Pockets that take a share (Bills, Tax, Goals, Buffer). */
export const FUNDED = 4;
export const POCKET_NAMES = ["Bills", "Tax", "Goals", "Buffer", "Spend"] as const;

export const PROFILE_SEED = "profile";
export const VAULT_SEED = "vault";
export const GOAL_SEED = "goal";
export const INVOICE_SEED = "invoice";

/** state.rs invoice statuses. */
export const INVOICE_OPEN = 0;
export const INVOICE_PAID = 1;
export const INVOICE_CANCELLED = 2;

/** PocketsError names in declaration order. Anchor custom error codes start at 6000. */
export const POCKETS_ERRORS = [
  "BadSplit",
  "ZeroAmount",
  "BadPocket",
  "NotEnough",
  "InvoiceNotOpen",
  "WrongAmount",
  "BadGoal",
  "GoalLocked",
  "LockShortened",
  "MissingGoals",
  "TooManyGoals",
  "Overflow",
  "WrongMint",
] as const;
