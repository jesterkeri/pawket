import { describe, expect, it, vi } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { pegCheck } from "../src/lib/live/rates";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 3: wallet check, verdict rules and live rates. Mocked RPC and fetch only.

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

describe("disguised USDC and USDT claims are flagged", () => {
  it.each([
    ["claim not at the start: Official USD Coin", "Official USD Coin", "X"],
    ["claim not at the start: Bridged USD Coin", "Bridged USD Coin", "X"],
    ["spelled out letters not at the start: Official U S D C", "Official U S D C", "X"],
    ["D with stroke (does not decompose): USĐC", "USĐC", "X"],
    ["T with stroke: USDŦ", "USDŦ", "X"],
    ["small capitals: ᴜꜱᴅᴄ", "ᴜꜱᴅᴄ", "X"],
    ["capital Komi De: USԀC as symbol", "X", "USԀC"],
    ["Cherokee S: UᏚDC", "UᏚDC", "X"],
    ["leet S: U5DC", "U5DC", "X"],
  ])("%s", (_l, name, sym) => {
    expect(statusFor(name, sym)).toBe("scam");
  });
});

describe("link and claim bait is flagged however it is disguised", () => {
  it.each([
    ["plural airdrops", "Free Airdrops live"],
    ["claim joined with underscore", "CLAIM_NOW"],
    ["Cyrillic a in airdrop", "Free аirdrop"],
    ["Cyrillic a in claim", "Please clаim"],
    ["claiming", "Claiming open now"],
  ])("%s", (_l, name) => {
    expect(statusFor(name, "FREE")).toBe("scam");
  });
});

// Changed by Joshua's 8 Dec decision: a website-shaped name gets a neutral caution, not a scam flag; the token stays unknown.
describe("links get the website caution", () => {
  it.each([
    ["bit.ly link", "bit.ly/freesol"],
    ["discord.gg link", "discord.gg/freesol"],
    ["sol.fun link", "visit sol.fun"],
  ])("%s", (_l, name) => {
    const v = tokenVerdict({ ...base, claimedName: name, claimedSymbol: "FREE" });
    expect(v.status).toBe("unknown");
    expect(v.reasons.join(" ")).toMatch(/name looks like a website/);
  });
});

describe("pegCheck thresholds are exact", () => {
  it("0.50004% over 1 USD is beyond 0.5%, so drifting", () => {
    expect(pegCheck("USDC", 1.0050004).status).toBe("drifting");
  });
  it("2.00004% over 1 USD is beyond 2%, so off peg", () => {
    expect(pegCheck("USDT", 1.0200004).status).toBe("off-peg");
  });
});

// ---- mocks ----
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const env = { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" };
function cgFor(info: Record<string, unknown>) {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info")) return reply(200, { data: { attributes: { address: JUP, name: "Jup", symbol: "JUP", decimals: 6, mint_authority: null, freeze_authority: null, ...info } } });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env, now: () => 1_800_000_000_000 });
}
function metaplex(name: string, symbol: string): [string, string] {
  const s = (t: string) => {
    const b = Buffer.from(t, "utf8");
    const l = Buffer.alloc(4);
    l.writeUInt32LE(b.length);
    return Buffer.concat([l, b]);
  };
  return [Buffer.concat([Buffer.alloc(65), s(name), s(symbol)]).toString("base64"), "base64"];
}
function rpcFor(opts: { mintAccount: unknown; metaAccount?: unknown; hang?: boolean }): SolanaRpc {
  const fake = {
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      opts.hang
        ? { send: () => new Promise(() => {}) }
        : send({
            value:
              filter.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
                ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }]
                : [],
          }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? opts.mintAccount : (opts.metaAccount ?? null))) }),
    getBalance: () => send({ value: BigInt(0) }),
  };
  return fake as unknown as SolanaRpc;
}
const mintInfo = (extra: Record<string, unknown> = {}) => ({ data: { parsed: { info: { mintAuthority: null, freezeAuthority: null, ...extra } } } });

describe("a claim cannot hide in a second name source", () => {
  it("Token-2022 name is harmless but the Metaplex name says USDC", async () => {
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "mainnet",
      rpc: rpcFor({
        mintAccount: mintInfo({ extensions: [{ extension: "tokenMetadata", state: { name: "Harmless", symbol: "HRM" } }] }),
        metaAccount: { data: metaplex("USD Coin", "USDC") },
      }),
      cg: cgFor({ is_honeypot: false, gt_verified: true }),
    });
    expect(r.ok && r.data.tokens[0]?.status).toBe("scam");
  });

  it("the chain name is harmless but CoinGecko calls this mint USD Coin / USDC", async () => {
    const r = await checkWallet(OWNER, {
      currency: "NGN",
      network: "mainnet",
      rpc: rpcFor({ mintAccount: mintInfo(), metaAccount: { data: metaplex("Harmless", "HRM") } }),
      cg: cgFor({ name: "USD Coin", symbol: "USDC", is_honeypot: false, gt_verified: true }),
    });
    expect(r.ok && r.data.tokens[0]?.status).toBe("scam");
  });
});

describe("a wallet check always ends", () => {
  it("an RPC that never answers ends in a typed error within 10 minutes", async () => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const p = checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpcFor({ mintAccount: null, hang: true }), cg: cgFor({}) });
      void p.then(() => { settled = true; }, () => { settled = true; });
      await vi.advanceTimersByTimeAsync(600_000);
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
