import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { Writer, isBytes, key32 } from "./borsh";
import { FUNDED, MAX_GOALS, PROGRAM_ID, mintFor, type Cluster } from "./constants";
import { eventAuthorityPda, goalPda, invoicePda, profilePda, vaultPda } from "./pda";
import { discriminator } from "./sha256";
import { isList, readList } from "./split";

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

/** The associated token account address of `owner` for `mint` (owner may be a PDA). */
export function associatedTokenAddress(owner: PublicKey, mint: PublicKey): PublicKey {
  // through key(): a 31- or 33-byte "key" would give some other, valid-looking address
  return PublicKey.findProgramAddressSync([key(owner).toBytes(), TOKEN_PROGRAM_ID.toBytes(), key(mint).toBytes()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];
}

/** Anchor's instruction discriminator: sha256("global:<name>")[..8]. */
export function instructionDiscriminator(name: string): Uint8Array {
  return discriminator(`global:${name}`);
}

/** The four shares (Bills, Tax, Goals, Buffer) in basis points, and the pocket order (display only). */
export type Shares = readonly [number, number, number, number];
export type Order = readonly [number, number, number, number];

type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
/** Only a key is a key: something whose toBytes() gives exactly 32 bytes, as a PublicKey from any copy of web3.js does
 *  (any such object is taken as the key those bytes spell). new PublicKey alone would turn a number, an empty array
 *  or a short buffer into some other, valid-looking key. */
function key(k: unknown): PublicKey {
  const bytes = typeof (k as PublicKey | null)?.toBytes === "function" ? (k as PublicKey).toBytes() : null;
  const b = key32(bytes);
  if (!b) throw new Error("expected a PublicKey");
  return new PublicKey(b);
}
/** The longest list any builder takes (goal ids, MAX_GOALS, and an invoice id, 16 bytes); shares and order are shorter. */
const MAX_LIST = 16;
/** Every field a builder reads. Each is read once here, inherited ones too, so a value on the prototype is used
 *  rather than silently replaced by a default (a programId there must not become PROGRAM_ID). */
const FIELDS = ["amount", "bills", "buffer", "cluster", "from", "goalId", "goalIds", "id", "order", "owner", "payer", "payerToken", "pocket", "profileOwner", "programId", "rentPayer", "shares", "target", "to", "unlockAt", "useSplit"];
/** Fields that hold keys ("to" is a pocket number in moveBetween, so numbers are left as they are). */
const KEY_FIELDS = ["payer", "owner", "profileOwner", "payerToken", "rentPayer", "to", "programId"];
/** The arguments with each key read once: an object whose toBytes answers differently on each call must not give an
 *  instruction a signer of one owner and a profile of another. */
/** Not a key and not a list: every check a builder makes on a field refuses it. */
const INVALID = Object.freeze(Object.create(null));
function once<T extends object>(a: T): T {
  if (typeof a !== "object" || a === null) throw new Error("expected an arguments object");
  const out: Record<string, unknown> = {};
  // a field that throws when read is INVALID too, so it refuses only a builder that takes it
  for (const f of FIELDS) {
    try {
      if (f in a) out[f] = (a as Record<string, unknown>)[f];
    } catch {
      out[f] = INVALID;
    }
  }
  // A value that cannot be read as a key or a list becomes INVALID, which the builder refuses only if it uses that
  // field: a field a builder does not take (payer: null on setTargets) must not refuse the call.
  for (const f of KEY_FIELDS) {
    if (out[f] === undefined || typeof out[f] === "number") continue;
    try {
      out[f] = key(out[f]);
    } catch {
      out[f] = INVALID;
    }
  }
  // Lists too (a Proxy passes Array.isArray, and a typed array's own `length` can lie): read once with readList into
  // a plain array. Every list a builder takes has at most 16 entries, so a longer one is refused before it is copied.
  for (const f of ["shares", "order", "goalIds", "id"]) {
    try {
      if (isList(out[f])) out[f] = readList(out[f], MAX_LIST) ?? INVALID;
    } catch {
      out[f] = INVALID;
    }
  }
  return out as T;
}
const m = (pubkey: PublicKey, isSigner: boolean, isWritable: boolean): Meta => ({ pubkey: key(pubkey), isSigner, isWritable });

/** The two accounts `#[event_cpi]` appends to a struct. */
function eventMetas(programId: PublicKey): Meta[] {
  return [m(eventAuthorityPda(programId)[0], false, false), m(programId, false, false)];
}

function build(programId: PublicKey, name: string, args: Writer, keys: Meta[]): TransactionInstruction {
  const data = new Writer().bytes(instructionDiscriminator(name)).bytes(args.out()).out();
  return new TransactionInstruction({ programId: key(programId), keys, data: Buffer.from(data) });
}

interface Common {
  programId?: PublicKey;
}

/** Accounts of OwnerOnly: owner (signer), profile (writable) + event accounts. */
function ownerOnlyKeys(owner: PublicKey, programId: PublicKey): Meta[] {
  return [m(owner, true, false), m(profilePda(owner, programId)[0], false, true), ...eventMetas(programId)];
}

/** Accounts of OwnerGoal: owner, profile (writable), goal (writable) + event accounts. */
function ownerGoalKeys(owner: PublicKey, goalId: number, programId: PublicKey): Meta[] {
  const profile = profilePda(owner, programId)[0];
  return [m(owner, true, false), m(profile, false, true), m(goalPda(profile, goalId, programId)[0], false, true), ...eventMetas(programId)];
}

/** Accounts of PayIn: payer (signer, not the fee payer), payer token, profile, vault, mint, token program. */
function payInKeys(payer: PublicKey, payerToken: PublicKey, profileOwner: PublicKey, cluster: Cluster, programId: PublicKey): Meta[] {
  const profile = profilePda(profileOwner, programId)[0];
  return [
    m(payer, true, false),
    m(payerToken, false, true),
    m(profile, false, true),
    m(vaultPda(profile, programId)[0], false, true),
    m(mintFor(cluster), false, false),
    m(TOKEN_PROGRAM_ID, false, false),
  ];
}

/** Goals as writable remaining accounts, in goal id order. Required by split payments. */
function goalMetas(profile: PublicKey, goalIds: readonly number[], programId: PublicKey): Meta[] {
  // an array or a typed array (a Set or another iterable would skip the checks below), read once; the program holds
  // at most MAX_GOALS goals, so a longer list is refused before any work
  const ids = readList(goalIds, MAX_GOALS);
  if (!ids) throw new Error(`goalIds must be an array of at most ${MAX_GOALS} goal ids`);
  // a hole reads as undefined, so it is refused here rather than skipped
  if (!ids.every((id) => Number.isInteger(id) && (id as number) >= 0 && (id as number) <= 0xffffffff)) throw new Error("goalIds must be whole goal ids, with no holes");
  for (let i = 1; i < ids.length; i++) {
    if ((ids[i] as number) <= (ids[i - 1] as number)) throw new Error("goalIds must be strictly increasing");
  }
  // a plain array (not goalIds.map: a typed array's map would keep its own element type)
  return (ids as number[]).map((id) => m(goalPda(profile, id, programId)[0], false, true));
}

export function initProfile(a: Common & { payer: PublicKey; owner: PublicKey; cluster: Cluster; shares: Shares; order: Order }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  const profile = profilePda(a.owner, programId)[0];
  return build(programId, "init_profile", new Writer().u16Array(a.shares, FUNDED).u8Array(a.order, FUNDED), [
    m(a.payer, true, true),
    m(a.owner, true, false),
    m(profile, false, true),
    m(mintFor(a.cluster), false, false),
    m(vaultPda(profile, programId)[0], false, true),
    m(TOKEN_PROGRAM_ID, false, false),
    m(SystemProgram.programId, false, false),
    ...eventMetas(programId),
  ]);
}

export function setSplit(a: Common & { owner: PublicKey; shares: Shares; order: Order }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  return build(programId, "set_split", new Writer().u16Array(a.shares, FUNDED).u8Array(a.order, FUNDED), ownerOnlyKeys(a.owner, programId));
}

/** `bills` and `buffer` are base units; U64_MAX means no target. */
export function setTargets(a: Common & { owner: PublicKey; bills: bigint; buffer: bigint }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  return build(programId, "set_targets", new Writer().u64(a.bills).u64(a.buffer), ownerOnlyKeys(a.owner, programId));
}

/** `shares`: the invoice's own split, or omitted/null to use the profile's at payment time. */
export function openInvoice(
  a: Common & { payer: PublicKey; owner: PublicKey; id: Uint8Array; amount: bigint; shares?: Shares | null },
): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  const profile = profilePda(a.owner, programId)[0];
  return build(programId, "open_invoice", new Writer().u8Array(a.id, 16).u64(a.amount).optU16Array(a.shares, FUNDED), [
    m(a.payer, true, true),
    m(a.owner, true, false),
    m(profile, false, false),
    m(invoicePda(profile, a.id, programId)[0], false, true),
    m(SystemProgram.programId, false, false),
    ...eventMetas(programId),
  ]);
}

