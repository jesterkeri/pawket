import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getRates } from "../src/lib/live/rates";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 1: wallet check, verdict rules and live rates.

const PAWKET_TEST_DOLLAR = "7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z";
const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const FREEZE = "Q6XprfkF8RQQKoQVG33xT88H7wi8Uk1B1CC7YAs69Gi";

const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Some Token",
  claimedSymbol: "SOME",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
};

describe("devnet test dollars", () => {
  it("Pawket's own test-dollar mint is verified on devnet", () => {
    const v = tokenVerdict({ ...base, network: "devnet", mint: PAWKET_TEST_DOLLAR, claimedName: "USD Coin", claimedSymbol: "USDC" });
    expect(v.status).toBe("verified");
  });

  it("Pawket's test-dollar mint is not USDC on mainnet", () => {
    const v = tokenVerdict({ ...base, network: "mainnet", mint: PAWKET_TEST_DOLLAR, claimedName: "USD Coin", claimedSymbol: "USDC" });
    expect(v.status).toBe("scam");
  });
});

describe("look-alike USDC and USDT names are flagged as likely scams", () => {
  it.each([
    ["underscore suffix", "USDC_v2", "USDC_v2"],
    ["zero-width space inside", "US​DC", "US​DC"],
    ["Cyrillic Es for C", "USDС", "USDС"],
    ["Tether sign", "USD₮", "USD₮"],
  ])("%s", (_label, name, symbol) => {
    const v = tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol });
    expect(v.status).toBe("scam");
  });
});

// ---- checkWallet with a mocked RPC and a mocked CoinGecko fetch ----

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

describe("checkWallet", () => {
  it("flags a USDC claim hidden past the 60 character name cap", async () => {
    const name = "A".repeat(60) + " USDC";
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "devnet",
      rpc: rpcFor({ mint: JUP, mintInfo: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { name, symbol: "FAKE" } }] } }),
      cg: cgFor({}),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens[0]?.status).toBe("scam");
  });

  it("flags a USDC claim hidden past the 12 character symbol cap", async () => {
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "devnet",
      rpc: rpcFor({ mint: JUP, mintInfo: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { name: "Fine", symbol: "ABCDEFGHIJKL USDC" } }] } }),
      cg: cgFor({}),
    });
    expect(r.ok && r.data.tokens[0]?.status).toBe("scam");
  });

  it("the chain's renounced freeze authority wins over CoinGecko's copy (wallet.ts comment)", async () => {
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "mainnet",
      rpc: rpcFor({ mint: JUP, mintInfo: { mintAuthority: null, freezeAuthority: null } }),
      cg: cgFor({ mint_authority: "no", freeze_authority: FREEZE, gt_verified: true, is_honeypot: false }),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens[0]?.reasons?.join(" ") ?? "").not.toMatch(/freeze/);
  });

  it("a token whose honeypot field is missing is not called known", async () => {
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "mainnet",
      rpc: rpcFor({ mint: JUP, mintInfo: { mintAuthority: null, freezeAuthority: null } }),
      cg: cgFor({ mint_authority: "no", freeze_authority: "no", gt_verified: true }),
    });
    expect(r.ok && r.data.tokens[0]?.status).not.toBe("known");
  });
});

describe("getRates", () => {
  const withBody = (body: unknown) =>
    createCoinGecko({ fetch: async () => reply(200, body), env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => 1_800_000_000_000 });

  it.each([
    ["zero", 0],
    ["negative", -1364.74],
  ])("a %s USDC rate is reported unavailable, not shown as live", async (_l, v) => {
    const body = { ...simplePrice, "usd-coin": { ngn: v, usd: 0.9997 } };
    const r = await getRates("NGN", withBody(body));
    expect(r.ok).toBe(false);
  });

  it("a zero USD price is reported unavailable", async () => {
    const body = { ...simplePrice, solana: { ngn: 84914, usd: 0 } };
    expect((await getRates("NGN", withBody(body))).ok).toBe(false);
  });
});
