// The "known" rule from Joshua's 8 Dec decision: CoinGecko's listing for this exact mint, plus clean controls.
import { describe, expect, it } from "vitest";
import { createCoinGecko, parseListing, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const listed: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Jupiter",
  claimedSymbol: "JUP",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};

describe("known needs CoinGecko's listing for this exact mint", () => {
  it("a listed token with clean controls is known", () => {
    expect(tokenVerdict(listed).status).toBe("known");
  });
  it.each([
    ["no listing read", undefined, /No CoinGecko listing for this exact token/],
    ["no listing", { state: "none" as const }, /No CoinGecko listing for this exact token/],
    ["a listing for another address", { state: "mismatch" as const }, /different address/],
    ["a stale listing", { state: "stale" as const }, /couldn’t check its CoinGecko listing/],
    ["a listing we could not read", { state: "error" as const }, /couldn’t check its CoinGecko listing/],
  ])("%s is unknown", (_l, listing, why) => {
    const v = tokenVerdict({ ...listed, listing });
    expect(v.status).toBe("unknown");
    expect(v.reasons.join(" ")).toMatch(why);
  });
  it("a coin id from the token info alone never makes a token known", () => {
    expect(tokenVerdict({ ...listed, listing: undefined }).status).toBe("unknown");
  });
  it("devnet has no listings, whatever is passed", () => {
    expect(tokenVerdict({ ...listed, network: "devnet" }).status).toBe("unknown");
  });
  it("a listing never overrides a warning: a listed token claiming to be USDC, or with bait, is still a scam", () => {
    expect(tokenVerdict({ ...listed, claimedName: "USD Coin", claimedSymbol: "USDC" }).status).toBe("scam");
    expect(tokenVerdict({ ...listed, claimedName: "Claim your JUP", claimedSymbol: "JUP" }).status).toBe("scam");
    expect(tokenVerdict({ ...listed, coingecko: { ...listed.coingecko, isHoneypot: true } as VerdictInput["coingecko"] }).status).toBe("scam");
  });
  it("a listing does not excuse active controls, little trading or unusual characters", () => {
    expect(tokenVerdict({ ...listed, freezeAuthority: OWNER }).status).toBe("unknown");
    expect(tokenVerdict({ ...listed, coingecko: { ...listed.coingecko, liquidityUsd: 10 } as VerdictInput["coingecko"] }).status).toBe("unknown");
    expect(tokenVerdict({ ...listed, claimedName: "Jupitеr" }).status).not.toBe("known");
  });
});

describe("website-shaped names", () => {
  const caution = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";
  it("an unlisted one gets the neutral caution, not a scam flag", () => {
    const v = tokenVerdict({ ...listed, listing: { state: "none" }, claimedName: "visit freesol.com" });
    expect(v.status).toBe("unknown");
    expect(v.reasons).toContain(caution);
  });
  it("a listed one gets no caution for its name", () => {
    const v = tokenVerdict({ ...listed, claimedName: "io.net", claimedSymbol: "IO" });
    expect(v.status).toBe("known");
    expect(v.reasons).not.toContain(caution);
  });
  it("bait in a website-shaped name is still a scam", () => {
    expect(tokenVerdict({ ...listed, listing: { state: "none" }, claimedName: "claim at freesol.com" }).status).toBe("scam");
  });
});

describe("Token-2022 extensions", () => {
  it.each([
    ["pausableConfig", /can pause it/],
    ["permanentDelegate", /move or burn the tokens in your wallet/],
    ["transferHook", /extra built-in rules/],
    ["unreadable", /extra built-in rules/],
  ])("%s keeps a listed token from known", (ext, why) => {
    const v = tokenVerdict({ ...listed, extensions: ["metadataPointer", ext] });
    expect(v.status).toBe("unknown");
    expect(v.reasons.join(" ")).toMatch(why);
  });
  it("metadata extensions alone are harmless", () => {
    expect(tokenVerdict({ ...listed, extensions: ["metadataPointer", "tokenMetadata"] }).status).toBe("known");
  });
});

