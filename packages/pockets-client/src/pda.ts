import { PublicKey } from "@solana/web3.js";
import { isBytes } from "./borsh";
import { isList } from "./split";
import { GOAL_SEED, INVOICE_SEED, PROFILE_SEED, PROGRAM_ID, VAULT_SEED } from "./constants";

const enc = new TextEncoder();

/** A key's 32 bytes, or a throw: a shorter or longer buffer must never become some other, valid-looking address. */
function keyBytes(k: PublicKey, what: string): Uint8Array {
  const b = typeof (k as PublicKey | null)?.toBytes === "function" ? k.toBytes() : null;
  if (!isBytes(b) || b.length !== 32) throw new Error(`${what} must be a 32-byte key`);
  return Uint8Array.from(b);
}
/** The program id as this copy of web3.js's PublicKey, checked the same way. */
const pid = (programId: PublicKey) => new PublicKey(keyBytes(programId, "programId"));

function u32le(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error("not a u32");
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

/** seeds [b"profile", owner] */
export function profilePda(owner: PublicKey, programId = PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([enc.encode(PROFILE_SEED), keyBytes(owner, "owner")], pid(programId));
}

/** seeds [b"vault", profile] */
export function vaultPda(profile: PublicKey, programId = PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([enc.encode(VAULT_SEED), keyBytes(profile, "profile")], pid(programId));
}

/** seeds [b"goal", profile, goal id as u32 little endian] */
export function goalPda(profile: PublicKey, goalId: number, programId = PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([enc.encode(GOAL_SEED), keyBytes(profile, "profile"), u32le(goalId)], pid(programId));
}

/** seeds [b"invoice", profile, 16 id bytes] */
export function invoicePda(profile: PublicKey, id: Uint8Array, programId = PROGRAM_ID): [PublicKey, number] {
  // The length first, so an id of the wrong size is refused without copying it.
  if (!isList(id) || id.length !== 16) throw new Error("invoice id must be 16 bytes");
  const bytes = Array.from({ length: 16 }, (_, i) => id[i]);
  if (!bytes.every((b) => Number.isInteger(b) && b! >= 0 && b! <= 0xff)) {
    throw new Error("invoice id must be 16 bytes");
  }
  return PublicKey.findProgramAddressSync([enc.encode(INVOICE_SEED), keyBytes(profile, "profile"), Uint8Array.from(bytes as number[])], pid(programId));
}

/** The `#[event_cpi]` authority: seeds [b"__event_authority"]. */
export function eventAuthorityPda(programId = PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([enc.encode("__event_authority")], pid(programId));
}
