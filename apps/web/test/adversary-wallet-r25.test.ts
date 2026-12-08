import { afterEach, describe, expect, it, vi } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 25.

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINTS = ["JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3"];
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown) => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });

afterEach(() => vi.restoreAllMocks());

// ---- 1. a skipped token is told CoinGecko could not be reached ----
// Spec (AGENTS.md): "Reasons are plain English, true for the token". Spec win condition: "checkWallet giving a status or
// reason its inputs do not support". wallet.ts skips the CoinGecko lookup once the budget is spent and hands the verdict
// `{ state: "no-data", why: "error" }`, whose reason is "We couldn’t reach CoinGecko, so this token is unchecked". CoinGecko
// was never asked for this token, so that reason is false; the honest reason is only the "skipped" one.
describe("a token skipped for the CoinGecko budget", () => {
  it("is not told that CoinGecko could not be reached, because CoinGecko was never asked", async () => {
    let clock = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
        send({
          value: f.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            ? MINTS.map((mint) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } }))
            : [],
        }),
      getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
        send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null)) }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const asked: string[] = [];
    const f: FetchLike = async (url) => {
      if (url.includes("/simple/price")) return reply({ "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } });
      const mint = MINTS.find((m) => url.includes(m))!;
      asked.push(mint);
      clock += 31_000;
      if (url.includes("/info")) return reply({ data: { attributes: { address: mint, name: "Tok", symbol: "TOK", decimals: 6, mint_authority: "no", freeze_authority: "no", is_honeypot: false, gt_verified: true } } });
      return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
    };
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => clock });
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc, cg });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(asked).not.toContain(MINTS[1]);
    const second = r.data.tokens.find((t) => t.id === MINTS[1]);
    // ASSERTION CHANGED (adversary wallet r29): this wallet holds two tokens, so "too many tokens" was untrue; the time
    // budget, not the count, stopped the lookups, and the reason now says so.
    expect(second?.reasons).toContain("CoinGecko was slow to answer, so we stopped before checking this one");
    expect(second?.reasons?.join(" ")).not.toMatch(/couldn’t reach CoinGecko/);
  });
});

// ---- 2. a run of digits inside a right-to-left embedding is reversed, so a drawn claim is not read ----
// Spec (AGENTS.md): "Scam: a name or symbol that ... tells the holder to claim something ... (through look-alike letters from
// any script, accents, invisible characters, fullwidth forms, separators, spacing or right-to-left tricks) ... A disguise
// that keeps such a token from being a scam is P0." "C1aim" and "CL41M" read 4 as A and 1 as I, so "CL41M" is bait.
// verdict.ts `drawn` says "Numbers are read as neutrals, an approximation": a neutral takes its embedding level (1), so it is
// reversed with the whole run and a two-digit run "41" is drawn "14". UAX 9 gives European numbers (EN) their own level (I2:
// at an odd level, EN goes up one level to 2), where they keep their order. Worked by hand, UAX 9 W7 and I2, L2:
//   logical  RLE  M  RLM  4 1  RLM  C L  PDF      (RLE U+202B, RLM U+200F, PDF U+202C)
//   levels        2  1    2 2  1    2 2           (M, C, L are L; 4 1 are EN, not preceded by L, so stay EN; RLM is R)
//   L2 at level 2 reverses each run: M | 1 4 | L C, then at level 1 reverses the whole: C L 4 1 M
// The screen draws CL41M. `drawn` reads the digits as neutrals and draws CL14M ("CLIAM"), and no other reading matches
// either, so the token is "unknown". (The mirror image "M\u200f14\u200fCL" draws CL14M on screen but is flagged scam.)
// The reference bidi implementation (bidi-js) could not be run offline; the derivation above is the UAX 9 rules applied by hand.
const base: VerdictInput = {
  mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  network: "mainnet",
  claimedName: "Jupiter",
  claimedSymbol: "JUP",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "none" },
};
const verdict = (name: string, symbol = "SOME") => tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol });

describe("a digit run inside a right-to-left embedding", () => {
  it.each([["CL41M"], ["Cl\u0430im"]])("control: plain %j is scam", (name) => {
    expect(verdict(name).status).toBe("scam");
  });
  it.each([["\u202bM\u200f41\u200fCL\u202c"], ["\u2067M\u200f41\u200fCL\u2069"]])("%j is drawn CL41M, a claim", (name) => {
    expect(verdict(name).status).toBe("scam");
    expect(verdict("SOME", name).status).toBe("scam");
  });
});

// ---- 3. an extension named like an Object property becomes a function in the reasons ----
// Spec (AGENTS.md): "Reasons are plain English" and "tokenVerdict ... never throw on hostile data". EXTENSION_REASON is a plain
// object, so EXTENSION_REASON["constructor"] is the Object function, not a string, and it is pushed into `reasons`.
// (A real node names only extensions it knows, so this needs a hostile or buggy RPC answer: wallet.ts passes the name through.)
describe("hostile extension names", () => {
  it.each([["constructor"], ["toString"], ["hasOwnProperty"]])("%s gives only string reasons", (ext) => {
    const v = tokenVerdict({ ...base, extensions: [ext] });
    expect(v.reasons.every((r) => typeof r === "string")).toBe(true);
    expect(v.reasons).toContain("It has extra built-in rules we can’t check");
  });
});
