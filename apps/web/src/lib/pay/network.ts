// Facts about the node the routes read from: is it on the configured network, and did it answer in full.
// Kept apart from chain.ts (the node connection itself) so the rules stay the same whatever reader is in use.
import type { Cluster } from "@pawket/pockets-client";
import type { ChainReader } from "./chain";
import { genesisHashFor } from "./config";

/** The most token accounts of one mint a payer is read for. More than this, or a list that cannot be read in full, is "cannot check". */
export const MAX_TOKEN_ACCOUNTS = 100;

/** The node's list of the payer's token accounts is too long or cannot be read completely, so no balance can be claimed from it. */
export class TokenListIncomplete extends Error {
  override name = "TokenListIncomplete";
}

/** The RPC reports a different network than the one configured. Its text never carries the RPC URL. */
export class NetworkMismatch extends Error {
  override name = "NetworkMismatch";
}

/** Genesis hashes already confirmed for an RPC url and cluster, so a node is asked once per server process, not once per request. */
const confirmed = new Map<string, string>();

/**
 * `reader`, but nothing it says is used until its node reports the genesis hash of `cluster`. A node on another
 * network answers every read with data that is real but not ours. The check runs once per reader (per request),
 * before the first read; a mismatch throws NetworkMismatch, which never mentions the node's address.
 */
export function onCluster(reader: ChainReader & { genesisHash(): Promise<string> }, cluster: Cluster, rpcUrl: string): ChainReader {
  let verified: Promise<void> | null = null;
  const verify = () =>
    (verified ??= (async () => {
      const want = genesisHashFor(cluster);
      const key = `${cluster}\n${rpcUrl}`;
      if (confirmed.get(key) === want) return;
      if ((await reader.genesisHash()) !== want) throw new NetworkMismatch("the RPC is on a different network than the configured cluster");
      confirmed.set(key, want);
    })());
  const guard = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    await verify();
    return f(...a);
  };
  const tokenAccountsOf = reader.tokenAccountsOf?.bind(reader);
  return {
    getAccounts: guard(reader.getAccounts.bind(reader)),
    latestBlockhash: guard(reader.latestBlockhash.bind(reader)),
    ...(tokenAccountsOf ? { tokenAccountsOf: guard(tokenAccountsOf) } : {}),
  };
}
