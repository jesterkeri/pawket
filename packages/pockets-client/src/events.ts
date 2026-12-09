import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { Reader, isBytes, key32 } from "./borsh";
import { MAX_GOALS, PROGRAM_ID } from "./constants";
import { eventAuthorityPda } from "./pda";
import { discriminator } from "./sha256";
import { isList, lengthOf, readList } from "./split";

type Four = [number, number, number, number];

export interface GoalFill {
  goal: number;
  amount: bigint;
}

export type PocketsEvent =
  | { name: "PaymentSplit"; profile: PublicKey; invoice: Uint8Array | null; payer: PublicKey; amount: bigint; bills: bigint; tax: bigint; goals: bigint; buffer: bigint; spend: bigint; goalFills: GoalFill[] }
  | { name: "InvoiceOpened"; profile: PublicKey; id: Uint8Array; amount: bigint; sharesBps: Four | null }
  | { name: "InvoiceRepriced"; profile: PublicKey; id: Uint8Array; amount: bigint }
  | { name: "InvoiceCancelled"; profile: PublicKey; id: Uint8Array }
  | { name: "SplitChanged"; profile: PublicKey; sharesBps: Four; order: Four }
  | { name: "Withdrawn"; profile: PublicKey; pocket: number; to: PublicKey; amount: bigint }
  | { name: "Moved"; profile: PublicKey; from: number; to: number; amount: bigint }
  | { name: "GoalMoved"; profile: PublicKey; goal: number; pocket: number; amount: bigint; intoGoal: boolean }
  | { name: "GoalClosed"; profile: PublicKey; goal: number }
  | { name: "Reconciled"; profile: PublicKey; amount: bigint }
  | { name: "ProfileCreated"; profile: PublicKey; owner: PublicKey; mint: PublicKey; sharesBps: Four; order: Four }
  | { name: "TargetsChanged"; profile: PublicKey; bills: bigint; buffer: bigint }
  | { name: "GoalCreated"; profile: PublicKey; goal: number; target: bigint; unlockAt: bigint }
  | { name: "GoalUpdated"; profile: PublicKey; goal: number; target: bigint; unlockAt: bigint };

/** Whether `k` is the key `want`, by its 32 bytes: a key resolved from RPC JSON can be missing, and an object whose
 *  `equals` always says yes is not a key. Never throws. */
const sameKey = (k: unknown, want: PublicKey): boolean => {
  // the common case of a missing or wrong-shaped key answered without a throw, which costs microseconds each
  try {
    if (typeof k !== "object" || k === null || typeof (k as PublicKey).toBytes !== "function") return false;
    const b = key32((k as PublicKey).toBytes());
    const w = want.toBytes();
    return b !== null && b.every((x, i) => x === w[i]);
  } catch {
    return false;
  }
};

/** The caller's program id read once, as this copy of web3.js's PublicKey (throws if it is not a 32-byte key). */
const ownKey = (k: PublicKey): PublicKey => {
  const b = key32(k.toBytes());
  if (!b) throw new Error("programId must be a 32-byte key");
  return new PublicKey(b);
};

/** The event authority, derived once per program id (a derivation costs about 0.25 ms, too much per instruction). */
let lastAuthority: { program: string; authority: PublicKey } | null = null;
const authorityOf = (programId: PublicKey): PublicKey => {
  const program = programId.toBase58();
  if (lastAuthority?.program !== program) lastAuthority = { program, authority: eventAuthorityPda(programId)[0] };
  return lastAuthority.authority;
};

/** Anchor's EVENT_IX_TAG_LE: 0x1d9acb512ea545e4 as little-endian bytes. */
export const EVENT_IX_TAG = Uint8Array.from([0xe4, 0x45, 0xa5, 0x2e, 0x51, 0xcb, 0x9a, 0x1d]);

