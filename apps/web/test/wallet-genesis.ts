// Test stand-in nodes for checkWallet were written before it asked the node's genesis hash (Codex wallet r1). This
// wraps checkWallet so a stand-in node answers that question for the network the test asks about; everything else
// the node says is the test's own. A test of the genesis check itself imports checkWallet directly.
import { checkWallet as real, type CheckWalletOptions } from "../src/lib/live/wallet";
export type { SolanaRpc } from "../src/lib/live/wallet";

const GENESIS = { devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" };

export function checkWallet(addr: string, opts: CheckWalletOptions) {
  const network = opts.network ?? (process.env.SOLANA_NETWORK === "mainnet" ? "mainnet" : "devnet");
  const rpc = opts.rpc
    ? (new Proxy(opts.rpc, {
        get: (t, k) => (k === "getGenesisHash" && !("getGenesisHash" in t) ? () => ({ send: async () => GENESIS[network] }) : Reflect.get(t, k)),
        has: (t, k) => k === "getGenesisHash" || Reflect.has(t, k),
      }) as CheckWalletOptions["rpc"])
    : undefined;
  return real(addr, { ...opts, rpc });
}
