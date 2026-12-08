import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getRates, pegCheck } from "../src/lib/live/rates";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 2: wallet check, verdict rules and live rates.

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

describe("disguised USDC and USDT claims are flagged", () => {
  it.each([
    ["USDC with a combining acute accent", "USDĆ"],
    ["precomposed accent on U", "ÚSDC"],
    ["cedilla C", "USDÇ"],
    ["accented D", "USĎC"],
    ["Cyrillic komi de for D (lowercase)", "usԁc"],
    ["accent on T in USDT", "USDŢ"],
  ])("%s", (_l, name) => {
    expect(tokenVerdict({ ...base, claimedName: name, claimedSymbol: "X" }).status).toBe("scam");
  });
});

describe("link and claim bait is flagged however it is disguised", () => {
  it.each([
    ["zero-width space inside claim", "Cla​im your reward"],
    ["fullwidth claim", "ｃｌａｉｍ your reward"],
    ["soft hyphen inside airdrop", "air­drop live"],
  ])("%s", (_l, name) => {
    expect(tokenVerdict({ ...base, claimedName: name, claimedSymbol: "FREE" }).status).toBe("scam");
  });
});

// Changed by Joshua's 8 Dec decision: a website-shaped name gets a neutral caution, not a scam flag; the token stays unknown.
describe("a disguised web address gets the website caution", () => {
  it.each([
    ["zero-width inside .com", "freesol.c​om"],
    ["telegram link", "t.me/solfree"],
  ])("%s", (_l, name) => {
    const v = tokenVerdict({ ...base, claimedName: name, claimedSymbol: "FREE" });
    expect(v.status).toBe("unknown");
    expect(v.reasons.join(" ")).toMatch(/name looks like a website/);
  });
});

describe("unrelated tokens are not look-alikes", () => {
  it.each([
    ["Cute Therapy", "CTHR"],
    ["Genius DCA", "GDCA"],
  ])("%s is not flagged as USDT or USDC", (name, sym) => {
    expect(tokenVerdict({ ...base, claimedName: name, claimedSymbol: sym }).status).not.toBe("scam");
  });
});

describe("pegCheck boundaries", () => {
  it("exactly 0.5% over 1 USD is on peg (code comment: within 0.5%)", () => {
    expect(pegCheck("USDC", 1.005).status).toBe("on-peg");
  });
  it("exactly 0.5% under 1 USD is on peg", () => {
    expect(pegCheck("USDC", 0.995).status).toBe("on-peg");
  });
  it("exactly 2% over is drifting, not off peg", () => {
    expect(pegCheck("USDT", 1.02).status).toBe("drifting");
  });
});

// ---- mocks ----
const send = <T,>(v: T) => ({ send: async () => v });
function rpcFor(opts: { mint: string; mintAccount: unknown; amount?: string }): SolanaRpc {
  const fake = {
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({
        value:
          filter.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            ? [{ account: { data: { parsed: { info: { mint: opts.mint, tokenAmount: { uiAmountString: opts.amount ?? "5" } } } } } }]
            : [],
      }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? opts.mintAccount : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  };
  return fake as unknown as SolanaRpc;
}
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const env = { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" };
function cgFor(info: Record<string, unknown>, prices: unknown = simplePrice) {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, prices);
    if (url.includes("/info")) return reply(200, { data: { attributes: { address: JUP, name: "Jup", symbol: "JUP", decimals: 6, ...info } } });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env, now: () => 1_800_000_000_000 });
}

describe("known needs the chain's own data", () => {
  it.each([
    ["mint account missing from the RPC answer", null],
    ["mint account not parsed", { data: { program: "spl-token" } }],
    ["authority fields absent from the parsed info", { data: { parsed: { info: {} } } }],
  ])("%s: not known even when CoinGecko says renounced", async (_l, mintAccount) => {
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "mainnet",
      rpc: rpcFor({ mint: JUP, mintAccount }),
      cg: cgFor({ mint_authority: "no", freeze_authority: "no", gt_verified: true, is_honeypot: false }),
    });
    expect(r.ok && r.data.tokens[0]?.status).not.toBe("known");
  });

  it("CoinGecko null authorities (no information) with no chain data are not known", async () => {
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "mainnet",
      rpc: rpcFor({ mint: JUP, mintAccount: null }),
      cg: cgFor({ mint_authority: null, freeze_authority: null, gt_verified: true, is_honeypot: false }),
    });
    expect(r.ok && r.data.tokens[0]?.status).not.toBe("known");
  });
});

describe("absurd rates", () => {
  it("a USDC rate of 1e300 is reported unavailable", async () => {
    const r = await getRates("NGN", cgFor({}, { ...simplePrice, "usd-coin": { ngn: 1e300, usd: 0.9997 } }));
    expect(r.ok).toBe(false);
  });
  it("a USDT local rate wildly out of line with its USD price is unavailable", async () => {
    const r = await getRates("NGN", cgFor({}, { ...simplePrice, tether: { ngn: 0.000001, usd: 0.9995 } }));
    expect(r.ok).toBe(false);
  });
  it("a wallet value is never Infinity", async () => {
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "devnet",
      rpc: rpcFor({ mint: "7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z", mintAccount: null, amount: "1000" }),
      cg: cgFor({}, { ...simplePrice, "usd-coin": { ngn: 1.7e308, usd: 1 } }),
    });
    if (r.ok) for (const t of r.data.tokens) expect(Number.isFinite(t.valueLocal ?? 0)).toBe(true);
  });
});
