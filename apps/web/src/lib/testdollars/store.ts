// The grants table, reached through the database functions in
// supabase/migrations/20261207110000_test_dollar_grants.sql. Server only: the
// functions are granted to the service role, which is the only caller.
import { createClient } from "@supabase/supabase-js";
import { fetchWithTimeout } from "@/lib/supabase/deadline";
import { supabaseEnvOrNull } from "@/lib/supabase/env";

export type Claim = { outcome: string; grantId: string | null };

export type Store = {
  walletOf(userId: string): Promise<string | null>;
  claimSignup(userId: string, wallet: string, amount: bigint, signature: string): Promise<Claim>;
  payAmount(invoiceId: string, cap: bigint): Promise<{ outcome: string; amount: bigint | null }>;
  claimPay(invoiceId: string, wallet: string, amount: bigint, signature: string, cap: bigint, globalCap: bigint): Promise<Claim>;
  confirm(grantId: string): Promise<void>;
  /** Gives back this request's own reservation (its signature, kind and account or invoice), if still unconfirmed. */
  release(signature: string, kind: "signup" | "pay", key: string): Promise<void>;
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
    return { outcome: r.outcome as string, grantId: (r.grant_id as string | null) ?? null };
  };
  return {
    async walletOf(userId) {
      const v = await rpc("test_dollar_wallet", { p_user_id: userId });
      return typeof v === "string" ? v : null;
    },
    claimSignup: (userId, wallet, amount, signature) =>
      claim("claim_signup_grant", { p_user_id: userId, p_wallet: wallet, p_amount: amount.toString(), p_signature: signature }),
    async payAmount(invoiceId, cap) {
      const r = await first("pay_grant_amount", { p_invoice_id: invoiceId, p_cap: cap.toString() });
      // An exact integer, at most the cap (1000 dollars), so it fits a JSON number or string.
      return { outcome: r.outcome as string, amount: r.amount == null ? null : BigInt(r.amount as string | number) };
    },
    claimPay: (invoiceId, wallet, amount, signature, cap, globalCap) =>
      claim("claim_pay_grant", {
        p_invoice_id: invoiceId, p_wallet: wallet, p_amount: amount.toString(), p_signature: signature,
        p_cap: cap.toString(), p_global_cap: globalCap.toString(),
      }),
    async confirm(grantId) { await rpc("confirm_grant", { p_id: grantId }); },
    async release(signature, kind, key) { await rpc("release_grant", { p_signature: signature, p_kind: kind, p_key: key }); },
  };
}

/** The server's own database client. Needs SUPABASE_SERVICE_ROLE_KEY (server only, never NEXT_PUBLIC_). Null when not set. */
export function serviceStore(): Store | null {
  const env = supabaseEnvOrNull();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!env || !key) return null;
  // The same deadline as every other Supabase call, so a database that never answers cannot hang a route.
  const db = createClient(env.url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: fetchWithTimeout } });
  return storeOver(async (fn, args) => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new Error(`database call ${fn} failed: ${error.code ?? "error"}`);
    return data;
  });
}
