// Adversary wallet round 68, against 979ff3d.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules, and the task brief): a token is "known" only when everything
// the check reads about it is well formed, belongs to that mint and passes. AGENTS.md: "the account its metadata pointer
// names (only when that account describes this mint; otherwise the token is unchecked, never known; its entry is looked
// for in the account's first 4 KB and read whole from where it starts)". r67 made a second entry for the same mint leave
// the token unchecked (wallet.ts againFor).
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { filler, metadataEntry } from "./helpers/token-metadata";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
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
const renounced = { mintAuthority: null, freezeAuthority: null };
const account = (mint: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } });
const node = (pointed: Record<string, Buffer>): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenz") ? [account(MINT)] : [] }),
    getMultipleAccounts: (keys: string[], opt: { encoding: string; dataSlice?: { offset: number; length: number } }) =>
      send({
        value: keys.map((k) => {
          if (opt.encoding === "jsonParsed") return { data: { parsed: { info: { ...renounced, extensions: [{ extension: "metadataPointer", state: { authority: null, metadataAddress: POINTED } }] } } } };
          const raw = pointed[k];
          if (raw) {
            const part = opt.dataSlice ? raw.subarray(opt.dataSlice.offset, opt.dataSlice.offset + opt.dataSlice.length) : raw;
            return { data: [part.toString("base64"), "base64"] };
          }
          return null;
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const tokenOf = async (pointed: Record<string, Buffer>) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node(pointed), cg: listedCg(), now: () => NOW });
  expect(r.ok).toBe(true);
  if (!r.ok) throw new Error("check failed");
  return r.data.tokens.find((t) => t.id === MINT)!;
};

describe("a second entry for this mint that starts inside the first 4 KB but whose header is cut by the read", () => {
  it("control: a plain entry, filler, then a second entry for the mint naming it USDC, starting at byte 3000: not known", async () => {
    const plain = metadataEntry(MINT, "Plain", "PLN");
    const t = await tokenOf({ [POINTED]: Buffer.concat([plain, filler(3000 - plain.length), metadataEntry(MINT, "USDC", "USDC")]) });
    expect(t.status).not.toBe("known");
  });
  it("the same, with the second entry starting at byte 4050 (its mint bytes lie past the first 4096 bytes read): not known", async () => {
    // The second entry starts before byte 4096, so AGENTS.md says it is looked for. Its type and length are inside the
    // first read but its mint (bytes 4094 to 4126) is not, so againFor cannot compare it and walks past it.
    const plain = metadataEntry(MINT, "Plain", "PLN");
    const buf = Buffer.concat([plain, filler(4050 - plain.length), metadataEntry(MINT, "USDC", "USDC")]);
    expect(buf.length).toBeGreaterThan(4096);
    const t = await tokenOf({ [POINTED]: buf });
    expect(t.status).not.toBe("known");
  });
  it("the same, with the second entry starting at byte 4090 (even its 12-byte header is cut by the read): not known", async () => {
    const plain = metadataEntry(MINT, "Plain", "PLN");
    const buf = Buffer.concat([plain, filler(4090 - plain.length), metadataEntry(MINT, "USDC", "USDC")]);
    const t = await tokenOf({ [POINTED]: buf });
    expect(t.status).not.toBe("known");
  });
});

// CHANGED: the adversary's third test (25 stranger tokens push a real token past MAX_COINGECKO_LOOKUPS, so it shows
// unknown, 'skipped') is not kept. The lookup cap is a deliberate limit asserted by wallet-budget.test.ts, and it only errs the
// safe way (unknown, never known). It is listed as a known limit instead.

describe("a reason is true for the token (AGENTS.md: 'Reasons are plain English, true for the token')", () => {
  it("CoinGecko lists the coin under this exact mint but has no on-chain data page for it (404): the reason is not 'No CoinGecko listing'", async () => {
    const f: FetchLike = async (url) => {
      const mint = /tokens\/([^/]+)\//.exec(url)?.[1] ?? /contract\/([^/?]+)/.exec(url)?.[1] ?? MINT;
      if (url.includes("/simple/price")) return reply(simplePrice);
      if (url.includes("/coins/solana/contract/")) return reply({ id: "plain-coin", platforms: { solana: mint } });
      return reply({ error: "not found" }, 404); // the on-chain info and pools pages
    };
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, fl: { programId: string }) => send({ value: fl.programId.startsWith("Tokenkeg") ? [account(MINT)] : [] }),
      getMultipleAccounts: (keys: string[], o: { encoding: string }) =>
        send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: renounced } } } : null)) }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc, cg, now: () => NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.data.tokens.find((x) => x.id === MINT)!;
    expect(t.status).toBe("unknown");
    expect(t.reasons ?? []).not.toContain("No CoinGecko listing");
  });
});

