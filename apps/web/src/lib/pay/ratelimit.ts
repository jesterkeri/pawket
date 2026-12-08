/**
 * Limits on building pay transactions, so repeated requests cannot drain the sponsor (every
 * transaction the payer signs and sends costs the sponsor a network fee, even if it then fails).
 *
 * Only a transaction actually built and signed counts against the payer, invoice and global limits:
 * a request that is refused (no such invoice, no dollars, a made-up wallet) costs the sponsor nothing,
 * so it can never use up a limit a real payer needs. To be built, a request must come from a wallet that
 * holds at least the invoice's amount, so the invoice limit bounds the cost per invoice and the global
 * limit is the ceiling on everything. One invoice owner's invoices together get at most OWNER_LIMIT of it,
 * so an owner paying their own cheap invoices cannot use up the ceiling alone; someone who sets up several
 * profiles and funds wallets for each still can, until it is shared storage with a per-sponsor budget
 * (shortcut: in memory for the beta, revisit before mainnet).
 * Reads (database and RPC) are limited per client address (CLIENT_LIMIT, INFO_LIMIT) where the host names the
 * client, in a separate limiter that forgets its oldest client when full, so made-up addresses can never fill
 * the memory the fee limits use.
 *
 * In memory, so each server instance counts separately. On a host that runs many instances, the
 * real ceiling is these numbers times the instance count; move the store to shared storage
 * before mainnet.
 */
export type Limit = { max: number; windowMs: number };

const TEN_MINUTES = 10 * 60 * 1000;
/** Per payer wallet address, from one client (an address is public: keyed by it alone, anyone could use it up). */
export const PAYER_LIMIT: Limit = { max: 5, windowMs: TEN_MINUTES };
/** Per invoice, across all payers. */
export const INVOICE_LIMIT: Limit = { max: 20, windowMs: TEN_MINUTES };
/** Per invoice owner (their profile), across all their invoices. */
export const OWNER_LIMIT: Limit = { max: 60, windowMs: TEN_MINUTES };
/** Across everything this instance builds. */
export const GLOBAL_LIMIT: Limit = { max: 300, windowMs: TEN_MINUTES };
/** Page views (GET) per client address: each one reads the database and the chain. */
export const INFO_LIMIT: Limit = { max: 120, windowMs: TEN_MINUTES };
/** Payment requests (POST) per client address, whatever their outcome: each one reads the database and the chain. */
export const CLIENT_LIMIT: Limit = { max: 60, windowMs: TEN_MINUTES };
/** Most distinct keys remembered. Past this, new keys are refused rather than the memory growing. */
export const MAX_KEYS = 10_000;
const LONGEST_WINDOW = Math.max(PAYER_LIMIT.windowMs, INVOICE_LIMIT.windowMs, OWNER_LIMIT.windowMs, GLOBAL_LIMIT.windowMs, INFO_LIMIT.windowMs, CLIENT_LIMIT.windowMs);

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