const readers: Record<string, (r: Reader) => PocketsEvent> = {
  PaymentSplit: (r) => {
    const profile = r.pubkey();
    const invoice = r.optionTag() ? r.bytes(16) : null;
    const payer = r.pubkey();
    const [amount, bills, tax, goals, buffer, spend] = r.u64Array(6) as [bigint, bigint, bigint, bigint, bigint, bigint];
    const n = r.u32();
    if (n > MAX_GOALS) throw new Error("PaymentSplit: more goals than a profile can have");
    const goalFills = Array.from({ length: n }, () => ({ goal: r.u32(), amount: r.u64() }));
    return { name: "PaymentSplit", profile, invoice, payer, amount, bills, tax, goals, buffer, spend, goalFills };
  },
  InvoiceOpened: (r) => ({
    name: "InvoiceOpened",
    profile: r.pubkey(),
    id: r.bytes(16),
    amount: r.u64(),
    sharesBps: r.optionTag() ? r.u16Array4() : null,
  }),
  InvoiceRepriced: (r) => ({ name: "InvoiceRepriced", profile: r.pubkey(), id: r.bytes(16), amount: r.u64() }),
  InvoiceCancelled: (r) => ({ name: "InvoiceCancelled", profile: r.pubkey(), id: r.bytes(16) }),
  SplitChanged: (r) => ({ name: "SplitChanged", profile: r.pubkey(), sharesBps: r.u16Array4(), order: r.u8Array4() }),
  Withdrawn: (r) => ({ name: "Withdrawn", profile: r.pubkey(), pocket: r.u8(), to: r.pubkey(), amount: r.u64() }),
  Moved: (r) => ({ name: "Moved", profile: r.pubkey(), from: r.u8(), to: r.u8(), amount: r.u64() }),
  GoalMoved: (r) => ({ name: "GoalMoved", profile: r.pubkey(), goal: r.u32(), pocket: r.u8(), amount: r.u64(), intoGoal: r.bool() }),
  GoalClosed: (r) => ({ name: "GoalClosed", profile: r.pubkey(), goal: r.u32() }),
  Reconciled: (r) => ({ name: "Reconciled", profile: r.pubkey(), amount: r.u64() }),
  ProfileCreated: (r) => ({ name: "ProfileCreated", profile: r.pubkey(), owner: r.pubkey(), mint: r.pubkey(), sharesBps: r.u16Array4(), order: r.u8Array4() }),
  TargetsChanged: (r) => ({ name: "TargetsChanged", profile: r.pubkey(), bills: r.u64(), buffer: r.u64() }),
  GoalCreated: (r) => ({ name: "GoalCreated", profile: r.pubkey(), goal: r.u32(), target: r.u64(), unlockAt: r.i64() }),
  GoalUpdated: (r) => ({ name: "GoalUpdated", profile: r.pubkey(), goal: r.u32(), target: r.u64(), unlockAt: r.i64() }),
};

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

const byDiscriminator = new Map<string, { name: string; read: (r: Reader) => PocketsEvent }>(
  Object.entries(readers).map(([name, read]) => [hex(discriminator(`event:${name}`)), { name, read }]),
);

/** Decodes an instruction's data as an `emit_cpi!` event: tag, event discriminator, Borsh body. Throws if it is not one. */
export function decodeEventData(raw: Uint8Array | readonly number[] | string): PocketsEvent {
  // Bytes may come as a plain list of numbers (as some RPC libraries give them) or as base58 text (RPC JSON):
  // a list or text is checked against the longest event before it is copied; bytes are copied whole (linear work).
  let data: Uint8Array;
  // a plain list only: another typed array (Uint16Array) is not bytes, as the account decoders also say
  const list = !isBytes(raw) && Array.isArray(raw) ? readList(raw, MAX_EVENT_BYTES) : null;
  // a copy from the engine's own length (an own `length` property can lie)
  if (typeof raw === "string") {
    // no longer than the longest event's base58, so decoding it costs little
    if (raw.length > MAX_EVENT_BASE58) throw new Error("event data too long");
    data = bs58.decode(raw);
  } else if (isBytes(raw)) data = new Uint8Array(raw);
  else if (list && list.every((b) => Number.isInteger(b) && (b as number) >= 0 && (b as number) <= 0xff)) data = Uint8Array.from(list as number[]);
  else throw new Error("event data must be bytes");
  if (data.length < 16) throw new Error("event data too short");
  for (let i = 0; i < 8; i++) if (data[i] !== EVENT_IX_TAG[i]) throw new Error("not an event-CPI instruction");
  const entry = byDiscriminator.get(hex(data.subarray(8, 16)));
  if (!entry) throw new Error("unknown event discriminator");
  const r = new Reader(data);
  r.pos = 16;
  const ev = entry.read(r);
  r.end();
  return ev;
}

