// The slice of the Solana network the grants need, so tests can run it against
// an offline SPL Token program. Server only.
import { Connection, Keypair, PublicKey, SendTransactionError, Transaction, type SignatureStatus } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import bs58 from "bs58";
import { fetchWithin } from "@/lib/supabase/deadline";
import { DECIMALS, HISTORY_CANARY, TEST_DOLLAR_MINT } from "./config";

/** Longest wait for one RPC request. */
const RPC_TIMEOUT_MS = 15_000;
/** Every RPC call one request makes, together, ends within this of the chain being made (see deps.ts). */
export const CHAIN_BUDGET_MS = 40_000;
/** Least time left on the chain budget for a send to start. */
const SEND_MIN_MS = 2_000;
/** Longest wait for a sent transaction to confirm or show it expired. Past it the outcome is unknown:
 *  the reservation is kept, and the sweep in grant.ts settles it from the chain's history after 5 minutes.
 *  One RPC request may overrun it. */
const CONFIRM_DEADLINE_MS = 20_000;
const POLL_MS = 1_000;

/** Thrown when a transaction certainly minted nothing (never submitted, rejected, failed on chain or
 *  expired unconfirmed), so its reservation can be given back. */
export class NotSentError extends Error {}

/** The node ran the preflight simulation and refused the transaction, so it never went out. */
const preflightRejected = (e: SendTransactionError) => {
  const { message = "", logs = [] } = e.transactionError;
  return /^Transaction simulation failed/.test(message) && !/already been processed|AlreadyProcessed/i.test(`${message}\n${logs.join("\n")}`);
};

export type Outcome = "landed" | "failed" | "none" | "unknown";

export type Chain = {
  genesisHash(): Promise<string>;
  /** A blockhash with the last block height it is valid at, from one answer, so the two always belong together. */
  latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  /** Submits and waits until confirmed. Throws NotSentError only if it certainly minted nothing.
   *  `lastValidBlockHeight` is the one that came with the blockhash the transaction was signed with. */
  sendAndConfirm(tx: Transaction, lastValidBlockHeight: number): Promise<void>;
  /** The network's current block height and the slot it was read at, from one answer (confirmed). */
  tip(): Promise<{ height: number; slot: number }>;
  /** What the network's history says of each signature: landed, failed (ran, changed nothing), none (no trace) or unknown.
   *  "none" only from an answer at least as recent as `atSlot` (from tip()), since a node that is behind knows nothing of the
   *  newer slots, and only from a node that proves in the same answer that it keeps history from before any grant. */
  outcomes(signatures: string[], atSlot: number): Promise<Outcome[]>;
};

/** The mint transaction, signed by the authority (who also pays the fee and the account rent). */
export function buildMintTransaction(authority: Keypair, owner: PublicKey, amount: bigint, blockhash: string): { tx: Transaction; signature: string } {
  // allowOwnerOffCurve: a smart wallet's address is a program address, not an ordinary key.
  const ata = getAssociatedTokenAddressSync(TEST_DOLLAR_MINT, owner, true, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
  const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: blockhash });
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(authority.publicKey, ata, owner, TEST_DOLLAR_MINT, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID),
    createMintToCheckedInstruction(TEST_DOLLAR_MINT, ata, authority.publicKey, amount, DECIMALS, [], TOKEN_PROGRAM_ID),
  );
  tx.sign(authority);
  return { tx, signature: bs58.encode(tx.signature as Uint8Array) };
}

