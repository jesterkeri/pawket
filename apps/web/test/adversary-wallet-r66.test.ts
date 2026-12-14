// Adversary wallet round 66, against 186f477.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules, and the task brief): a token is "known" only when everything
// the check reads about it is well formed, belongs to that mint, and passes; anything it cannot read in full or that is
// malformed leaves the token unchecked, never known; a scam claim in a name or symbol is never hidden.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const OTHER_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
// mainnet, listed on CoinGecko under any mint asked about, with $250,000 of liquidity: only what the chain says can hold it back
const listedCg = () => {
  const f: FetchLike = async (url) => {
    const mint = /tokens\/([^/]+)\//.exec(url)?.[1] ?? /contract\/([^/?]+)/.exec(url)?.[1] ?? MINT;
    if (url.includes("/simple/price")) return reply(simplePrice);
    if (url.includes("/info")) return reply({ data: { attributes: { address: mint, name: "Plain", symbol: "PLN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "plain-coin" } } });
    if (url.includes("/coins/solana/contract/")) return reply({ id: "plain-coin", platforms: { solana: mint } });
    return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
const account = (mint: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } });
const node = (infoOf: (mint: string) => unknown): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenz") ? [account(MINT)] : [] }),
    getMultipleAccounts: (keys: string[], opt: { encoding: string }) =>
      send({ value: keys.map((k) => (opt.encoding === "jsonParsed" ? { data: { parsed: { info: infoOf(k) } } } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const run = async (infoOf: (mint: string) => unknown) =>
  checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node(infoOf), cg: listedCg(), now: () => NOW });
const statusOf = async (infoOf: (mint: string) => unknown) => {
  const r = await run(infoOf);
  expect(r.ok).toBe(true);
  if (!r.ok) throw new Error("check failed");
  return r.data.tokens.find((t) => t.id === MINT)!;
};
const renounced = { mintAuthority: null, freezeAuthority: null };

describe("control", () => {
  it("a plain listed token with renounced authorities is known", async () => {
    expect((await statusOf(() => renounced)).status).toBe("known");
  });
});

describe("the chain's authority fields are read as the chain writes them", () => {
  it("a mint authority 'no' (not an address, not null) is not read as renounced", async () => {
    const t = await statusOf(() => ({ mintAuthority: "no", freezeAuthority: null }));
    expect(t.status).not.toBe("known");
  });
  it("a freeze authority 'no' (not an address, not null) is not read as renounced", async () => {
    const t = await statusOf(() => ({ mintAuthority: null, freezeAuthority: "no" }));
    expect(t.status).not.toBe("known");
  });
});

describe("every tokenMetadata the mint carries is read", () => {
  const meta = (name: string, symbol: string, mint = MINT) => ({ extension: "tokenMetadata", state: { mint, name, symbol, uri: "", updateAuthority: null, additionalMetadata: [] } });
  it("control: one tokenMetadata naming it USDC is a scam", async () => {
    expect((await statusOf(() => ({ ...renounced, extensions: [meta("USDC", "USDC")] }))).status).toBe("scam");
  });
  it("a second tokenMetadata naming it USDC after a plain first one is a scam, not merely unchecked", async () => {
    const t = await statusOf(() => ({ ...renounced, extensions: [meta("Plain", "PLN"), meta("USDC", "USDC")] }));
    expect(t.status).toBe("scam");
  });
  it("a tokenMetadata that names another mint is not this token's name, so the token is not known", async () => {
    const t = await statusOf(() => ({ ...renounced, extensions: [meta("Plain", "PLN", OTHER_MINT)] }));
    expect(t.status).not.toBe("known");
  });
});