/** A list's entries for the event readers, each read once through its descriptor. An entry defined by a getter, or
 *  that cannot be read, is undefined, so only that entry is skipped and the genuine events next to it are kept. Null
 *  when `v` is not a list, cannot be read at all, or has more than `max` entries (before anything is copied). */
const entries = (v: unknown, max: number): unknown[] | null => {
  try {
    if (!isList(v)) return null;
    const n = lengthOf(v);
    if (!Number.isInteger(n) || n < 0 || n > max) return null;
    const out: unknown[] = new Array(n);
    for (let i = 0; i < n; i++) {
      try {
        const d = Object.getOwnPropertyDescriptor(v, i);
        out[i] = d && "value" in d ? d.value : undefined;
      } catch {
        out[i] = undefined;
      }
    }
    return out;
  } catch {
    return null;
  }
};

/** A self-CPI as found in a transaction's inner instructions, with account keys already resolved. */
export interface InnerIx {
  programId: PublicKey;
  accounts: PublicKey[];
  data: Uint8Array | readonly number[] | string;
}

/**
 * Returns the event if `ix` is this program's own event CPI (program id matches, the only account is
 * the event authority) and decodes; otherwise null. Throws only if the caller's own `programId` is not a key. A payer can put any bytes in logs or call this
 * program with fake data from another program, but only this program can sign with the event authority.
 * The signature itself is not visible in compiled instructions, so callers must use inner instructions
 * of successful transactions only.
 */
export function eventFromInstruction(ix: InnerIx, programId = PROGRAM_ID): PocketsEvent | null {
  programId = ownKey(programId);
  // anything in `ix` that throws when read (a key, a list entry, a getter) makes this not an event, never a throw
  try {
    // each field read once, and one that throws when read makes this not an event
    const f = fieldsOf(ix, ["programId", "accounts", "data"]);
    if (!f) return null;
    const [pid, accounts, data] = f as [unknown, unknown, InnerIx["data"]];
    if (!sameKey(pid, programId)) return null;
    // read by readList (one entry, no getter), so the account checked is the one read
    const acc = readList(accounts, 1);
    if (!acc || acc.length !== 1 || !sameKey(acc[0], authorityOf(programId))) return null;
    return decodeEventData(data);
  } catch {
    return null;
  }
}

/** The named fields of `o`, each read once, or null when `o` is not an object or reading one throws (a getter). */
const fieldsOf = (o: unknown, names: string[]): unknown[] | null => {
  if (typeof o !== "object" || o === null) return null;
  try {
    return names.map((n) => (o as Record<string, unknown>)[n]);
  } catch {
    return null;
  }
};

/** Compiled inner instructions as `getTransaction` returns them (`meta.innerInstructions`). */
export interface CompiledInner {
  index: number;
  instructions: { programIdIndex: number; accounts: number[]; data: string | Uint8Array | readonly number[] }[];
}

/** The largest event this program emits: tag, discriminator and a PaymentSplit naming MAX_GOALS goals (341 bytes).
 *  Anything longer is not one of its events, and is skipped before it costs any decoding. */
const MAX_EVENT_BYTES = 16 + 32 + 17 + 32 + 6 * 8 + 4 + MAX_GOALS * 12;
/** The longest base58 text MAX_EVENT_BYTES can be (each character carries log2(58) bits): 466 characters. */
const MAX_EVENT_BASE58 = Math.ceil((MAX_EVENT_BYTES * 8) / Math.log2(58));