/** A chain for one request: made per request, so `end` bounds all of that request's RPC calls together. */
export function rpcChain(rpcUrl: string, end = performance.now() + CHAIN_BUDGET_MS): Chain {
  // Every RPC request has a deadline, all of them together end by `end`, and web3.js's own retries on a busy
  // node (each with a fresh wait) are off: a busy node is a failed call, which the grant handles.
  const connection = new Connection(rpcUrl, { commitment: "confirmed", fetch: fetchWithin(end, RPC_TIMEOUT_MS), disableRetryOnRateLimit: true });
  return {
    genesisHash: () => connection.getGenesisHash(),
    latestBlockhash: () => connection.getLatestBlockhash("confirmed"),
    async tip() {
      // One answer for both, so the slot is the one the height was read at.
      const e = await connection.getEpochInfo("confirmed");
      return { height: e.blockHeight ?? 0, slot: e.absoluteSlot };
    },
    async outcomes(signatures, atSlot) {
      if (signatures.length === 0) return [];
      // The mint's creation is asked about in the same request, so the proof of history comes from the same answer.
      const answer = await connection.getSignatureStatuses([...signatures, HISTORY_CANARY], { searchTransactionHistory: true });
      const v: unknown = answer.value;
      const current = typeof answer.context?.slot === "number" && answer.context.slot >= atSlot;
      // Only an answer for every signature counts; a short or missing list says nothing about any of them.
      if (!Array.isArray(v) || v.length !== signatures.length + 1) return signatures.map(() => "unknown");
      const canary = v[signatures.length] as SignatureStatus | null | undefined;
      const keepsHistory = typeof canary === "object" && canary !== null && !canary.err && (canary.confirmationStatus === "confirmed" || canary.confirmationStatus === "finalized");
      return signatures.map((_, i) => {
        const s = v[i] as SignatureStatus | null | undefined;
        // Only an explicit null, from a node that is not behind and keeps history, is "no trace"; anything else that is not a status is no answer.
        if (s === null) return current && keepsHistory ? "none" : "unknown";
        if (typeof s !== "object" || s === undefined) return "unknown";
        if (s.confirmationStatus !== "confirmed" && s.confirmationStatus !== "finalized") return "unknown";
        return s.err ? "failed" : "landed";
      });
    },
    async sendAndConfirm(tx, lastValidBlockHeight) {
      // Our own signature, not whatever the node answers: only it names the transaction we signed.
      const signature = bs58.encode(tx.signature as Uint8Array);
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
      // Polled over plain requests (no websocket): only the signature's own status says it landed,
      // and expiry counts only once the network shows no trace of it.
      const status = async (history: boolean, atSlot = 0) => {
        const answer = await connection.getSignatureStatuses([signature], { searchTransactionHistory: history });
        const v: unknown = answer.value;
        if (!Array.isArray(v) || v.length !== 1) return "pending";
        const s = v[0] as SignatureStatus | null | undefined;
        // "No trace" counts only from a node at least as recent as the one that said the blockhash expired.
        if (s === null) return typeof answer.context?.slot === "number" && answer.context.slot >= atSlot ? "none" : "pending";
        if (typeof s !== "object" || s === undefined) return "pending";
        if (s.confirmationStatus !== "confirmed" && s.confirmationStatus !== "finalized") return "pending";
        // It ran and failed: a failed transaction changes no balance.
        return s.err ? "failed" : "landed";
      };
      const settle = (st: string) => {
        if (st === "landed") return true;
        if (st === "failed") throw new NotSentError("failed on chain");
        return false;
      };
      // A clock that never steps backwards, so the deadline holds whatever the wall clock does.
      const until = Math.min(performance.now() + CONFIRM_DEADLINE_MS, end);
      while (performance.now() < until) {
        try {
          if (settle(await status(false))) return;
          const e = await connection.getEpochInfo("confirmed");
          if ((e.blockHeight ?? 0) > lastValidBlockHeight) {
            const last = await status(true, e.absoluteSlot);
            if (settle(last)) return;
            // Past its blockhash's last valid height with no trace anywhere: it can never land.
            if (last === "none") throw new NotSentError("expired unconfirmed");
          }
        } catch (e) {
          if (e instanceof NotSentError) throw e;
          // the node did not answer: keep asking until the deadline
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
      throw new Error("confirmation timed out; the outcome is unknown");
    },
  };
}
