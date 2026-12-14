// Builds the real dependencies from server environment variables. Server only.
import { CHAIN_BUDGET_MS, rpcChain } from "./chain";
import { DEFAULT_RPC_URL, readSettings } from "./config";
import { parseAuthority, type Deps, type SettleDeps } from "./grant";
import { STORE_BUDGET_MS, serviceStore } from "./store";

/**
 * Null unless the cluster is devnet and the authority key, RPC and database settings are all usable. Made per
 * request: RPC calls together end within CHAIN_BUDGET_MS and database calls within STORE_BUDGET_MS of `start`
 * (when the request began, a performance.now() time, so the route's own earlier work counts too),
 * so a grant answers inside a serverless limit (60 s) however slow the node or database. Cutting a request short
 * is safe: a reservation is only given back on proof (see grant.ts), and the sweep settles the rest.
 */
export function defaultDeps(start = performance.now()): Deps | null {
  const settings = readSettings();
  if (!settings) return null;
  const authority = parseAuthority(settings.authoritySecret);
  const store = serviceStore(start + STORE_BUDGET_MS);
  if (!authority || !store) {
    console.error("test dollars: not configured (authority key or database key missing or unusable)");
    return null;
  }
  try {
    return { chain: rpcChain(settings.rpcUrl, start + CHAIN_BUDGET_MS), store, authority };
  } catch (e) {
    // a mistyped RPC address: the route answers in words instead of throwing
    console.error("test dollars: not configured (RPC address unusable)", e instanceof Error ? e.name : "");
    return null;
  }
}

/** What settling old reservations needs (the database and the RPC), with the same time limits as defaultDeps, but
 *  without the mint key or the devnet switch: reservations made earlier still settle while new grants are off. The
 *  sweep itself acts only on devnet (settleStale checks the genesis hash). Null when the database or RPC is unusable. */
export function settleDeps(start = performance.now()): SettleDeps | null {
  const store = serviceStore(start + STORE_BUDGET_MS);
  if (!store) return null;
  try {
    return { chain: rpcChain(process.env.SOLANA_RPC_URL?.trim() || DEFAULT_RPC_URL, start + CHAIN_BUDGET_MS), store };
  } catch {
    return null;
  }
}