/** Far more instructions than any transaction holds (the runtime allows 64 in all, inner ones included). */
const MAX_TRACE = 1024;

/** The key at index `i`, or undefined: an index from RPC JSON can be anything ("length", "__proto__", -1, 1.5). */
const keyAt = (keys: readonly PublicKey[], i: unknown): unknown =>
  isList(keys) && typeof i === "number" && Number.isInteger(i) && i >= 0 && i < lengthOf(keys) ? keys[i] : undefined;

/**
 * All of this program's events in a transaction's inner instructions, in order. `accountKeys` is the
 * full list of the transaction's accounts, loaded addresses included (`message.getAccountKeys({
 * accountKeysFromLookups: meta.loadedAddresses }).keySegments().flat()`). `data` may be base58 (RPC
 * JSON) or bytes. Call only for successful transactions.
 */
export function eventsFromInnerInstructions(inner: readonly CompiledInner[] | null | undefined, accountKeys: readonly PublicKey[], programId = PROGRAM_ID): PocketsEvent[] {
  programId = ownKey(programId);
  const out: PocketsEvent[] = [];
  const authority = authorityOf(programId);
  // RPC JSON can hold anything: a group, instruction or field of the wrong shape is skipped, never thrown on,
  // so one bad entry cannot hide a genuine event next to it. A transaction with no inner instructions may give null.
  // Both lists read by entries(), so a sparse or oversized one costs nothing and a bad entry hides only itself: a
  // transaction holds at most 64 instructions, inner ones included (the runtime's instruction trace limit), so a list
  // longer than MAX_TRACE is not a transaction's and is skipped.
  let groups: readonly unknown[];
  try {
    groups = (Array.isArray(inner) ? entries(inner, MAX_TRACE) : null) ?? [];
  } catch {
    return out;
  }
  for (const group of groups) {
    // a group whose instructions throw when read (a getter, a revoked or trapping Proxy) is skipped whole
    let list: readonly unknown[];
    try {
      const ixs = (group as { instructions?: unknown } | null)?.instructions;
      if (!Array.isArray(ixs)) continue;
      list = entries(ixs, MAX_TRACE) ?? [];
    } catch {
      continue;
    }
    for (const ix of list as CompiledInner["instructions"]) {
      // anything that throws when read (a key, an account list entry, a getter) skips this instruction only
      try {
        // each field read once; an instruction whose field throws when read is skipped, never thrown on
        const f = fieldsOf(ix, ["programIdIndex", "accounts", "data"]);
        if (!f) continue;
        const [index, accounts, raw] = f as [unknown, unknown, unknown];
        const pid = keyAt(accountKeys, index);
        // Skip everything but this program's event CPI (one account: the event authority) before decoding
        // anything: other instructions' data can be large and is not ours to read.
        // lists by readList and lengthOf: a typed array's own `length` can lie
        const acc = readList(accounts, 1);
        if (!sameKey(pid, programId) || !acc || acc.length !== 1) continue;
        const account = keyAt(accountKeys, acc[0]);
        if (!sameKey(account, authority)) continue;
        if (typeof raw !== "string" && !isList(raw)) continue;
        // Longer data is not one of this program's events, and base58 decoding costs time quadratic in its length.
        // Undecodable data is skipped too.
        if (typeof raw === "string" ? raw.length > MAX_EVENT_BASE58 : lengthOf(raw) > MAX_EVENT_BYTES) continue;
        let data: Uint8Array | readonly number[];
        try {
          data = typeof raw === "string" ? bs58.decode(raw) : (raw as readonly number[]);
        } catch {
          continue;
        }
        const ev = eventFromInstruction({ programId: pid as PublicKey, accounts: [account as PublicKey], data }, programId);
        if (ev) out.push(ev);
      } catch {
        continue;
      }
    }
  }
  return out;
}
