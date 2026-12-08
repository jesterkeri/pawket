import { PublicKey } from "@solana/web3.js";
import { Reader } from "./borsh";
import { discriminator } from "./sha256";

export interface Profile {
  owner: PublicKey;
  mint: PublicKey;
  vault: PublicKey;
  /** Bills, Tax, Goals, Buffer, in basis points. */
  sharesBps: [number, number, number, number];
  order: [number, number, number, number];
  /** Bills and Buffer targets in base units (U64_MAX: none); Tax and Goals entries are unused. */
  targets: [bigint, bigint, bigint, bigint];
  /** Bills, Tax, Goals, Buffer, Spend. */
  balances: [bigint, bigint, bigint, bigint, bigint];
  nextGoalId: number;
  goalCount: number;
  bump: number;
  vaultBump: number;
}

export interface Goal {
  profile: PublicKey;
  id: number;
  target: bigint;
  saved: bigint;
  unlockAt: bigint;
  rentPayer: PublicKey;
  bump: number;
}

export interface Invoice {
  profile: PublicKey;
  id: Uint8Array;
  amount: bigint;
  /** INVOICE_OPEN, INVOICE_PAID or INVOICE_CANCELLED. */
  status: number;
  bump: number;
  /** The invoice's own split, or null for the profile's. */
  sharesBps: [number, number, number, number] | null;
}

export const PROFILE_DISCRIMINATOR = discriminator("account:Profile");
export const GOAL_DISCRIMINATOR = discriminator("account:Goal");
export const INVOICE_DISCRIMINATOR = discriminator("account:Invoice");

function open(data: Uint8Array, disc: Uint8Array, name: string): Reader {
  // the Reader copies the bytes at their real length; the discriminator is read from it, not from `data`
  const r = new Reader(data);
  const tag = r.bytes(8);
  for (let i = 0; i < 8; i++) if (tag[i] !== disc[i]) throw new Error(`${name}: wrong account discriminator`);
  return r;
}

/** Decoders take the account's raw data. They refuse data that is not a Uint8Array, a wrong discriminator and short data. Extra bytes are ignored, as Anchor does. */
export function decodeProfile(data: Uint8Array): Profile {
  const r = open(data, PROFILE_DISCRIMINATOR, "Profile");
  return {
    owner: r.pubkey(),
    mint: r.pubkey(),
    vault: r.pubkey(),
    sharesBps: r.u16Array4(),
    order: r.u8Array4(),
    targets: r.u64Array(4) as Profile["targets"],
    balances: r.u64Array(5) as Profile["balances"],
    nextGoalId: r.u32(),
    goalCount: r.u32(),
    bump: r.u8(),
    vaultBump: r.u8(),
  };
}

export function decodeGoal(data: Uint8Array): Goal {
  const r = open(data, GOAL_DISCRIMINATOR, "Goal");
  return { profile: r.pubkey(), id: r.u32(), target: r.u64(), saved: r.u64(), unlockAt: r.i64(), rentPayer: r.pubkey(), bump: r.u8() };
}

export function decodeInvoice(data: Uint8Array): Invoice {
  const r = open(data, INVOICE_DISCRIMINATOR, "Invoice");
  return {
    profile: r.pubkey(),
    id: r.bytes(16),
    amount: r.u64(),
    status: r.u8(),
    bump: r.u8(),
    sharesBps: r.optionTag() ? r.u16Array4() : null,
  };
}