function ownerInvoice(name: string, args: Writer, owner: PublicKey, id: Uint8Array, programId: PublicKey): TransactionInstruction {
  const profile = profilePda(owner, programId)[0];
  return build(programId, name, args, [
    m(owner, true, false),
    m(profile, false, false),
    m(invoicePda(profile, id, programId)[0], false, true),
    ...eventMetas(programId),
  ]);
}

export function setInvoiceAmount(a: Common & { owner: PublicKey; id: Uint8Array; amount: bigint }): TransactionInstruction {
  a = once(a);
  return ownerInvoice("set_invoice_amount", new Writer().u64(a.amount), a.owner, a.id, a.programId === undefined ? PROGRAM_ID : a.programId);
}

export function cancelInvoice(a: Common & { owner: PublicKey; id: Uint8Array }): TransactionInstruction {
  a = once(a);
  return ownerInvoice("cancel_invoice", new Writer(), a.owner, a.id, a.programId === undefined ? PROGRAM_ID : a.programId);
}

interface PayArgs extends Common {
  /** Signs for `payerToken`. Not the fee payer (that is the transaction's own). */
  payer: PublicKey;
  payerToken: PublicKey;
  /** The recipient: the owner of the profile being paid. */
  profileOwner: PublicKey;
  cluster: Cluster;
  /** Ids of every goal the profile has, increasing. A split payment must name them all. */
  goalIds: readonly number[];
  amount: bigint;
}

