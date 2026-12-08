import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { pegCheck } from "../src/lib/live/rates";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 4: verdict disguises and false positives, peg exactness. Mocked RPC and fetch only.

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
describe("spacing and digit disguises of bait and brands never look known", () => {
  it.each([
    ["spaced CLAIM", "C L A I M now", "FREE"],
    ["spaced AIRDROP", "A I R D R O P", "FREE"],
    ["spaced CLAIM in the symbol", "Free", "C L A I M"],
    ["digit 4 for A in CLAIM", "CL41M", "FREE"],
    ["digit 7 for T in USDT", "USD7", "X"],
    ["digit 7 for T in USDT (leet S too)", "U5D7", "X"],
    ["digit 3 for E in TETHER", "T3TH3R", "X"],
    ["digit 4 for A in AIRDROP", "41RDR0P", "FREE"],
  ])("%s is not known", (_l, name, sym) => {
    expect(statusFor(name, sym)).not.toBe("known");
  });
});

// Changed by Joshua's 8 Dec decision: a website-shaped name gets a neutral caution, not a scam flag; the token stays unknown.
describe("web addresses are flagged even with a one-letter first label", () => {
  it.each([
    ["t.co shortener", "t.co/Xk3Zq"],
    ["t.ly shortener", "t.ly/Xk3Zq"],
    ["j.mp shortener", "j.mp/Xk3Zq"],
  ])("%s", (_l, name) => {
    const v = tokenVerdict({ ...base, claimedName: name, claimedSymbol: "WEB" });
    expect(v.status).toBe("unknown");
    expect(v.reasons.join(" ")).toMatch(/name looks like a website/);
  });
});

describe("real Solana token names are not flagged as scams", () => {
  it.each([
    ["Mr.Krabs style names", "Mr.Pepe", "MRPEPE"],
    ["Wrapped SOL", "Wrapped SOL", "SOL"],
    ["Jito Staked SOL", "Jito Staked SOL", "JitoSOL"],
    ["Pyth Network", "Pyth Network", "PYTH"],
    ["Render Token", "Render Token", "RENDER"],
    ["Marinade staked SOL", "Marinade staked SOL", "mSOL"],
    ["Ondo US Dollar Yield", "Ondo US Dollar Yield", "USDY"],
    ["Ethena USDe", "Ethena USDe", "USDe"],
    ["PayPal USD", "PayPal USD", "PYUSD"],
    ["Helium Mobile", "Helium Mobile", "MOBILE"],
    ["dogwifhat", "dogwifhat", "$WIF"],
  ])("%s", (_l, name, sym) => {
    expect(statusFor(name, sym)).not.toBe("scam");
  });
});

// Decided by Joshua on 8 Dec: a website-shaped name is a caution, not a scam; a token listed under its exact mint gets no caution.
describe("a real token named like a website", () => {
  it("io.net (IO) is not a scam", () => {
    expect(statusFor("io.net", "IO")).not.toBe("scam");
  });
  it("(added with the decision) listed under its exact mint, io.net is known and gets no caution", () => {
    const v = tokenVerdict({ ...base, claimedName: "io.net", claimedSymbol: "IO", listing: { state: "match", coinId: "io" } });
    expect(v.status).toBe("known");
    expect(v.reasons).toEqual([]);
  });
});

describe("pegCheck thresholds are exact", () => {
  it("just beyond 0.5% (5e-10 percent) is drifting, not on peg", () => {
    expect(pegCheck("USDC", 1.005000000005).status).toBe("drifting");
  });
  it("just beyond 2% (5e-10 percent) is off peg, not drifting", () => {
    expect(pegCheck("USDT", 1.020000000005).status).toBe("off-peg");
  });
});

// ---- end to end through checkWallet ----
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
function cgFor(name: string, symbol: string) {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info")) return reply(200, { data: { attributes: { address: JUP, name, symbol, decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true } } });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => 1_800_000_000_000 });
}
function rpc(): SolanaRpc {
  const fake = {
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({
        value:
          filter.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }]
            : [],
      }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  };
  return fake as unknown as SolanaRpc;
}

describe("end to end: a spaced claim bait from CoinGecko is never known", () => {
  it("CoinGecko names the mint 'C L A I M  N O W'", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpc(), cg: cgFor("C L A I M  N O W", "FREE") });
    expect(r.ok && r.data.tokens[0]?.status).not.toBe("known");
  });
});
