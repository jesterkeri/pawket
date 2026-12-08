import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 6. Mocked RPC and fetch only.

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

// ---- end to end helpers (same shape as round 5) ----
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
function cgFor(info: { name: string; symbol: string; honeypot: boolean }, poolsStatus: number) {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info")) return reply(200, { data: { attributes: { address: JUP, name: info.name, symbol: info.symbol, decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: info.honeypot, gt_verified: true } } });
    if (poolsStatus !== 200) return reply(poolsStatus, { error: "x" });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => 1_800_000_000_000 });
}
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

// Spec: "a token ... which CoinGecko flags as a honeypot, is flagged as a likely scam", and a name or
// symbol from CoinGecko that claims USDC is flagged. A failed pools lookup must not hide what the
// token-info answer already said.
describe("CoinGecko token info is honoured even when the pools lookup fails", () => {
  it("honeypot flag from token info, pools answers HTTP 500: scam", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpc("Plain Coin", "PLAIN"), cg: cgFor({ name: "Plain Coin", symbol: "PLAIN", honeypot: true }, 500) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens[0]!.status).toBe("scam");
  });
  it("CoinGecko's own name says USDC, chain metadata is plain, pools answers HTTP 500: scam", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpc("Plain Coin", "PLAIN"), cg: cgFor({ name: "USD Coin", symbol: "USDC", honeypot: false }, 500) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens[0]!.status).toBe("scam");
  });
});

// Spec: "Ordinary unrelated token names ... are not flagged as scams". The look-alike fold maps digits to
// letters (0 to O, 5 to S, 1 to I, 7 to T) before the web-address test, so a plain number becomes a domain.
describe("plain numeric names are not web addresses", () => {
  it.each([
    ["version with .50", "Pepe 1.50", "PEPE"],
    ["version with .10", "Wrapped Doge v2.10", "WDOGE"],
    ["dollar price", "$0.50", "HALF"],
    ["ten cents", "Dime 0.10", "DIME"],
  ])("%s", (_l, name, sym) => {
    expect(statusFor(name, sym)).not.toBe("scam");
  });
});

// Spec: "Disguises (... spacing ...) must not make a token look safe" for a web address.
describe("a web address spelled with spaces never looks known", () => {
  it.each([
    ["sol . fun", "sol . fun"],
    ["sol .fun", "free sol .fun"],
    ["t . me", "t . me"],
  ])("%s", (_l, name) => {
    expect(statusFor(name, "WEB")).not.toBe("known");
  });
});
