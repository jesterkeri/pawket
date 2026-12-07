import { BPS, FUNDED, U64_MAX } from "./constants";

export interface SplitPreview {
  /** Bills, Tax, Goals, Buffer. */
  parts: [bigint, bigint, bigint, bigint];
  spend: bigint;
}

/** allocate.rs `valid_shares`: at most 100% in all. */
export function validShares(shares: readonly number[]): boolean {
  if (shares.length !== FUNDED) return false;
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
  if (order.length !== FUNDED) return false;
  const seen = new Set<number>();
  for (const p of order) {
    if (!Number.isInteger(p) || p < 0 || p >= FUNDED || seen.has(p)) return false;
    seen.add(p);
  }
  return validShares(shares);
}

/**
 * Mirrors allocate.rs `split`: each funded pocket takes floor(amount * share / 10000), at most its
 * room (U64_MAX: no limit); what is left, rounding included, is Spend's. `rooms` is what each pocket can
 * still take: Bills and Buffer from their targets minus balances, Tax unlimited, Goals the sum of the
 * goals' rooms. For display only: the program is authoritative.
 */
export function previewSplit(amount: bigint, shares: readonly number[], rooms: readonly bigint[]): SplitPreview {
  if (typeof amount !== "bigint" || amount < 0n || amount > U64_MAX) throw new Error("amount must be a u64");
  if (!validShares(shares)) throw new Error("shares must be four basis-point values adding up to at most 10000");
  if (rooms.length !== FUNDED) throw new Error("rooms needs four entries");
  // Array.from, not shares.map: a typed array's map would keep its own element type
  const parts = Array.from(shares, (s, i) => {
    const share = (amount * BigInt(s)) / BigInt(BPS);
    const room = rooms[i]!;
    return share < room ? share : room;
  }) as SplitPreview["parts"];
  const given = parts.reduce((a, b) => a + b, 0n);
  return { parts, spend: amount - given };
}

/** Mirrors allocate.rs `fill_goals`: goals fill in the order given, each up to its room. */
export function fillGoals(amount: bigint, rooms: readonly bigint[]): bigint[] {
  let left = amount;
  return rooms.map((r) => {
    const take = left < r ? left : r;
    left -= take;
    return take;
  });
}