export function payInvoice(a: PayArgs & { id: Uint8Array }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  const profile = profilePda(a.profileOwner, programId)[0];
  return build(programId, "pay_invoice", new Writer().u64(a.amount), [
    ...payInKeys(a.payer, a.payerToken, a.profileOwner, a.cluster, programId),
    m(invoicePda(profile, a.id, programId)[0], false, true),
    ...eventMetas(programId),
    ...goalMetas(profile, a.goalIds, programId),
  ]);
}

/**
 * `useSplit: false` only works when the payer is the owner: for anyone else the program splits anyway, so the
 * builder refuses it rather than build an instruction that means something else.
 */
export function deposit(a: PayArgs & { useSplit: boolean }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  // Compared as bytes (through key), so a PublicKey from any copy of web3.js counts, as in every other builder.
  if (a.useSplit === false && !key(a.payer).equals(key(a.profileOwner))) {
    throw new Error("useSplit: false needs the profile owner as payer; the program splits anyone else's deposit");
  }
  const profile = profilePda(a.profileOwner, programId)[0];
  return build(programId, "deposit", new Writer().u64(a.amount).bool(a.useSplit), [
    ...payInKeys(a.payer, a.payerToken, a.profileOwner, a.cluster, programId),
    ...eventMetas(programId),
    ...goalMetas(profile, a.goalIds, programId),
  ]);
}

/** `to` must be a token account whose authority is the owner. `pocket` is not Goals. */
export function withdraw(a: Common & { owner: PublicKey; cluster: Cluster; to: PublicKey; pocket: number; amount: bigint }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  const profile = profilePda(a.owner, programId)[0];
  return build(programId, "withdraw", new Writer().u8(a.pocket).u64(a.amount), [
    m(a.owner, true, false),
    m(profile, false, true),
    m(vaultPda(profile, programId)[0], false, true),
    m(mintFor(a.cluster), false, false),
    m(a.to, false, true),
    m(TOKEN_PROGRAM_ID, false, false),
    ...eventMetas(programId),
  ]);
}

export function moveBetween(a: Common & { owner: PublicKey; from: number; to: number; amount: bigint }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  return build(programId, "move_between", new Writer().u8(a.from).u8(a.to).u64(a.amount), ownerOnlyKeys(a.owner, programId));
}

/**
 * `goalId` must be the profile's current `nextGoalId` (read it from the decoded profile): the
 * goal's address is derived from it. `unlockAt` is a unix time, 0 for flexible.
 */
export function createGoal(
  a: Common & { payer: PublicKey; owner: PublicKey; goalId: number; target: bigint; unlockAt: bigint },
): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  const profile = profilePda(a.owner, programId)[0];
  return build(programId, "create_goal", new Writer().u64(a.target).i64(a.unlockAt), [
    m(a.payer, true, true),
    m(a.owner, true, false),
    m(profile, false, true),
    m(goalPda(profile, a.goalId, programId)[0], false, true),
    m(SystemProgram.programId, false, false),
    ...eventMetas(programId),
  ]);
}

export function updateGoal(a: Common & { owner: PublicKey; goalId: number; target: bigint; unlockAt: bigint }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  return build(programId, "update_goal", new Writer().u64(a.target).i64(a.unlockAt), ownerGoalKeys(a.owner, a.goalId, programId));
}

export function fundGoal(a: Common & { owner: PublicKey; goalId: number; from: number; amount: bigint }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  return build(programId, "fund_goal", new Writer().u8(a.from).u64(a.amount), ownerGoalKeys(a.owner, a.goalId, programId));
}

export function releaseGoal(a: Common & { owner: PublicKey; goalId: number; amount: bigint }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  return build(programId, "release_goal", new Writer().u64(a.amount), ownerGoalKeys(a.owner, a.goalId, programId));
}

/** `rentPayer` must be the goal's recorded `rentPayer`; it gets the rent back. */
export function closeGoal(a: Common & { owner: PublicKey; goalId: number; rentPayer: PublicKey }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  const profile = profilePda(a.owner, programId)[0];
  return build(programId, "close_goal", new Writer(), [
    m(a.owner, true, false),
    m(profile, false, true),
    m(goalPda(profile, a.goalId, programId)[0], false, true),
    m(a.rentPayer, false, true),
    ...eventMetas(programId),
  ]);
}

export function reconcile(a: Common & { owner: PublicKey }): TransactionInstruction {
  a = once(a);
  const programId = a.programId === undefined ? PROGRAM_ID : a.programId;
  const profile = profilePda(a.owner, programId)[0];
  return build(programId, "reconcile", new Writer(), [
    m(a.owner, true, false),
    m(profile, false, true),
    m(vaultPda(profile, programId)[0], false, false),
    ...eventMetas(programId),
  ]);
}
