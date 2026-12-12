// The slice of the Solana network the grants need, so tests can run it against
// an offline SPL Token program. Server only.
import { createHash } from "node:crypto";
import { Connection, Keypair, PublicKey, SendTransactionError, SystemProgram, Transaction } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import bs58 from "bs58";
import { fetchWithin } from "@/lib/supabase/deadline";
import { DECIMALS, TEST_DOLLAR_MINT } from "./config";

/** Longest wait for one RPC request. */
const RPC_TIMEOUT_MS = 15_000;
/** Every RPC call one request makes, together, ends within this of the chain being made (see deps.ts). */
export const CHAIN_BUDGET_MS = 40_000;
/** Least time left on the chain budget for a send to start. */
const SEND_MIN_MS = 2_000;
/** Longest wait for a sent transaction's marker to be final (about 13 s on devnet) or provably never to land.
 *  Past it the outcome is not known yet: the reservation is kept and the sweep in grant.ts settles it later.
 *  The chain budget above ends it sooner when less of it is left. One RPC request may overrun it. */
const CONFIRM_DEADLINE_MS = 30_000;
const POLL_MS = 1_000;

/** Thrown only when a transaction certainly minted nothing: it never went out (rejected by the node's own
 *  simulation, or no time left to send), or its marker proves it can never land. Its reservation can be given back. */
export class NotSentError extends Error {}

/** The node ran the preflight simulation and refused the transaction, so it never went out. */
const preflightRejected = (e: SendTransactionError) => {
  const { message = "", logs = [] } = e.transactionError;
  return /^Transaction simulation failed/.test(message) && !/already been processed|AlreadyProcessed/i.test(`${message}\n${logs.join("\n")}`);
};

export type Marker = { seed: string; address: PublicKey };
export type Entitlement = { kind: "signup" | "invoice"; id: string };

/**
 * The once-only marker of one entitlement: a 1-byte account owned by the System Program at the address derived
 * from the mint authority and a seed that names the entitlement (kind "signup" with the user id, or "invoice" with
 * the invoice id). The mint transaction creates it, and creating it fails when it already has data, so a second
 * transaction for the same entitlement always fails whole, minting nothing.
 */
export async function markerFor(authority: PublicKey, e: Entitlement): Promise<Marker> {
  const seed = createHash("sha256").update(`pawket-test-dollars:${e.kind}:${e.id.toLowerCase()}`).digest("hex").slice(0, 32);
  return { seed, address: await PublicKey.createWithSeed(authority, seed, SystemProgram.programId) };
}

/** What a finalized read of the marker account shows. */
export type MarkerRead = { exists: boolean; slot: number };

export type Chain = {
  genesisHash(): Promise<string>;
  /** A blockhash with the last block height it is valid at, from one answer, so the two always belong together. */
  latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  /** The rent-exempt minimum for a 1-byte account, asked of the network (never assumed). */
  markerRent(): Promise<number>;
  /** Submits and waits until the transaction's marker is FINALIZED. Throws NotSentError only if it certainly minted nothing;
   *  any other throw means the outcome is not known yet. `lastValidBlockHeight` is the one that came with the blockhash. */
  sendAndConfirm(tx: Transaction, lastValidBlockHeight: number, marker: PublicKey): Promise<void>;
  /** The network's block height at FINALIZED commitment, and the slot it was read at, from one answer. */
  finalizedHeight(): Promise<{ height: number; slot: number }>;
  /** The marker account at FINALIZED commitment, read at a slot of at least `minSlot` (the node errors, or says which slot it
   *  answered for). `exists` means an account with the marker's one byte of data, owned by the System Program. */
  markerAt(marker: PublicKey, minSlot: number): Promise<MarkerRead>;
};

export type Proof = "landed" | "expired" | "unknown";

/**
 * What the chain proves about a transaction, from its marker alone:
 *   landed:  the marker exists at finalized commitment. The transaction ran whole, so the dollars were minted,
 *            and finalized state never rolls back.
 *   expired: the finalized block height is past the transaction's last valid block height, AND the marker is absent
 *            at finalized commitment in a read at a slot of at least the one that height was observed at. Every
 *            block the transaction could ever have been in is then an ancestor of that finalized state, which has
 *            no marker, so it can never land.
 *   unknown: anything else (a lagging or failing node, a height not yet past, an odd answer). Nothing is concluded.
 * This is the only evidence on which a sent reservation is ever given back.
 */
export async function proveMarker(chain: Pick<Chain, "finalizedHeight" | "markerAt">, marker: PublicKey, lastValidBlockHeight: number): Promise<Proof> {
  const { height, slot } = await chain.finalizedHeight();
  if (!Number.isFinite(height) || !Number.isFinite(slot)) return "unknown";
  const read = await chain.markerAt(marker, slot);
  if (read.exists === true) return "landed";
  if (read.exists !== false || !Number.isFinite(read.slot) || read.slot < slot) return "unknown";
  return height > lastValidBlockHeight ? "expired" : "unknown";
}

