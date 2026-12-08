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
  if (!isList(shares) || shares.length !== FUNDED) return false;
  let sum = 0;
  // an index loop, so a hole in a sparse array is refused instead of skipped
  for (let i = 0; i < FUNDED; i++) {
    const s = shares[i];
    if (!Number.isInteger(s) || s! < 0 || s! > 0xffff) return false;
    sum += s!;
  }
  return sum <= BPS;
}

/** allocate.rs `valid_split`: valid shares, and the order names each funded pocket once. */
export function validSplit(shares: readonly number[], order: readonly number[]): boolean {
  if (!isList(order) || order.length !== FUNDED) return false;
  const seen = new Set<number>();
  // an index loop, so a hole is refused instead of skipped
  for (let i = 0; i < FUNDED; i++) {
    const p = order[i]!;
    if (!Number.isInteger(p) || p < 0 || p >= FUNDED || seen.has(p)) return false;
    seen.add(p);
  }
  return validShares(shares);
}

/** A list's elements read by index, as every check reads them: Array.from(v) would read its iterator, which
 *  can be made to disagree with the elements. Call only on an isList value, whose length is checked. */
export const byIndex = <T>(v: ArrayLike<T>): T[] => Array.from({ length: v.length }, (_, i) => v[i]!);

/** A real list: an array or a typed array (not a DataView, a Set or a plain object, which have no usable entries). */
export const isList = (v: unknown): v is ArrayLike<unknown> =>
  Array.isArray(v) || (ArrayBuffer.isView(v) && Object.prototype.toString.call(v) !== "[object DataView]"); // any realm's DataView
const isU64 = (v: unknown): v is bigint => typeof v === "bigint" && v >= 0n && v <= U64_MAX;

/**
 * Mirrors allocate.rs `split`: each funded pocket takes floor(amount * share / 10000), at most its
 * room (U64_MAX: no limit); what is left, rounding included, is Spend's. `rooms` is what each pocket can
 * still take: Bills and Buffer from their targets minus balances (0, never negative, once over target), Tax unlimited, Goals the sum of the
 * goals' rooms (any size: above U64_MAX it is taken as U64_MAX, as the program saturates it). For display only: the program is authoritative.
 */
export function previewSplit(amount: bigint, shares: readonly number[], rooms: readonly bigint[]): SplitPreview {
  if (typeof amount !== "bigint" || amount < 0n || amount > U64_MAX) throw new Error("amount must be a u64");
  // the length first, so a huge list is refused before it is copied
  if (!isList(shares) || shares.length !== FUNDED) throw new Error("shares must be four basis-point values adding up to at most 10000");
  shares = byIndex(shares);
  if (!validShares(shares)) throw new Error("shares must be four basis-point values adding up to at most 10000");
  if (!isList(rooms) || rooms.length !== FUNDED) throw new Error("rooms needs four u64 entries (a room is never negative)");
  // Goals (index 2) is a sum of goal rooms, which the program saturates at U64_MAX; the others are single u64 values.
  const capped = byIndex(rooms).map((r, i) => (i === GOALS_INDEX && typeof r === "bigint" && r > U64_MAX ? U64_MAX : r));
  if (!capped.every(isU64)) throw new Error("rooms needs four u64 entries (a room is never negative)");
  // shares is a plain array here (byIndex), so map gives bigints even when a typed array came in
  const parts = shares.map((s, i) => {
    const share = (amount * BigInt(s)) / BigInt(BPS);
    const room = capped[i]!;
    return share < room ? share : room;
  }) as SplitPreview["parts"];
  const given = parts.reduce((a, b) => a + b, 0n);
  return { parts, spend: amount - given };
}

/** Mirrors allocate.rs `fill_goals`: goals fill in the order given, each up to its room. At most MAX_GOALS rooms. */
export function fillGoals(amount: bigint, rooms: readonly bigint[]): bigint[] {
  if (!isU64(amount) || !isList(rooms) || rooms.length > MAX_GOALS || !byIndex(rooms).every(isU64)) throw new Error("amount and rooms must be u64 values (a room is never negative)");
  let left = amount;
  return byIndex(rooms).map((r) => {
    const take = left < r ? left : r;
    left -= take;
    return take;
  });
}
