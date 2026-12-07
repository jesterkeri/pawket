import { Connection, PublicKey } from "@solana/web3.js";

export type RawAccount = { owner: PublicKey; data: Uint8Array };

/** The only two things the pay routes need from Solana. Tests supply one backed by LiteSVM. */
export interface ChainReader {
  /** One entry per key, null when the account does not exist. */
  getAccounts(keys: PublicKey[]): Promise<(RawAccount | null)[]>;
  latestBlockhash(): Promise<string>;
}

/** getMultipleAccounts takes at most 100 keys. */
const BATCH = 100;

export function rpcReader(rpcUrl: string): ChainReader {
  const conn = new Connection(rpcUrl, "confirmed");
  return {
    async getAccounts(keys) {
      const out: (RawAccount | null)[] = [];
      for (let i = 0; i < keys.length; i += BATCH) {
        const res = await conn.getMultipleAccountsInfo(keys.slice(i, i + BATCH), "confirmed");
        for (const a of res) out.push(a ? { owner: a.owner, data: a.data } : null);
      }
      return out;
    },
    async latestBlockhash() {
      return (await conn.getLatestBlockhash("confirmed")).blockhash;
    },
  };
}
