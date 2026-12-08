import { afterEach, describe, expect, it, vi } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressDecoder } from "@solana/kit";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// The CoinGecko lookups have a time budget, so a slow API cannot hold the whole wallet check.
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINTS = ["JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3"];
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown) => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });

afterEach(() => vi.restoreAllMocks());

describe("wallet check time budget", () => {
  it("stops asking CoinGecko once the budget is spent, and says the rest were skipped", async () => {
    let clock = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
        send({
          value: f.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            ? MINTS.map((mint) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } }))
            : [],
        }),
      getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
        send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null)) }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const asked: string[] = [];
    const f: FetchLike = async (url) => {
      if (url.includes("/simple/price")) return reply({ "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } });
      const mint = MINTS.find((m) => url.includes(m))!;
      asked.push(mint);
      clock += 31_000; // each lookup is slow
      if (url.includes("/info")) return reply({ data: { attributes: { address: mint, name: "Tok", symbol: "TOK", decimals: 6, mint_authority: "no", freeze_authority: "no", is_honeypot: false, gt_verified: true } } });
      return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
    };
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => clock });
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc, cg });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(new Set(asked)).toEqual(new Set([MINTS[0]]));
    const second = r.data.tokens.find((t) => t.id === MINTS[1]);
    expect(second?.status).toBe("unknown");
    // ASSERTION CHANGED (adversary wallet r29): this wallet holds two tokens, so "too many tokens" was untrue; the time
    // budget, not the count, stopped the lookups, and the reason now says so.
    expect(second?.reasons).toContain("CoinGecko was slow to answer, so we stopped before checking this one");
  });

  it("past the lookup cap, the rest are told there were too many tokens, not that CoinGecko was slow", async () => {
    const many = Array.from({ length: 27 }, (_, i) => getAddressDecoder().decode(Uint8Array.from({ length: 32 }, (_, j) => (i * 7 + j + 1) % 256)));
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
        send({
          value: f.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            ? many.map((mint) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } }))
            : [],
        }),
      getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
        send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null)) }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const f: FetchLike = async (url) => {
      if (url.includes("/simple/price")) return reply({ "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } });
      const mint = many.find((m) => url.includes(m))!;
      if (url.includes("/info")) return reply({ data: { attributes: { address: mint, name: "Tok", symbol: "TOK", decimals: 6, mint_authority: "no", freeze_authority: "no", is_honeypot: false, gt_verified: true } } });
      return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
    };
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc, cg });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const told = r.data.tokens.map((t) => (t.reasons ?? []).join(" "));
    expect(told.filter((x) => x.includes("Too many tokens to check them all, so this one was skipped"))).toHaveLength(2);
    expect(told.some((x) => x.includes("CoinGecko was slow"))).toBe(false);
  });
});
