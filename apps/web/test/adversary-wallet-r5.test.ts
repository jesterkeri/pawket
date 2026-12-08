import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 5. Mocked RPC and fetch only.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Some Token",
  claimedSymbol: "SOME",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
};
const statusFor = (name: string, symbol = "X") => tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol }).status;

// Spec: a disguise must either be caught or leave the token at worst "unknown", never "known".
describe("letter-for-letter ASCII disguises of claim and airdrop bait never look known", () => {
  it.each([
    ["capital I for the l of CLAIM", "CIaim your reward", "FREE"],
    ["digit 1 for the l of CLAIM", "C1aim your reward", "FREE"],
    ["pipe for the I of AIRDROP", "A|rdrop", "FREE"],
    ["lowercase l for the I of AIRDROP", "Alrdrop", "FREE"],
    ["digit 1 for the l of CLAIM (all digits)", "C1A1M", "FREE"],
  ])("%s is not known", (_l, name, sym) => {
    expect(statusFor(name, sym)).not.toBe("known");
  });
});

describe("web addresses with a top-level domain outside the list never look known", () => {
  it.each([
    ["rewards.biz", "rewards.biz"],
    ["solana.wtf", "solana.wtf"],
    ["sol-gift.shop", "sol-gift.shop"],
    ["jup.page", "jup.page"],
  ])("%s is not known", (_l, name) => {
    expect(statusFor(name, "WEB")).not.toBe("known");
  });
});

// ---- end to end: a plain token with the same plain name from two sources ----
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
function cgFor(name: string, symbol: string) {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info")) return reply(200, { data: { attributes: { address: JUP, name, symbol, decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "jupiter-exchange-solana" } } });
    // (setup, changed with the 8 Dec decision: "known" needs CoinGecko's listing for this exact mint)
    if (url.includes("/coins/solana/contract/")) return reply(200, { id: "jupiter-exchange-solana", platforms: { solana: JUP } });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => 1_800_000_000_000 });
}
/** Metaplex metadata account: 65 header bytes, then length-prefixed name and symbol. */
function metaplex(name: string, symbol: string): string {
  const s = (v: string) => {
    const b = Buffer.from(v, "utf8");
    const len = Buffer.alloc(4);
    len.writeUInt32LE(b.length);
    return Buffer.concat([len, b]);
  };
  return Buffer.concat([Buffer.alloc(65), s(name), s(symbol)]).toString("base64");
}
function rpc(metaName: string, metaSymbol: string): SolanaRpc {
  const fake = {
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({
        value:
          filter.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }]
            : [],
      }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({
        value: keys.map(() =>
          o.encoding === "jsonParsed"
            ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } }
            : { data: [metaplex(metaName, metaSymbol), "base64"] },
        ),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  };
  return fake as unknown as SolanaRpc;
}

describe("end to end: a plain name from both Metaplex and CoinGecko", () => {
  it("Jupiter / JUP on both sources is not reported as having unusual characters", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpc("Jupiter", "JUP"), cg: cgFor("Jupiter", "JUP"), now: () => 1_800_000_000_000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.data.tokens[0]!;
    expect(t.reasons ?? []).not.toContain("Its name uses unusual characters, a common way to disguise a token");
    expect(t.status).toBe("known");
  });
});
