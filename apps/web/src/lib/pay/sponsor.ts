import { ComputeBudgetProgram, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { PROGRAM_ID, instructionDiscriminator } from "@pawket/pockets-client";

/**
 * The one place the sponsor key signs. The sponsor pays the network fee for a stranger's payment, so
 * it must never put its signature on anything but exactly this: a pay_invoice instruction (plus at
 * most a compute-limit instruction), with the sponsor as fee payer only and the payer as the one other
 * signer. Anything else throws and nothing is signed.
 *
 * The check runs on the transaction object that is then signed and serialized, so what was checked
 * is what is signed.
 */
export class UnsafeToSponsor extends Error {
  constructor(why: string) {
    super(`Refusing to sign: ${why}`);
    this.name = "UnsafeToSponsor";
  }
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const PAY_DISCRIMINATOR = instructionDiscriminator("pay_invoice");

export function assertSponsorSafe(tx: Transaction, sponsor: PublicKey, payer: PublicKey): void {
  if (!tx.feePayer?.equals(sponsor)) throw new UnsafeToSponsor("the sponsor is not the fee payer");
  if (!tx.recentBlockhash) throw new UnsafeToSponsor("no blockhash");
  if (payer.equals(sponsor)) throw new UnsafeToSponsor("the payer is the sponsor");
  const ixs = tx.instructions;
  if (ixs.length < 1 || ixs.length > 2) throw new UnsafeToSponsor("unexpected number of instructions");
  let pays = 0;
  let limits = 0;
  for (const ix of ixs) {
    for (const k of ix.keys) if (k.pubkey.equals(sponsor)) throw new UnsafeToSponsor("an instruction names the sponsor");
    if (ix.programId.equals(ComputeBudgetProgram.programId)) {
      // setComputeUnitLimit only: instruction 2 and a u32. (Not a price, not a loaded-data size.)
      if (ix.keys.length !== 0 || ix.data.length !== 5 || ix.data[0] !== 2) throw new UnsafeToSponsor("unexpected compute budget instruction");
      limits++;
    } else if (ix.programId.equals(PROGRAM_ID)) {
      if (ix.data.length !== 16 || !same(ix.data.subarray(0, 8), PAY_DISCRIMINATOR)) throw new UnsafeToSponsor("not a pay_invoice instruction");
      const signers = ix.keys.filter((k) => k.isSigner);
      if (signers.length !== 1 || !signers[0]!.pubkey.equals(payer)) throw new UnsafeToSponsor("the payer must be the only signer of the payment");
      pays++;
    } else {
      throw new UnsafeToSponsor("an instruction for another program");
    }
  }
  if (pays !== 1 || limits > 1) throw new UnsafeToSponsor("unexpected instructions");
  const m = tx.compileMessage();
  const keys = m.accountKeys;
  // The payer may be read-only or writable (writable when its own address is the token account it pays from);
  // the sponsor, as fee payer, is always first and writable. Either way the payer is the only other signer.
  if (m.header.numRequiredSignatures !== 2 || m.header.numReadonlySignedAccounts > 1 || !keys[0]!.equals(sponsor) || !keys[1]!.equals(payer)) {
    throw new UnsafeToSponsor("unexpected signers");
  }
}

/** Checks, signs as fee payer, and returns the transaction (payer's signature still missing) as base64. */
export function signAsSponsor(tx: Transaction, sponsor: Keypair, payer: PublicKey): string {
  assertSponsorSafe(tx, sponsor.publicKey, payer);
  tx.partialSign(sponsor);
  return Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64");
}
