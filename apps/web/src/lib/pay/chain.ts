import { Connection, PublicKey } from "@solana/web3.js";
import { fetchWithDeadline } from "@/lib/supabase/deadline";
import { MAX_TOKEN_ACCOUNTS, TokenListIncomplete } from "./network";

export type RawAccount = { owner: PublicKey; data: Uint8Array };

/** What the pay routes need from Solana. Tests supply one backed by LiteSVM. */
export interface ChainReader {
  /** One entry per key, null when the account does not exist. */
  getAccounts(keys: PublicKey[]): Promise<(RawAccount | null)[]>;
  latestBlockhash(): Promise<string>;
  /** The owner's token accounts of `mint`, any address (the program takes any of them, not only the associated
   *  one). Optional: without it only the associated account is read. */
  tokenAccountsOf?(owner: PublicKey, mint: PublicKey): Promise<{ address: PublicKey; account: RawAccount }[]>;
}

/** Longest wait for one RPC request, so a silent node cannot hold a request open. */
const RPC_TIMEOUT_MS = 15_000;
/** getMultipleAccounts takes at most 100 keys. */
const BATCH = 100;

export type RpcReader = ChainReader & { genesisHash(): Promise<string> };

export function rpcReader(rpcUrl: string): RpcReader {
  const conn = new Connection(rpcUrl, { commitment: "confirmed", fetch: fetchWithDeadline(RPC_TIMEOUT_MS) });
  return {
    genesisHash: () => conn.getGenesisHash(),
    async getAccounts(keys) {
      const out: (RawAccount | null)[] = [];
      for (let i = 0; i < keys.length; i += BATCH) {
        const ask = keys.slice(i, i + BATCH);
        const res = await conn.getMultipleAccountsInfo(ask, "confirmed");
        // A short answer would read as "no such account": treat it as the network failing instead.
        if (!Array.isArray(res) || res.length !== ask.length) throw new Error("the node answered for the wrong number of accounts");
        for (const a of res) out.push(a ? { owner: a.owner, data: a.data } : null);
      }
      return out;
    },
    async latestBlockhash() {
      return (await conn.getLatestBlockhash("confirmed")).blockhash;
    },
    async tokenAccountsOf(owner, mint) {
      // Only the configured mint is asked for. A list that is too long, that the node failed to give, or whose entries cannot
      // be read, proves nothing about what the payer holds, so it is never turned into "not enough dollars".
      try {
        const res = await conn.getTokenAccountsByOwner(owner, { mint }, "confirmed");
        if (!Array.isArray(res?.value) || res.value.length > MAX_TOKEN_ACCOUNTS) throw new TokenListIncomplete();
        return res.value.map((v) => {
          if (!v?.pubkey || !v.account?.owner || !(v.account.data instanceof Uint8Array)) throw new TokenListIncomplete();
          return { address: v.pubkey, account: { owner: v.account.owner, data: v.account.data } };
        });
      } catch {
        throw new TokenListIncomplete();
      }
    },
  };
}
