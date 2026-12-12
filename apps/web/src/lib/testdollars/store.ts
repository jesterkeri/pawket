// The grants table, reached through the database functions in
// supabase/migrations/20261207110000_test_dollar_grants.sql, 20261208120000_test_dollars_r2.sql and
// 20261209100000_test_dollars_r3.sql (and the wallet link in 20261212130000_wallet_links.sql). Server only: the
// functions are granted to the service role, which is the only caller.
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_REQUEST_TIMEOUT_MS, fetchWithin } from "@/lib/supabase/deadline";
import { supabaseEnvOrNull } from "@/lib/supabase/env";

/** `retrySeconds`: only for a refused sign-up (signup_cap): when it can next succeed, null when that is uncertain. */
export type Claim = { outcome: string; grantId: string | null; retrySeconds: number | null };

export type Store = {
  /** The account's linked wallet: its vault (`address`) and LazorKit wallet account, linked only on proof (walletlink). */
  linkOf(userId: string): Promise<{ address: string; account: string } | null>;
  /** `request` is this request's own random id; only it can release the reservation later. `lastValid` is the last block
   *  height the signed blockhash is valid at; left out, the sweep never gives it back. */
  claimSignup(userId: string, wallet: string, amount: bigint, signature: string, marker: string, request?: string, lastValid?: number): Promise<Claim>;
  payAmount(invoiceId: string, cap: bigint): Promise<{ outcome: string; amount: bigint | null }>;
  claimPay(invoiceId: string, wallet: string, amount: bigint, signature: string, marker: string, cap: bigint, globalCap: bigint, request?: string, lastValid?: number): Promise<Claim>;
  confirm(grantId: string): Promise<void>;
  /** Gives back the reservation made by this request (its random id), if still unconfirmed. */
  release(request: string): Promise<void>;
  /** Up to 5 reservations still unconfirmed 5 minutes after they were made, the ones looked at longest ago first; each is marked
   *  as looked at, so the next call returns others. */
  staleGrants(): Promise<{ grantId: string; requestId: string; signature: string; marker: string; lastValid: number }[]>;
};

/** One database function call. Throws on any database error. */
export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : v ? [v as Record<string, unknown>] : []);

export function storeOver(rpc: Rpc): Store {
  const first = async (fn: string, args: Record<string, unknown>) => {
    const r = rows(await rpc(fn, args))[0];
    if (!r || typeof r.outcome !== "string") throw new Error("unexpected answer from the grants table");
    return r;
  };
  const claim = async (fn: string, args: Record<string, unknown>): Promise<Claim> => {
    const r = await first(fn, args);
    return { outcome: r.outcome as string, grantId: (r.grant_id as string | null) ?? null, retrySeconds: r.retry_seconds == null ? null : Number(r.retry_seconds) };
  };
  return {
    async linkOf(userId) {
      const r = rows(await rpc("test_dollar_link", { p_user_id: userId }))[0];
      return r && typeof r.address === "string" && typeof r.account === "string" ? { address: r.address, account: r.account } : null;
    },
    claimSignup: (userId, wallet, amount, signature, marker, request = crypto.randomUUID(), lastValid = Number.MAX_SAFE_INTEGER) =>
      claim("claim_signup_grant", {
        p_user_id: userId, p_wallet: wallet, p_amount: amount.toString(), p_signature: signature, p_marker: marker, p_request: request, p_last_valid: lastValid,
      }),
    async payAmount(invoiceId, cap) {
      const r = await first("pay_grant_amount", { p_invoice_id: invoiceId, p_cap: cap.toString() });
      // An exact integer, at most the cap (1000 dollars), so it fits a JSON number or string.
      return { outcome: r.outcome as string, amount: r.amount == null ? null : BigInt(r.amount as string | number) };
    },
    claimPay: (invoiceId, wallet, amount, signature, marker, cap, globalCap, request = crypto.randomUUID(), lastValid = Number.MAX_SAFE_INTEGER) =>
      claim("claim_pay_grant", {
        p_invoice_id: invoiceId, p_wallet: wallet, p_amount: amount.toString(), p_signature: signature, p_marker: marker,
        p_cap: cap.toString(), p_global_cap: globalCap.toString(), p_request: request, p_last_valid: lastValid,
      }),
    async confirm(grantId) { await rpc("confirm_grant", { p_id: grantId }); },
    async release(request) { await rpc("release_grant", { p_request: request }); },
    async staleGrants() {
      return rows(await rpc("stale_grants", {})).map((r) => ({
        grantId: String(r.grant_id), requestId: String(r.request_id), signature: String(r.signature), marker: String(r.marker), lastValid: storedHeight(r.last_valid_height),
      }));
    },
  };
}

/** A bigint column as PostgREST gives it (a JSON number, or a decimal string for a large one): a positive safe integer,
 *  or NaN for anything else, which proves nothing (proveMarker keeps that grant reserved). */
export const storedHeight = (v: unknown): number => {
  if (typeof v === "number") return Number.isSafeInteger(v) && v > 0 ? v : NaN;
  if (typeof v === "string" && /^[1-9][0-9]{0,15}$/.test(v)) {
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : NaN;
  }
  return NaN;
};

/** All of one request's database calls end within this of the store being made (see deps.ts). */
export const STORE_BUDGET_MS = 50_000;

/** The server's own database client. Needs SUPABASE_SERVICE_ROLE_KEY (server only, never NEXT_PUBLIC_). Null when not set.
 *  `end` (a performance.now() time) bounds all of one request's database calls together. */
export function serviceStore(end = performance.now() + STORE_BUDGET_MS): Store | null {
  const rpc = serviceRpc(end);
  return rpc && storeOver(rpc);
}

/** Database function calls as the service role, all ending by `end`. Null when the settings are missing. */
export function serviceRpc(end = performance.now() + STORE_BUDGET_MS): Rpc | null {
  const env = supabaseEnvOrNull();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!env || !key) return null;
  // The same deadline as every other Supabase call, so a database that never answers cannot hang a route.
  const db = createClient(env.url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: fetchWithin(end, SUPABASE_REQUEST_TIMEOUT_MS) } });
  return async (fn, args) => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(`database call ${fn} failed: ${error.code ?? "error"}`);
    return data;
  };
}
