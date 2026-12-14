import "server-only";
import { onchainInvoiceId } from "@/lib/pay/invoice-id";
import { Connection, PublicKey, type VersionedTransactionResponse } from "@solana/web3.js";
import {
  INVOICE_OPEN,
  PROGRAM_ID,
  decodeInvoice,
  decodeProfile,
  invoicePda,
  eventsFromInnerInstructions,
  mintFor,
  profilePda,
  vaultPda,
  type PocketsEvent,
  type Profile,
} from "@pawket/pockets-client";

// Shared chain reading for the screens that show the pockets program's data. Server only.
// Devnet only: the pinned mint comes from mintFor("devnet"). Reads use SOLANA_RPC_URL, else the public devnet RPC.

export const DEVNET_RPC = "https://api.devnet.solana.com";
/** How many of the newest transactions of a profile are read for history. */
export const HISTORY_LIMIT = 100;
/** The most transactions one screen load reads (shortcut: a busier account's older months are left out, until monthly totals are stored). */
export const HISTORY_CAP = 200;

/** A failure with a message a person can read. The RPC's own text (which can hold a key) is never kept. */
export class ChainReadError extends Error {}
export const NETWORK_DOWN = "We couldn’t reach the network just now.";
const UNREADABLE = "Your pockets account isn’t one Pawket can read.";
const UNREADABLE_INVOICE = "One of your invoices isn’t one Pawket can read on the network.";

/** The part of web3.js's Connection used here, so tests can fake the network. */
export type ChainReader = {
  getAccountInfo(k: PublicKey): Promise<{ data: Uint8Array; owner: PublicKey } | null>;
  getTokenAccountBalance(k: PublicKey): Promise<{ value: { amount: string } }>;
  getSignaturesForAddress(k: PublicKey, o: { limit: number; before?: string }): Promise<{ signature: string; err: unknown; blockTime?: number | null }[]>;
  getTransaction(sig: string, o: { maxSupportedTransactionVersion: 0; commitment: "confirmed" }): Promise<VersionedTransactionResponse | null>;
};

export function defaultReader(): ChainReader {
  const url = process.env.SOLANA_RPC_URL?.trim() || DEVNET_RPC;
  return new Connection(url, "confirmed") as unknown as ChainReader;
}

export type PocketsRead = {
  profile: Profile;
  profileKey: PublicKey;
  vaultKey: PublicKey;
  /** What the vault token account really holds, in base units; null when it could not be read. */
  vaultBase: bigint | null;
};

const parseKey = (s: string): PublicKey | null => {
  try {
    return new PublicKey(s);
  } catch {
    return null;
  }
};

/**
 * The owner's pockets profile on chain, or null when they have none yet (a real state for a new user).
 * Throws ChainReadError when the network cannot be read or the account is not a profile Pawket understands.
 */
export async function readPockets(conn: ChainReader, owner: string): Promise<PocketsRead | null> {
  const ownerKey = parseKey(owner);
  if (!ownerKey) throw new ChainReadError("Your wallet address doesn’t look right, so we can’t read your pockets.");
  const [profileKey] = profilePda(ownerKey);
  const [vaultKey] = vaultPda(profileKey);
  let acc: Awaited<ReturnType<ChainReader["getAccountInfo"]>>;
  try {
    acc = await conn.getAccountInfo(profileKey);
  } catch {
    throw new ChainReadError(NETWORK_DOWN);
  }
  if (!acc) return null;
  if (!acc.owner.equals(PROGRAM_ID)) throw new ChainReadError(UNREADABLE);
  let profile: Profile;
  try {
    profile = decodeProfile(acc.data);
  } catch {
    throw new ChainReadError(UNREADABLE);
  }
  if (!profile.owner.equals(ownerKey) || !profile.mint.equals(mintFor("devnet")) || !profile.vault.equals(vaultKey)) {
    throw new ChainReadError(UNREADABLE);
  }
  let vaultBase: bigint | null = null;
  try {
    vaultBase = BigInt((await conn.getTokenAccountBalance(vaultKey)).value.amount);
  } catch {
    vaultBase = null;
  }
  return { profile, profileKey, vaultKey, vaultBase };
}

/**
 * The invoices among these ids that the chain still has open under this profile, each with the USDC amount (base units)
 * it holds, fixed when it was sent. One paid, cancelled or never opened on chain is not open, whatever its row says
 * (the chain wins, as on the invoice list).
 * Throws ChainReadError when the network cannot be read or an account is not an invoice Pawket understands.
 */
