// The slice of the Solana network the grants need, so tests can run it against
// an offline SPL Token program. Server only.
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import bs58 from "bs58";
import { DECIMALS, TEST_DOLLAR_MINT } from "./config";

/** Thrown when a transaction was certainly not submitted, so its reservation can be given back. */
export class NotSentError extends Error {}

export type Chain = {
  genesisHash(): Promise<string>;
  latestBlockhash(): Promise<string>;
  /** Submits and waits until confirmed. Throws NotSentError only if it was certainly never submitted. */
  sendAndConfirm(tx: Transaction, blockhash: string): Promise<void>;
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

export function rpcChain(rpcUrl: string): Chain {
  const connection = new Connection(rpcUrl, "confirmed");
  return {
    genesisHash: () => connection.getGenesisHash(),
    latestBlockhash: async () => (await connection.getLatestBlockhash("confirmed")).blockhash,
    async sendAndConfirm(tx, blockhash) {
      let signature: string;
      let lastValidBlockHeight: number;
      try {
        ({ lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed"));
      } catch {
        throw new NotSentError("could not reach the network before sending");
      }
      try {
        // Preflight on: a transaction the network rejects never lands.
        signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
      } catch (e) {
        // An answer saying the simulation failed means it was not submitted; a timeout or dropped connection does not.
        if (e instanceof Error && e.name === "SendTransactionError") throw new NotSentError("rejected before sending");
        throw e;
      }
      const res = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
      if (res.value.err) throw new Error("transaction failed on chain");
    },
  };
}