/** The mint transaction, signed by the authority (who also pays the fee and the account rents). In order: fund the marker,
 *  create it (fails when it already exists), create the token account if needed, mint, and for a sign-up send the wallet
 *  its deposit of devnet SOL (`depositLamports`, 0 for none). All or nothing. */
export function buildMintTransaction(
  authority: Keypair,
  owner: PublicKey,
  amount: bigint,
  blockhash: string,
  marker: Marker,
  markerLamports: number,
  depositLamports = 0,
): { tx: Transaction; signature: string } {
  // allowOwnerOffCurve: a smart wallet's address is a program address, not an ordinary key.
  const ata = getAssociatedTokenAddressSync(TEST_DOLLAR_MINT, owner, true, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
  const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: blockhash });
  tx.add(
    // A transfer, not createAccount: someone sending lamports to the marker's address first cannot block it.
    SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: marker.address, lamports: markerLamports }),
    SystemProgram.allocate({
      accountPubkey: marker.address,
      basePubkey: authority.publicKey,
      seed: marker.seed,
      space: 1,
      programId: SystemProgram.programId,
    }),
    createAssociatedTokenAccountIdempotentInstruction(authority.publicKey, ata, owner, TEST_DOLLAR_MINT, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID),
    createMintToCheckedInstruction(TEST_DOLLAR_MINT, ata, authority.publicKey, amount, DECIMALS, [], TOKEN_PROGRAM_ID),
  );
  if (depositLamports > 0) tx.add(SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: owner, lamports: depositLamports }));
  tx.sign(authority);
  return { tx, signature: bs58.encode(tx.signature as Uint8Array) };
}

/** A chain for one request: made per request, so `end` bounds all of that request's RPC calls together. */
export function rpcChain(rpcUrl: string, end = performance.now() + CHAIN_BUDGET_MS): Chain {
  // Every RPC request has a deadline, all of them together end by `end`, and web3.js's own retries on a busy
  // node (each with a fresh wait) are off: a busy node is a failed call, which the grant handles.
  const connection = new Connection(rpcUrl, { commitment: "confirmed", fetch: fetchWithin(end, RPC_TIMEOUT_MS), disableRetryOnRateLimit: true });
  const finalizedHeight = async () => {
    // One answer for both, so the slot is the one the height was read at.
    const e = await connection.getEpochInfo("finalized");
    if (typeof e.blockHeight !== "number" || typeof e.absoluteSlot !== "number") throw new Error("the node did not give a finalized block height");
    return { height: e.blockHeight, slot: e.absoluteSlot };
  };
  const markerAt = async (marker: PublicKey, minSlot: number): Promise<MarkerRead> => {
    const r = await connection.getAccountInfoAndContext(marker, { commitment: "finalized", minContextSlot: minSlot });
    const a = r.value;
    return { exists: a !== null && a.owner.equals(SystemProgram.programId) && a.data.length === 1, slot: r.context.slot };
  };
  return {
    genesisHash: () => connection.getGenesisHash(),
    latestBlockhash: () => connection.getLatestBlockhash("confirmed"),
    markerRent: () => connection.getMinimumBalanceForRentExemption(1),
    finalizedHeight,
    markerAt,
    async sendAndConfirm(tx, lastValidBlockHeight, marker) {
      // Too little time left to send and hear back: certainly not sent, so the reservation can be given back.
      if (end - performance.now() < SEND_MIN_MS) throw new NotSentError("out of time before sending");
      try {
        // Preflight on: a transaction the network rejects never lands.
        await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
      } catch (e) {
        // Only the node's own "simulation failed" answer means it was not submitted. A timeout, a dropped
        // connection or any other error does not, and "already processed" means it is in a block.
        if (e instanceof SendTransactionError && preflightRejected(e)) throw new NotSentError("rejected before sending");
        throw e;
      }
      // Polled over plain requests (no websocket). Only the marker at finalized commitment says anything: success once
      // it exists, release once it provably never will (see proveMarker). A signature's status says neither.
      // A clock that never steps backwards, so the deadline holds whatever the wall clock does.
      const until = Math.min(performance.now() + CONFIRM_DEADLINE_MS, end);
      while (performance.now() < until) {
        try {
          const proof = await proveMarker({ finalizedHeight, markerAt }, marker, lastValidBlockHeight);
          if (proof === "landed") return;
          if (proof === "expired") throw new NotSentError("expired unconfirmed");
        } catch (e) {
          if (e instanceof NotSentError) throw e;
          // the node did not answer: keep asking until the deadline
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
      throw new Error("not final yet; the outcome is not known");
    },
  };
}
