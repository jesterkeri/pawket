import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import type { Cluster } from "@pawket/pockets-client";

/**
 * Server-side settings for the pay routes. All three come from environment variables that are
 * never NEXT_PUBLIC:
 *   PAWKET_SOLANA_CLUSTER      "devnet" or "mainnet"
 *   SOLANA_RPC_URL                 the Solana RPC endpoint (may carry an API key, so it is never returned or logged)
 *   PAWKET_SPONSOR_SECRET_KEY  the fee payer's secret key, as a JSON array of 64 numbers or base58
 *
 * Errors here say which setting is wrong, never what it contained.
 */
export type PayConfig = { cluster: Cluster; rpcUrl: string; sponsor: Keypair };

export class PayConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayConfigError";
  }
}

function parseSecretKey(raw: string): Keypair {
  const text = raw.trim();
  let bytes: Uint8Array;
  if (text.startsWith("[")) {
    const arr: unknown = JSON.parse(text);
    if (!Array.isArray(arr) || !arr.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) throw new Error("bad array");
    bytes = Uint8Array.from(arr as number[]);
  } else {
    bytes = bs58.decode(text);
  }
  return Keypair.fromSecretKey(bytes);
}

function hasHost(url: string): boolean {
  try {
    return new URL(url).hostname !== "";
  } catch {
    return false;
  }
}

export function loadPayConfig(env: Record<string, string | undefined> = process.env): PayConfig {
  const cluster = env.PAWKET_SOLANA_CLUSTER?.trim();
  if (cluster !== "devnet" && cluster !== "mainnet") throw new PayConfigError('PAWKET_SOLANA_CLUSTER must be "devnet" or "mainnet".');
  // the scheme in lower case: web3.js's Connection accepts no other (HTTPS:// would throw where it is built)
  const rpcUrl = env.SOLANA_RPC_URL?.trim().replace(/^https?:/i, (s) => s.toLowerCase());
  if (!rpcUrl || !/^https?:\/\//i.test(rpcUrl) || !hasHost(rpcUrl)) throw new PayConfigError("SOLANA_RPC_URL must be an http or https URL.");
  const rawKey = env.PAWKET_SPONSOR_SECRET_KEY;
  if (!rawKey?.trim()) throw new PayConfigError("PAWKET_SPONSOR_SECRET_KEY is not set.");
  let sponsor: Keypair;
  try {
    sponsor = parseSecretKey(rawKey);
  } catch {
    // Deliberately no detail: the parser's message could echo part of the key.
    throw new PayConfigError("PAWKET_SPONSOR_SECRET_KEY is not a valid secret key (a JSON array of 64 numbers, or base58).");
  }
  return { cluster, rpcUrl, sponsor };
}

/** Genesis hashes of the clusters the routes may serve. The RPC must report the configured cluster's, or nothing it says is trusted. */
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const genesisHashFor = (cluster: Cluster): string => (cluster === "devnet" ? DEVNET_GENESIS_HASH : MAINNET_GENESIS_HASH);

/**
 * Limits, counted in the database so every server instance and every restart shares them (see limits.ts).
 * All are generous for beta traffic: they are there to stop a script, not a person.
 */
export type Limit = { max: number; windowMs: number };
export const WINDOW_S = 10 * 60;
const TEN_MINUTES = WINDOW_S * 1000;
/** Why: one person paying, retrying and refreshing makes a few requests; a script makes thousands. Every POST counts, whatever its outcome. */
export const CLIENT_LIMIT: Limit = { max: 60, windowMs: TEN_MINUTES };
/** Why: a page view is one GET; a person opens one invoice a few times, not 120. */
export const INFO_LIMIT: Limit = { max: 120, windowMs: TEN_MINUTES };
/** Why: every request from every client together, so one flood cannot exhaust the database and the RPC; about 5 a second. */
export const ATTEMPT_LIMIT: Limit = { max: 3_000, windowMs: TEN_MINUTES };
/** Why: the sponsor budget, transactions handed out in a window (each costs a network fee if it is sent); about one every 2 seconds. */
export const SPONSOR_BUDGET: Limit = { max: 300, windowMs: TEN_MINUTES };
/** Why: one wallet address, from one client (an address is public, so keyed by it alone anyone could use it up); a retrying payer needs a few. */
export const PAYER_LIMIT: Limit = { max: 5, windowMs: TEN_MINUTES };
/** Why: one invoice, from one client; a real payer builds it once or twice. */
export const INVOICE_LIMIT: Limit = { max: 20, windowMs: TEN_MINUTES };
/** Why: one invoice owner (their profile), from one client, across all their invoices. */
export const OWNER_LIMIT: Limit = { max: 60, windowMs: TEN_MINUTES };
/** Longest wait for one limit call to the database; past it the route answers "unavailable" and hands out nothing. */
export const LIMIT_CALL_MS = 5_000;
