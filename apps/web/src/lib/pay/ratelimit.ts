/**
 * The limits themselves are in config.ts and are counted in the database (limits.ts), so every server
 * instance shares them. They are re-exported here under their old names.
 *
 * RateLimiter below is the old in-memory counter. The routes no longer use it; it stays only because
 * the tests written against it still run. Delete it, with those tests, when they are retired.
 */
import type { Limit } from "./config";
export { CLIENT_LIMIT, INFO_LIMIT, INVOICE_LIMIT, OWNER_LIMIT, PAYER_LIMIT, SPONSOR_BUDGET as GLOBAL_LIMIT, type Limit } from "./config";
import { CLIENT_LIMIT, INFO_LIMIT, INVOICE_LIMIT, OWNER_LIMIT, PAYER_LIMIT, SPONSOR_BUDGET } from "./config";

/** Most distinct keys remembered. Past this, new keys are refused rather than the memory growing. */
export const MAX_KEYS = 10_000;
const LONGEST_WINDOW = Math.max(PAYER_LIMIT.windowMs, INVOICE_LIMIT.windowMs, OWNER_LIMIT.windowMs, SPONSOR_BUDGET.windowMs, INFO_LIMIT.windowMs, CLIENT_LIMIT.windowMs);

export type Take = { ok: true } | { ok: false; retryAfterSec: number };

export class RateLimiter {
  private hits = new Map<string, number[]>();
  /** `whenFull`: "refuse" new keys (fee limits), or "evict" the least recently used key (per-client read limits). */
  constructor(
    private now: () => number = Date.now,
    private whenFull: "refuse" | "evict" = "refuse",
  ) {}

  reset() {
    this.hits.clear();
  }

  private live(key: string, limit: Limit, t: number): number[] {
    const kept = (this.hits.get(key) ?? []).filter((h) => h > t - limit.windowMs);
    if (kept.length) this.hits.set(key, kept);
    else this.hits.delete(key);
    return kept;
  }

  private sweep(t: number) {
    for (const [key, list] of this.hits) if (list[list.length - 1]! <= t - LONGEST_WINDOW) this.hits.delete(key);
  }

  /** Whether one more request would fit every (key, limit) pair; counts nothing. */
  check(pairs: [string, Limit][]): Take {
    return this.take(pairs, false);
  }

  /** Counts one request against every (key, limit) pair, or counts none and says when to retry. */
  take(pairs: [string, Limit][], record = true): Take {
    const t = this.now();
    if (this.hits.size >= MAX_KEYS) this.sweep(t);
    let wait = 0;
    for (const [key, limit] of pairs) {
      const kept = this.live(key, limit, t);
      if (kept.length >= limit.max) wait = Math.max(wait, kept[0]! + limit.windowMs - t);
    }
    // Every key this request would add must fit, not just the first.
    const fresh = [...new Set(pairs.map(([key]) => key).filter((key) => !this.hits.has(key)))];
    if (fresh.length > 0 && this.hits.size + fresh.length > MAX_KEYS) {
      if (this.whenFull === "refuse") wait = Math.max(wait, ...pairs.map(([, l]) => l.windowMs));
      else if (record) {
        // Map order is insertion order, and a key is re-inserted on each hit, so the first keys are the least recently used.
        for (const key of this.hits.keys()) {
          if (this.hits.size + fresh.length <= MAX_KEYS) break;
          this.hits.delete(key);
        }
      }
    }
    if (wait > 0) return { ok: false, retryAfterSec: Math.max(1, Math.ceil(wait / 1000)) };
    if (record)
      for (const [key] of pairs) {
        const list = [...(this.hits.get(key) ?? []), t];
        this.hits.delete(key);
        this.hits.set(key, list);
      }
    return { ok: true };
  }
}
