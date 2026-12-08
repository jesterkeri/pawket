import { PublicKey } from "@solana/web3.js";
import { isList } from "./split";
import { GOAL_SEED, INVOICE_SEED, PROFILE_SEED, PROGRAM_ID, VAULT_SEED } from "./constants";

const enc = new TextEncoder();

function u32le(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error(`not a u32: ${n}`);
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

/** seeds [b"profile", owner] */
export function profilePda(owner: PublicKey, programId = PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([enc.encode(PROFILE_SEED), owner.toBytes()], programId);
}

/** seeds [b"vault", profile] */
export function vaultPda(profile: PublicKey, programId = PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([enc.encode(VAULT_SEED), profile.toBytes()], programId);
}

/** seeds [b"goal", profile, goal id as u32 little endian] */
export function goalPda(profile: PublicKey, goalId: number, programId = PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([enc.encode(GOAL_SEED), profile.toBytes(), u32le(goalId)], programId);
}

/** seeds [b"invoice", profile, 16 id bytes] */
export function invoicePda(profile: PublicKey, id: Uint8Array, programId = PROGRAM_ID): [PublicKey, number] {
  // The length first, so an id of the wrong size is refused without copying it.
  if (!isList(id) || id.length !== 16) throw new Error("invoice id must be 16 bytes");
  const bytes = Array.from({ length: 16 }, (_, i) => id[i]);
  if (!bytes.every((b) => Number.isInteger(b) && b! >= 0 && b! <= 0xff)) {
    throw new Error("invoice id must be 16 bytes");
  }
  return PublicKey.findProgramAddressSync([enc.encode(INVOICE_SEED), profile.toBytes(), Uint8Array.from(bytes as number[])], programId);
}

/** The `#[event_cpi]` authority: seeds [b"__event_authority"]. */
export function eventAuthorityPda(programId = PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([enc.encode("__event_authority")], programId);
}
