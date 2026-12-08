import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 9. Mocked RPC and fetch only.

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

// Spec: "unknown: ... A token whose name looks like a website gets the neutral caution ... when unlisted".
// The address patterns in verdict.ts start at a regex word boundary, and "_" is a word character, so a
// domain written after an underscore ("free_rewards.xyz") has no boundary and slips past both patterns.
// Domains whose label is not ASCII (an emoji or CJK label, valid in a browser) have no ASCII label at all.
describe("a website-shaped name does not escape the caution when unlisted", () => {
  it.each([["free_rewards.xyz"], ["my_rewards.xyz"], ["rewards.xyz_"], ["💎.xyz"], ["日本.com"]])("%s", (name) => {
    const v = tokenVerdict({ ...base, listing: { state: "none" }, claimedName: name, claimedSymbol: "FREE" });
    expect(v.status).toBe("unknown");
    expect(v.reasons).toContain(CAUTION);
  });
});

// Spec: "scam: a name or symbol that claims to be USDC or USDT (... through look-alike letters ...)".
// U+03F9 and U+03F2 (Greek lunate sigma, the classic look-alike of C) are in the LOOKALIKE table, but
// plain() runs NFKD first and that turns them into Greek sigma, which the table does not hold, so the
// entries are dead and the letter is dropped: "USDϹ" reads as "USD".
describe("a Greek lunate sigma stands in for C in a USDC claim", () => {
  it.each([["USDϹ", "capital"], ["usdϲ", "small"], ["UЅDϹ", "mixed"]])("%s (%s)", (name) => {
    const v = tokenVerdict({ ...base, listing: { state: "none" }, claimedName: name, claimedSymbol: "X" });
    expect(v.status).toBe("scam");
  });
});

// Spec: "The check never throws, and the whole check ends in bounded time" and "An input ... that makes the
// check ... take more than 1 second on one token". LINK and DOTTED start a "[a-z0-9-]+" scan at every regex
// word boundary, and "-" makes a boundary between every two letters, so "a-a-a-..." costs quadratic time.
// A Token-2022 mint can carry a name of any length (only Metaplex is capped at 200 bytes), and the verdict
// reads the whole name.
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const rpcWithName = (name: string): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({ value: filter.programId === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({
        value: keys.map(() =>
          o.encoding === "jsonParsed"
            ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { name, symbol: "LONG" } }] } } } }
            : null,
        ),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const fetchStub: FetchLike = async (url) => {
  if (url.includes("/simple/price")) return reply(200, simplePrice);
  if (url.includes("/info"))
    return reply(200, { data: { attributes: { address: JUP, name: "Plain Coin", symbol: "PLAIN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: null } } });
  return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
};
describe("a very long token name does not stall the check", () => {
  it("60 000 characters of 'a-' take under a second for one token", async () => {
    const client = createCoinGecko({ fetch: fetchStub, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
    const t0 = performance.now();
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpcWithName("a-".repeat(30_000)), cg: client, now: () => NOW });
    const ms = performance.now() - t0;
    expect(r.ok).toBe(true);
    expect(ms).toBeLessThan(1000);
  });
});
