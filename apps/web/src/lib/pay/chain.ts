import { Connection, PublicKey } from "@solana/web3.js";
import { fetchWithDeadline } from "@/lib/supabase/deadline";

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

/** getMultipleAccounts takes at most 100 keys. */
/** Longest wait for one RPC request, so a silent node cannot hold a request open. */
const RPC_TIMEOUT_MS = 15_000;
const BATCH = 100;

export function rpcReader(rpcUrl: string): ChainReader {
  const conn = new Connection(rpcUrl, { commitment: "confirmed", fetch: fetchWithDeadline(RPC_TIMEOUT_MS) });
  return {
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
      const res = await conn.getTokenAccountsByOwner(owner, { mint }, "confirmed");
      if (!Array.isArray(res?.value)) throw new Error("the node gave no list of token accounts");
      return res.value.map((v) => ({ address: v.pubkey, account: { owner: v.account.owner, data: v.account.data } }));
    },
  };
}