describe("name checks the disguise rounds found", () => {
  it.each([["$CLAIM"], ["$AIRDROP"], ["100Claim"], ["FREE-AIRDROP"], ["Free_Claim"]])("%s is bait", (name) => {
    expect(tokenVerdict({ ...listed, claimedName: name, claimedSymbol: "FREE" }).status).toBe("scam");
  });
  it.each([["xU S D C"], ["TheUSD C"]])("%s claims USDC", (name) => {
    expect(tokenVerdict({ ...listed, claimedName: name, claimedSymbol: "X" }).status).toBe("scam");
  });
  it.each([["MUSD Token"], ["Reclaim"], ["Acclaim"]])("%s is not flagged", (name) => {
    expect(tokenVerdict({ ...listed, claimedName: name, claimedSymbol: "OK" }).status).toBe("known");
  });
});

// ---- end to end, through the CoinGecko client ----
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
function cg(listing: (url: string) => ReturnType<typeof reply>, opts: { linked?: boolean; clock?: number } = {}) {
  const asked: string[] = [];
  const f: FetchLike = async (url) => {
    asked.push(url);
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info"))
      return reply(200, { data: { attributes: { address: JUP, name: "Jupiter", symbol: "JUP", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: opts.linked === false ? null : "jupiter-exchange-solana" } } });
    if (url.includes("/coins/solana/contract/")) return listing(url);
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return { asked, client: createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => opts.clock ?? NOW }) };
}
const statusWith = async (c: ReturnType<typeof cg>) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpc(), cg: c.client, now: () => NOW });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens[0]!.status;
};

describe("end to end: the listing lookup", () => {
  it("an exact match is known", async () => {
    expect(await statusWith(cg(() => reply(200, { id: "jupiter-exchange-solana", platforms: { solana: JUP } })))).toBe("known");
  });
  it("a listing whose Solana address differs only in case is not a match", async () => {
    expect(await statusWith(cg(() => reply(200, { id: "x", platforms: { solana: JUP.toLowerCase() } })))).toBe("unknown");
  });
  it("a listing for another chain only is not a match", async () => {
    expect(await statusWith(cg(() => reply(200, { id: "x", platforms: { ethereum: "0xabc" } })))).toBe("unknown");
  });
  it("not listed (404) or CoinGecko down is unknown", async () => {
    expect(await statusWith(cg(() => reply(404, { error: "coin not found" })))).toBe("unknown");
    expect(await statusWith(cg(() => reply(500, {})))).toBe("unknown");
  });
  it("a listing read more than an hour ago is stale, so unknown", async () => {
    expect(await statusWith(cg(() => reply(200, { id: "x", platforms: { solana: JUP } }), { clock: NOW - 3_600_001 }))).toBe("unknown");
  });
  it("a token the token info links to no coin costs no listing call and is unknown", async () => {
    const c = cg(() => reply(200, { id: "x", platforms: { solana: JUP } }), { linked: false });
    expect(await statusWith(c)).toBe("unknown");
    expect(c.asked.some((u) => u.includes("/coins/solana/contract/"))).toBe(false);
  });
});

describe("parseListing", () => {
  // CHANGED (wallet r70): a listing now also carries the coin's name and symbol (null when absent), which the wallet check judges as a source
  it("reads the coin id and only a non-empty Solana address", () => {
    expect(parseListing({ id: "a", name: "Jupiter", symbol: "jup", platforms: { solana: JUP } })).toEqual({ coinId: "a", solanaAddress: JUP, name: "Jupiter", symbol: "jup" });
    expect(parseListing({ id: "a", platforms: { solana: JUP } })).toEqual({ coinId: "a", solanaAddress: JUP, name: null, symbol: null });
    expect(parseListing({ id: "a", platforms: { solana: "" } })).toEqual({ coinId: "a", solanaAddress: null, name: null, symbol: null });
    expect(parseListing({ id: "a", platforms: null })).toEqual({ coinId: "a", solanaAddress: null, name: null, symbol: null });
    expect(parseListing({ id: "a" })).toEqual({ coinId: "a", solanaAddress: null, name: null, symbol: null });
    expect(parseListing(JSON.parse('{"id":"a","platforms":{"__proto__":{"solana":"x"}}}'))).toEqual({ coinId: "a", solanaAddress: null, name: null, symbol: null });
  });
  it("refuses an answer without a coin id", () => {
    expect(() => parseListing({ platforms: { solana: JUP } })).toThrow();
  });
});