export async function readOpenInvoices(conn: ChainReader, profileKey: PublicKey, ids: string[]): Promise<Map<string, bigint>> {
  const open = new Map<string, bigint>();
  await Promise.all(
    ids.map(async (id) => {
      let acc: Awaited<ReturnType<ChainReader["getAccountInfo"]>>;
      try {
        acc = await conn.getAccountInfo(invoicePda(profileKey, onchainInvoiceId(id))[0]);
      } catch {
        throw new ChainReadError(NETWORK_DOWN);
      }
      if (!acc) return;
      if (!acc.owner.equals(PROGRAM_ID)) throw new ChainReadError(UNREADABLE_INVOICE);
      let inv: ReturnType<typeof decodeInvoice>;
      try {
        inv = decodeInvoice(acc.data);
      } catch {
        throw new ChainReadError(UNREADABLE_INVOICE);
      }
      if (!inv.profile.equals(profileKey)) throw new ChainReadError(UNREADABLE_INVOICE);
      if (inv.status === INVOICE_OPEN) open.set(id, inv.amount);
    }),
  );
  return open;
}

export type HistoryItem = {
  signature: string;
  /** Unix seconds from the block. */
  blockTime: number;
  /** Position of the event inside its transaction. */
  index: number;
  event: PocketsEvent;
};

/** Which transactions to read: older than `before` (a signature), at least `min` of them, and every one since `since`
 *  (unix seconds), never more than `cap`. */
export type HistoryOpts = { before?: string; min?: number; since?: number; cap?: number };

/**
 * The program's events for this profile, newest first, from its successful transactions only (a failed
 * transaction's inner instructions are never passed to the event reader: its events did not happen).
 * A transaction with no block time is skipped: its date would be a guess.
 */
export async function readHistory(conn: ChainReader, profileKey: PublicKey, limit = HISTORY_LIMIT): Promise<HistoryItem[]> {
  return (await readHistoryPage(conn, profileKey, { min: limit, cap: limit })).items;
}

/** As readHistory, one page of it: `next` is the signature to read on from (older ones), null at the start of history. */
export async function readHistoryPage(conn: ChainReader, profileKey: PublicKey, o: HistoryOpts): Promise<{ items: HistoryItem[]; next: string | null }> {
  const cap = Math.min(Math.max(o.cap ?? HISTORY_CAP, 1), 999);
  const min = Math.min(o.min ?? 0, cap);
  let asked: Awaited<ReturnType<ChainReader["getSignaturesForAddress"]>>;
  try {
    // one more than the cap: whether it comes back says if older history is left
    asked = await conn.getSignaturesForAddress(profileKey, { limit: cap + 1, ...(o.before ? { before: o.before } : {}) });
  } catch {
    throw new ChainReadError(NETWORK_DOWN);
  }
  const sigs = asked.slice(0, cap);
  // newest first: keep every one since `since` (one with no time counts as recent), and at least `min`
  const older = o.since === undefined ? min : sigs.findIndex((s) => typeof s.blockTime === "number" && s.blockTime < o.since!);
  const kept = sigs.slice(0, older < 0 ? sigs.length : Math.max(older, min));
  const next = kept.length && kept.length < asked.length ? kept[kept.length - 1].signature : null;
  const ok = kept.filter((s) => s.err === null);
  const out: HistoryItem[][] = [];
  const BATCH = 8;
  for (let i = 0; i < ok.length; i += BATCH) {
    const slice = ok.slice(i, i + BATCH);
    const get = (sig: string) => conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    let txs: (VersionedTransactionResponse | null)[];
    try {
      txs = await Promise.all(slice.map((s) => get(s.signature)));
      // a transaction the node listed but gives back as nothing, without its meta, or (if it succeeded) without its inner
      // instructions, where the program's events are, is one it has not caught up with: asked once more, and never passed
      // over (the page would miss a payment, and the cursor would move past it)
      txs = await Promise.all(txs.map((tx, j) => (whole(tx) ? tx : get(slice[j].signature))));
    } catch {
      throw new ChainReadError(NETWORK_DOWN);
    }
    // given back as nothing, or without its record of what ran: not caught up, so the read fails plainly
    if (txs.some((tx) => !whole(tx))) throw new ChainReadError(NETWORK_DOWN);
    txs.forEach((tx, j) => out.push(eventsOf(slice[j].signature, tx!, profileKey)));
  }
  return { items: out.flat(), next };
}

/** Given back whole: its meta, and for one that succeeded, its record of inner instructions (an empty one is fine). */
const whole = (tx: VersionedTransactionResponse | null) => !!tx?.meta && (tx.meta.err !== null || Array.isArray(tx.meta.innerInstructions));

function eventsOf(signature: string, tx: VersionedTransactionResponse, profileKey: PublicKey): HistoryItem[] {
  const meta = tx.meta;
  // only a transaction that succeeded: its events really happened
  if (!meta || meta.err !== null || typeof tx.blockTime !== "number") return [];
  const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: meta.loadedAddresses }).keySegments().flat();
  const inner = (meta.innerInstructions ?? []) as unknown as Parameters<typeof eventsFromInnerInstructions>[0];
  return eventsFromInnerInstructions(inner, keys)
    .filter((e) => e.profile.equals(profileKey))
    .map((event, index) => ({ signature, blockTime: tx.blockTime as number, index, event }));
}
