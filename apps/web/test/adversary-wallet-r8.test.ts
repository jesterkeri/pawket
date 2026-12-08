import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 8. Mocked RPC and fetch only.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";

const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Some Token",
  claimedSymbol: "SOME",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "x" },
};

// Spec: "unknown: ... A token whose name looks like a website ... unlisted, it gets the caution", and
// "Disguises (... symbols) must not make a token look safe". U+3002 and U+FF61 are the dots IDNA (so a
// browser's address bar) reads as a full stop, but NFKD leaves them alone, so the web-address tests miss them.
describe("a web address written with an IDNA full stop gets the website caution when unlisted", () => {
  it.each([["rewards。xyz"], ["rewards｡xyz"], ["sol-rewards。click"], ["freesol｡com"]])("%s", (name) => {
    const v = tokenVerdict({ ...base, listing: { state: "none" }, claimedName: name, claimedSymbol: "FREE" });
    expect(v.status).toBe("unknown");
    expect(v.reasons).toContain(CAUTION);
  });
});

// Spec: "Ordinary real Solana token names are not flagged as scams." and "scam: a name or symbol that
// claims to be USDC or USDT". "Tether Gold" (Tether's XAUt) is a real token name; it does not claim to be
// USDT. A "USD" word followed by a word that starts with T or C is not a claim either: the check joins
// words across spaces ("USD" + "Treasury" reads as USDT, "USD" + "Cash" as USDC).
describe("real names that only brush against USDT or USDC are not scams", () => {
  it.each([
    ["Tether Gold", "XAUt"],
    ["Hylo USD Treasury", "HYTB"],
    ["Jupiter USD Token", "JUPUSD"],
    ["Ethena USD Cash", "EUC"],
  ])("%s", (name, symbol) => {
    expect(tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol }).status).not.toBe("scam");
  });
});

// Spec: "scam: ... a CoinGecko honeypot flag, whatever the listing says". A token creator is free to leave
// the symbol empty (Metaplex allows it), and CoinGecko then sends symbol "" next to is_honeypot true. The
// client turns the whole answer into a parse error, so the honeypot flag is lost and the token is only unknown.
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const rpc = (): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({ value: filter.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const walletWith = async (attrs: Record<string, unknown>) => {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info"))
      return reply(200, { data: { attributes: { address: JUP, name: "Plain Coin", symbol: "PLAIN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: null, ...attrs } } });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  const client = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpc(), cg: client, now: () => NOW });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens[0]!;
};
describe("a honeypot flag survives an empty symbol or name", () => {
  it("sanity: a flagged honeypot with a symbol is a scam", async () => {
    expect((await walletWith({ is_honeypot: true })).status).toBe("scam");
  });
  it("empty symbol", async () => {
    expect((await walletWith({ is_honeypot: true, symbol: "" })).status).toBe("scam");
  });
  it("empty name", async () => {
    expect((await walletWith({ is_honeypot: true, name: "" })).status).toBe("scam");
  });
});

// Spec: "the whole check ends in bounded time". The name checks rebuild the rest of the name for every word
// (slice and join), so the work grows with the square of the name length. A 16 KB name (well-formed JSON
// from a hostile API or RPC) blocks the event loop for seconds, and no timeout can interrupt it.
describe("a long name cannot stall the verdict", () => {
  it("a 16 KB name of short words is judged in under a second", () => {
    const t = Date.now();
    tokenVerdict({ ...base, claimedName: "a ".repeat(8000) });
    expect(Date.now() - t).toBeLessThan(1000);
  });
});
