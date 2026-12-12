// Pure helpers shared by the account service's browser and server parts. No "use server" here: a server action
// file may only export async functions.
import { validSplit } from "@pawket/pockets-client";
import type { FundedPocket, PocketKind } from "@/lib/mock";

export const FUNDED_ORDER: FundedPocket[] = ["bills", "tax", "goals", "buffer"];
export type Shares = Record<PocketKind, number>;

/**
 * The split a new account starts with: the one the product shows by default. Setup does not ask for shares,
 * only the order; the person changes the split later on the Split page.
 */
export const DEFAULT_SHARES: Shares = { bills: 40, tax: 15, goals: 10, buffer: 5, spend: 30 };

/** The program's pocket index for each funded pocket. */
export const pocketIndex = (k: FundedPocket): number => FUNDED_ORDER.indexOf(k);

export type Bps4 = readonly [number, number, number, number];
export type Order4 = readonly [number, number, number, number];

/** Whole percents (Spend is whatever is left, so it is ignored) to the program's basis points. Null if not whole percents adding to at most 100. */
export function sharesToBps(s: Shares): Bps4 | null {
  if (!s || typeof s !== "object") return null;
  const v = FUNDED_ORDER.map((k) => s[k]);
  if (!v.every((n) => Number.isInteger(n) && n >= 0 && n <= 100)) return null;
  if (v.reduce((a, b) => a + b, 0) > 100) return null;
  return v.map((n) => n * 100) as unknown as Bps4;
}

/** The funding order as the program's four pocket indexes. Null unless it names each funded pocket exactly once. */
export function orderToIndexes(order: readonly FundedPocket[]): Order4 | null {
  if (!Array.isArray(order) || order.length !== 4) return null;
  const idx = order.map((k) => pocketIndex(k));
  if (idx.some((i) => i < 0) || new Set(idx).size !== 4) return null;
  return idx as unknown as Order4;
}

export const indexesToOrder = (idx: readonly number[]): FundedPocket[] => idx.map((i) => FUNDED_ORDER[i]!);

/** Basis points back to whole percents, Spend being the rest. Null if any share is not a whole percent. */
export function bpsToShares(b: readonly number[]): Shares | null {
  if (b.length !== 4 || b.some((n) => n % 100 !== 0)) return null;
  const [bills, tax, goals, buffer] = b.map((n) => n / 100) as [number, number, number, number];
  return { bills, tax, goals, buffer, spend: 100 - bills - tax - goals - buffer };
}

/** True when the program would accept this split. */
export const splitIsValid = (bps: Bps4, order: Order4): boolean => validSplit(bps, order);
