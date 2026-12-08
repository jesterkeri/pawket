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
  const rpcUrl = env.SOLANA_RPC_URL?.trim();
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
