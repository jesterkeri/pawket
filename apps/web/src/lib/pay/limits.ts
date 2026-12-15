// The pay routes' limits, counted in the database by the functions in
// supabase/migrations/20261208090000_pay_limits.sql (pay_take_attempt and pay_take_sponsor replaced in
// 20261209110000_pay_limits_r2.sql). Server only: the functions are
// granted to the service role, which is the only caller.
import { createClient } from "@supabase/supabase-js";
import { fetchWithDeadline } from "@/lib/supabase/deadline";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import { LIMIT_CALL_MS } from "./config";

export type Take = { ok: true } | { ok: false; retryAfterSec: number };

export type LimitStore = {
  /**
   * The start of every request: refused at once, counting nothing (it only clears ended windows), while the global attempt limit is full; otherwise
   * counts the attempt against `client`'s own limit, and only if that fits, against the global attempt limit. Never given back. Throws if the database cannot answer.
   */
  attempt(client: string, clientMax: number, globalMax: number, windowSec: number): Promise<Take>;
  /**
   * Before a sponsor-signed transaction is handed out: counts it against the shared sponsor budget and
   * each extra key, all or nothing. Throws if the database cannot answer.
   */
  sponsor(budgetMax: number, windowSec: number, keys: [string, number][]): Promise<Take>;
};

/** A plain counter (the relay's, on keys of its own): one more hit on `key` in the current window if it is under `max`. Throws if the database cannot answer. */
export type Counter = { hit(key: string, max: number, windowSec: number): Promise<Take> };

/** One database function call. Throws on any database error. */
export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

const firstRow = (v: unknown): Record<string, unknown> => {
  const r = (Array.isArray(v) ? v[0] : v) as Record<string, unknown> | null | undefined;
  if (!r || typeof r.outcome !== "string") throw new Error("unexpected answer from the limits table");
  return r;
};
const take = (r: Record<string, unknown>): Take => (r.outcome === "ok" ? { ok: true } : { ok: false, retryAfterSec: Math.max(1, Number(r.retry_after) || 1) });

export function limitsOver(rpc: Rpc): LimitStore & Counter {
  return {
    async attempt(client, clientMax, globalMax, windowSec) {
      return take(firstRow(await rpc("pay_take_attempt", { p_client_key: client, p_client_max: clientMax, p_global_max: globalMax, p_window_s: windowSec })));
    },
    async sponsor(budgetMax, windowSec, keys) {
      return take(firstRow(await rpc("pay_take_sponsor", { p_budget_max: budgetMax, p_window_s: windowSec, p_keys: keys.map(([k]) => k), p_maxes: keys.map(([, m]) => m) })));
    },
    async hit(key, max, windowSec) {
      const wait = await rpc("pay_hit", { p_key: key, p_max: max, p_window_s: windowSec });
      if (wait === null || wait === undefined) return { ok: true };
      if (typeof wait !== "number") throw new Error("unexpected answer from the limits table");
      return { ok: false, retryAfterSec: Math.max(1, wait) };
    },
  };
}

let service: (LimitStore & Counter) | undefined;

/** The server's own database client. Needs SUPABASE_SERVICE_ROLE_KEY (server only, never NEXT_PUBLIC_). Null when not set. */
function serviceLimits(): (LimitStore & Counter) | null {
  if (service) return service;
  const env = supabaseEnvOrNull();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!env || !key) return null;
  const db = createClient(env.url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: fetchWithDeadline(LIMIT_CALL_MS) } });
  return (service = limitsOver(async (fn, args) => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(`database call ${fn} failed: ${error.code ?? "error"}`);
    return data;
  }));
}

const notConfigured = async (): Promise<never> => {
  throw new Error("the limits database is not configured");
};

/** The default store. Without the service key every call throws, so no transaction is ever handed out without limits. */
export const defaultLimits: LimitStore & Counter = {
  attempt: (...a) => (serviceLimits() ?? { attempt: notConfigured }).attempt(...a),
  sponsor: (...a) => (serviceLimits() ?? { sponsor: notConfigured }).sponsor(...a),
  hit: (...a) => (serviceLimits() ?? { hit: notConfigured }).hit(...a),
};
