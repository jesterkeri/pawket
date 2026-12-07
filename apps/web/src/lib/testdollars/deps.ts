// Builds the real dependencies from server environment variables. Server only.
import { rpcChain } from "./chain";
import { readSettings } from "./config";
import { parseAuthority, type Deps } from "./grant";
import { serviceStore } from "./store";

/** Null unless the cluster is devnet and the authority key, RPC and database settings are all usable. */
export function defaultDeps(): Deps | null {
  const settings = readSettings();
  if (!settings) return null;
  const authority = parseAuthority(settings.authoritySecret);
  const store = serviceStore();
  if (!authority || !store) {
    console.error("test dollars: not configured (authority key or database key missing or unusable)");
    return null;
  }
  try {
    return { chain: rpcChain(settings.rpcUrl), store, authority };
  } catch (e) {
    // a mistyped RPC address: the route answers in words instead of throwing
    console.error("test dollars: not configured (RPC address unusable)", e instanceof Error ? e.name : "");
    return null;
  }
}
