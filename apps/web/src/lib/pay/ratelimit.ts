/**
 * Limits on building pay transactions, so repeated requests cannot drain the sponsor (every
 * transaction the payer signs and sends costs the sponsor a network fee, even if it then fails).
 *
 * Only a transaction actually built and signed counts against the payer, invoice and global limits:
 * a request that is refused (no such invoice, no dollars, a made-up wallet) costs the sponsor nothing,
 * so it can never use up a limit a real payer needs. To be built, a request must come from a wallet that
 * holds at least the invoice's amount, so the invoice limit bounds the cost per invoice and the global
 * limit is the ceiling on everything. Reads (database and RPC) are limited per client address
 * (CLIENT_LIMIT, INFO_LIMIT) where the host names the client.
 *
 * In memory, so each server instance counts separately. On a host that runs many instances, the
 * real ceiling is these numbers times the instance count; move the store to shared storage
 * before mainnet.
 */
export type Limit = { max: number; windowMs: number };

const TEN_MINUTES = 10 * 60 * 1000;
/** Per payer wallet address. */
export const PAYER_LIMIT: Limit = { max: 5, windowMs: TEN_MINUTES };
/** Per invoice, across all payers. */
export const INVOICE_LIMIT: Limit = { max: 20, windowMs: TEN_MINUTES };
/** Across everything this instance builds. */
export const GLOBAL_LIMIT: Limit = { max: 300, windowMs: TEN_MINUTES };
/** Page views (GET) per client address: each one reads the database and the chain. */
export const INFO_LIMIT: Limit = { max: 120, windowMs: TEN_MINUTES };
/** Payment requests (POST) per client address, whatever their outcome: each one reads the database and the chain. */
export const CLIENT_LIMIT: Limit = { max: 60, windowMs: TEN_MINUTES };
/** Most distinct keys remembered. Past this, new keys are refused rather than the memory growing. */
export const MAX_KEYS = 10_000;
const LONGEST_WINDOW = Math.max(PAYER_LIMIT.windowMs, INVOICE_LIMIT.windowMs, GLOBAL_LIMIT.windowMs, INFO_LIMIT.windowMs, CLIENT_LIMIT.windowMs);

export type Take = { ok: true } | { ok: false; retryAfterSec: number };

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private now: () => number = Date.now) {}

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
    const fresh = new Set(pairs.map(([key]) => key).filter((key) => !this.hits.has(key))).size;
    if (fresh > 0 && this.hits.size + fresh > MAX_KEYS) wait = Math.max(wait, ...pairs.map(([, l]) => l.windowMs));
    if (wait > 0) return { ok: false, retryAfterSec: Math.max(1, Math.ceil(wait / 1000)) };
    if (record) for (const [key] of pairs) this.hits.set(key, [...(this.hits.get(key) ?? []), t]);
    return { ok: true };
  }
}
