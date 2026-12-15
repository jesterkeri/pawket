// What Pawket's fee relayer will put its signature on. LazorKit's own devnet relayer began refusing every request
// without an API key (15 Dec), so Pawket's passkey wallets now send through this one, paid by Pawket's sponsor key.
// The sponsor must never sign anything but a LazorKit wallet transaction that uses it as fee payer and as LazorKit's
// payer, nothing more. Anything else throws and nothing is signed. A simulation then caps what the sponsor may lose
// (relay.ts); this check is the part that needs no network.
import { PROGRAM_ID_DEVNET } from "@lazorkit/wallet/core";
import { ComputeBudgetProgram, PublicKey, type VersionedTransaction } from "@solana/web3.js";

export class UnsafeToRelay extends Error {
  constructor(why: string) {
    super(`This transaction is not allowed: ${why}`);
    this.name = "UnsafeToRelay";
  }
}

/** LazorKit v2's devnet program, from its SDK (as this app's own PublicKey). */
export const LAZORKIT_PROGRAM = new PublicKey(PROGRAM_ID_DEVNET.toBase58());
/** Solana's passkey (P-256) signature check, which LazorKit's transactions start with. */
export const SECP256R1_PROGRAM = new PublicKey("Secp256r1SigVerify1111111111111111111111111");
/** Most instructions one relayed transaction may carry (LazorKit's own use one or two, plus compute budget). */
export const MAX_INSTRUCTIONS = 6;
/** The highest compute-unit price the sponsor pays, in micro-lamports (a priority fee is the fee payer's cost). */
export const MAX_CU_PRICE = 100_000;
/**
 * The LazorKit instructions Pawket's wallet uses, by their first data byte: CreateWallet (connect) and Execute
 * (signAndSend). Nothing else is sponsored: sessions, extra authorities and deferred execution create accounts with the
 * sponsor's rent that Pawket has no use for, and the protocol's admin instructions are not a wallet's.
 */
const WALLET_OPS: ReadonlySet<number> = new Set([0, 4]);

export function assertRelaySafe(tx: VersionedTransaction, sponsor: PublicKey): void {
  const m = tx.message;
  const keys = m.staticAccountKeys;
  if (!keys[0]?.equals(sponsor)) throw new UnsafeToRelay("the relayer is not the fee payer");
  if (m.header.numRequiredSignatures < 1 || tx.signatures.length !== m.header.numRequiredSignatures) throw new UnsafeToRelay("unexpected signatures");
  // every key once: the sponsor may be named only at index 0, and the runtime would refuse a repeated key anyway
  if (new Set(keys.map((k) => k.toBase58())).size !== keys.length) throw new UnsafeToRelay("an account is listed twice");
  // keys from a lookup table could name the sponsor again outside these checks; LazorKit's transactions use none
  if ("addressTableLookups" in m && m.addressTableLookups.length > 0) throw new UnsafeToRelay("address lookup tables are not accepted");
  const ixs = m.compiledInstructions;
  if (ixs.length < 1 || ixs.length > MAX_INSTRUCTIONS) throw new UnsafeToRelay("unexpected number of instructions");
  let lazorkit = 0;
  for (const ix of ixs) {
    const program = keys[ix.programIdIndex];
    if (!program || ix.programIdIndex === 0) throw new UnsafeToRelay("an instruction for an unknown program");
    if (program.equals(LAZORKIT_PROGRAM)) {
      if (!WALLET_OPS.has(ix.data[0] ?? -1)) throw new UnsafeToRelay("a LazorKit instruction Pawket's wallet does not use");
      // LazorKit takes its payer as its first account; the sponsor may be that, once, and nowhere else, so the program
      // gets no second handle on the sponsor's signature to pass on to another program
      if (ix.accountKeyIndexes[0] !== 0 || ix.accountKeyIndexes.indexOf(0, 1) !== -1) throw new UnsafeToRelay("the relayer is named outside LazorKit's payer");
      lazorkit++;
    } else if (program.equals(SECP256R1_PROGRAM)) {
      if (ix.accountKeyIndexes.length !== 0) throw new UnsafeToRelay("unexpected signature-check accounts");
    } else if (program.equals(ComputeBudgetProgram.programId)) {
      const d = ix.data;
      if (ix.accountKeyIndexes.length !== 0) throw new UnsafeToRelay("unexpected compute budget accounts");
      // setComputeUnitLimit (2, u32) or setComputeUnitPrice (3, u64 micro-lamports, capped)
      if (d.length === 5 && d[0] === 2) continue;
      if (d.length === 9 && d[0] === 3 && Buffer.from(d).readBigUInt64LE(1) <= BigInt(MAX_CU_PRICE)) continue;
      throw new UnsafeToRelay("unexpected compute budget instruction");
    } else {
      throw new UnsafeToRelay("an instruction for another program");
    }
  }
  if (lazorkit < 1) throw new UnsafeToRelay("not a LazorKit wallet transaction");
}
