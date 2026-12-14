// Codex wallet round 7, P3: a scam row keeps 60 characters of its symbol (it was cut at 12), so the text a reason
// cites is on the card.
import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";


const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const send = <T>(v: T) => ({ send: async () => v });
function rpcFor(opts: { mint: string; mintInfo: Record<string, unknown> }): SolanaRpc {
  const fake = {
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({
        value:
          filter.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            ? [{ account: { data: { parsed: { info: { mint: opts.mint, tokenAmount: { uiAmountString: "5" } } } } } }]
            : [],
      }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({
        value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: opts.mintInfo } } } : null)),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  };
  return fake as unknown as SolanaRpc;
}
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
function cgFor(info: Record<string, unknown>, poolUsd = "250000"): ReturnType<typeof createCoinGecko> {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info")) return reply(200, { data: { attributes: { address: JUP, name: "Jup", symbol: "JUP", decimals: 6, ...info } } });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: poolUsd } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => 1_800_000_000_000 });
}

describe("Codex wallet r7: a scam symbol is not cut at 12", () => {
  it("keeps the claim at characters 13 to 17 of the symbol on the card", async () => {
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "devnet",
      rpc: rpcFor({ mint: JUP, mintInfo: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { name: "Fine", symbol: "ABCDEFGHIJKL USDC" } }] } }),
      cg: cgFor({}),
    });
    expect(r.ok && r.data.tokens[0]?.status).toBe("scam");
    expect(r.ok && r.data.tokens[0]?.symbol).toBe("ABCDEFGHIJKL USDC");
  });
});
