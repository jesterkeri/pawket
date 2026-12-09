import { typedArrayKind, typedArrayLength } from "./kind";
import { BPS, FUNDED, MAX_GOALS, U64_MAX } from "./constants";

/** The Goals pocket's place among the funded pockets (Bills, Tax, Goals, Buffer). */
const GOALS_INDEX = 2;

export interface SplitPreview {
  /** Bills, Tax, Goals, Buffer. */
  parts: [bigint, bigint, bigint, bigint];
  spend: bigint;
}

/** allocate.rs `valid_shares`: at most 100% in all. */
export function validShares(shares: readonly number[]): boolean {
  // read once (readList), by the engine's length: a typed array's own `length` can lie
  const list = readList(shares, FUNDED);
  if (!list || list.length !== FUNDED) return false;
  let sum = 0;
  // a hole in a sparse array reads as undefined, so it is refused instead of skipped
  for (let i = 0; i < FUNDED; i++) {
    const s = list[i] as number | undefined;
    if (!Number.isInteger(s) || s! < 0 || s! > 0xffff) return false;
    sum += s!;
  }
  return sum <= BPS;
}

/** allocate.rs `valid_split`: valid shares, and the order names each funded pocket once. */
export function validSplit(shares: readonly number[], order: readonly number[]): boolean {
  const list = readList(order, FUNDED);
  if (!list || list.length !== FUNDED) return false;
  const seen = new Set<number>();
  // a hole reads as undefined, so it is refused instead of skipped
  for (let i = 0; i < FUNDED; i++) {
    const p = list[i] as number;
    if (!Number.isInteger(p) || p < 0 || p >= FUNDED || seen.has(p)) return false;
    seen.add(p);
  }
  return validShares(shares);
}

/** A list's length and elements read exactly once, by index, into a plain array that every check and every use then
 *  reads: a getter or Proxy cannot answer the check one way and the use another, Array.from(v) would read an
 *  iterator that can disagree with the elements, and a hole reads as undefined (so it is refused, never skipped).
 *  Null when `v` is not a list, has more than `max` entries (before anything is copied), has an element defined
 *  by a getter, or cannot be read at all (a revoked Proxy, a trap that throws). Never throws. */
export function readList(v: unknown, max: number): unknown[] | null {
  try {
    if (!isList(v)) return null;
    const n = lengthOf(v);
    if (!Number.isInteger(n) || n < 0 || n > max) return null;
    const out: unknown[] = new Array(n);
    for (let i = 0; i < n; i++) {
      // through its descriptor: an element defined by a getter runs code on every read, so it is not data
      const d = Object.getOwnPropertyDescriptor(v, i);
      if (d && !("value" in d)) return null;
      out[i] = d?.value;
    }
    return out;
  } catch {
    return null;
  }
}

/** A list's real length: a typed array's from the engine (an own `length` property can lie), an array's own. */
export const lengthOf = (v: ArrayLike<unknown>): number =>
  typedArrayKind(v) === undefined ? v.length : typedArrayLength(v as unknown as ArrayBufferView);

/** A real list: an array or a typed array (not a DataView, a Set or a plain object, which have no usable entries). */
export const isList = (v: unknown): v is ArrayLike<unknown> => Array.isArray(v) || typedArrayKind(v) !== undefined; // any realm
const isU64 = (v: unknown): v is bigint => typeof v === "bigint" && v >= 0n && v <= U64_MAX;

/**
 * Mirrors allocate.rs `split`: each funded pocket takes floor(amount * share / 10000), at most its
 * room (U64_MAX: no limit); what is left, rounding included, is Spend's. `rooms` is what each pocket can
 * still take: Bills and Buffer from their targets minus balances (0, never negative, once over target), Tax unlimited, Goals the sum of the
 * goals' rooms (any size: above U64_MAX it is taken as U64_MAX, as the program saturates it). For display only: the program is authoritative.
 */
export function previewSplit(amount: bigint, shares: readonly number[], rooms: readonly bigint[]): SplitPreview {
  if (typeof amount !== "bigint" || amount < 0n || amount > U64_MAX) throw new Error("amount must be a u64");
  const s4 = readList(shares, FUNDED) as number[] | null;
  if (!s4 || s4.length !== FUNDED || !validShares(s4)) throw new Error("shares must be four basis-point values adding up to at most 10000");
  const r4 = readList(rooms, FUNDED);
  if (!r4 || r4.length !== FUNDED) throw new Error("rooms needs four u64 entries (a room is never negative)");
  // Goals (index 2) is a sum of goal rooms, which the program saturates at U64_MAX; the others are single u64 values.
  const capped = r4.map((r, i) => (i === GOALS_INDEX && typeof r === "bigint" && r > U64_MAX ? U64_MAX : r));
  if (!capped.every(isU64)) throw new Error("rooms needs four u64 entries (a room is never negative)");
  // a plain array (readList), so map gives bigints even when a typed array came in
  const parts = s4.map((s, i) => {
    const share = (amount * BigInt(s)) / BigInt(BPS);
    const room = capped[i]!;
    return share < room ? share : room;
  }) as SplitPreview["parts"];
  const given = parts.reduce((a, b) => a + b, 0n);
  return { parts, spend: amount - given };
}

/** Mirrors allocate.rs `fill_goals`: goals fill in the order given, each up to its room. At most MAX_GOALS rooms. */
export function fillGoals(amount: bigint, rooms: readonly bigint[]): bigint[] {
  const rs = readList(rooms, MAX_GOALS);
  if (!isU64(amount) || !rs || !rs.every(isU64)) throw new Error("amount and rooms must be u64 values (a room is never negative)");
  let left = amount;
  return (rs as bigint[]).map((r) => {
    const take = left < r ? left : r;
    left -= take;
    return take;
  });
}
