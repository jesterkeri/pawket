import { afterEach, describe, expect, it, vi } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 29, against cede118. Spec (AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or
// USDT (by ticker or full name, through look-alike letters from any script, accents, invisible characters, fullwidth forms,
// separators, spacing or right-to-left tricks), or that tells the holder to claim something or announces an airdrop, whatever
// the listing says. A disguise that keeps such a token from being a scam is P0." and "Any disguised token shown as known is P0."

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
// A listed, liquid, renounced token: only its name can stop "known" or make it a scam.
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "Jupiter", claimedSymbol: "JUP", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "match", coinId: "jupiter-exchange-solana" },
};
const asName = (claimedName: string) => tokenVerdict({ ...base, claimedName }).status;
const asSymbol = (claimedSymbol: string) => tokenVerdict({ ...base, claimedSymbol }).status;

// ---- 1. a sign that is a letter in one reading and a separator in the others ----
// verdict.ts reads a name three ways (words, letterWords, signWords): every sign and digit as the letter it imitates, ASCII
// signs and digits as separators, or every sign as a separator. A claim at the START of a word ("claim" is only bait at a word's
// start, so that "Reclaim" stays a word) needs one single reading to give it a start, but "$Cl4im" needs "4" as a letter (a)
// and "$" as a separator (b, c): no reading does both, so the "$" is read as the S of "SCIAIM" in (a), and the "4" is a
// separator in (b) and (c). "$CLAIM" and "Cl4im" alone are scams; put the two together and the verdict is "known".
// The same mixing hides a ticker spelled out letter by letter when a letter-like sign follows ("U S D 7!"): words reads the
// last word as "TI", letterWords reads "7" as a separator, and "USDT!" is not spelled.
// Controls: the same names with only one of the two disguises are scams.
describe("a claim disguised with a prefix sign and a look-alike digit or sign", () => {
  it.each([["$Claim"], ["$CLAIM"], ["Cl4im"], ["1Claim"], ["10Claim"], ["#Cl4im"]])("control: %s is a scam", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it.each([["$Cl4im"], ["1Cl4im"], ["10Cl4im"], ["$Cl@im"], ["$C1aim"], ["7Cl4im"]])("%s tells you to claim: a scam, not known", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it("as a symbol", () => expect(asSymbol("$Cl4im")).toBe("scam"));
  it("control: U S D T! is a USDT claim", () => expect(asName("U S D T!")).toBe("scam"));
  it("U S D 7! (7 drawn as T) is a USDT claim", () => expect(asName("U S D 7!")).toBe("scam"));
});

// ---- 2. an Arabic or Hebrew letter that the table reads as I or L, in front of CLAIM ----
// Same cause: "claim" counts only at a word's start, and confusables.ts reads ا (U+0627 ARABIC LETTER ALEF) as L, and ו
// (U+05D5 HEBREW LETTER VAV) as L, so "اCLAIM" folds to the one word "ICIAIM", which does not start with CLAIM. The name draws as
// the letters are typed. UAX #9, left-to-right paragraph: P2 and P3 find C, the first strong letter, so the paragraph level is 0.
// ALEF is AL: W3 makes it R, I1 raises it from level 0 to 1. C L A I M are L at level 0. No neutral, no number. L2 reverses runs
// at level 1 or higher: the run is the single ALEF, so nothing moves. The screen shows ALEF then CLAIM, left to right
// (libfribidi, left-to-right paragraph: "اCLAIM"). Any other Arabic letter in front ("بCLAIM", "لCLAIM", "نCLAIM") makes the name a scam.
// Controls: the same name with a space after the letter, and with other Arabic letters.
describe("CLAIM right after an Arabic or Hebrew letter the table reads as I or L", () => {
  it.each([["بCLAIM"], ["لCLAIM"], ["نCLAIM"], ["ا CLAIM"]])("control: %s is a scam", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it.each([["اCLAIM"], ["וCLAIM"], ["اClaim your tokens"], ["ﺍCLAIM"]])("%s tells you to claim: a scam", (name) => {
    expect(asName(name)).toBe("scam");
  });
  it("as a symbol", () => expect(asSymbol("اCLAIM")).toBe("scam"));
});

// ---- 3. a claim in the middle of a name of a few thousand characters ----
// Spec: "a warm verdict takes under 100 ms per token for names up to a few thousand characters" and the scam rule above.
// clipName keeps only the first and last characters of a name over the read-whole limit (256 since 12 Dec; 4096 when written), so a USDC claim, or bait, between them is never
// read and the verdict is "unknown" (too long), not "scam". Token-2022 metadata has no length cap (wallet.ts shows 60 and
// reads the whole name). Measured: a 5000-character name takes 2 to 3 ms (best of 3, warm), so reading it whole is cheap.
// Controls: the same words at the end of the same-length name, and in the middle of a 1200-character name, are scams.
describe("a claim between the first and last 2048 characters of a 4100-character name", () => {
  const pad = (n: number) => "a".repeat(n);
  it.each([["USDC"], ["Claim"], ["Airdrop"]])("control: %s at the end of a 4100-character name is a scam", (w) => {
    expect(asName(`${pad(4100)} ${w}`)).toBe("scam");
  });
  it.each([["USDC"], ["Claim"], ["Airdrop"]])("control: %s in the middle of a 1200-character name is a scam", (w) => {
    expect(asName(`${pad(600)} ${w} ${pad(600)}`)).toBe("scam");
  });
  it.each([["USDC"], ["USD Coin"], ["Claim"], ["Airdrop"]])("%s in the middle of a 4106-character name is a scam", (w) => {
    const name = `${pad(2048)} ${w} ${pad(2048)}`;
    expect(name.length).toBeGreaterThan(4096);
    expect(name.length).toBeLessThan(4200);
    expect(asName(name)).toBe("scam");
  });
  it("in a symbol", () => {
    expect(asSymbol(`${pad(2048)} USDC ${pad(2048)}`)).toBe("scam");
  });
});

// ---- 4. the reason for a token skipped because the time budget ran out ----
// Spec: "Reasons are plain English, true for the token". wallet.ts stops asking CoinGecko after COINGECKO_BUDGET_MS and marks the
// rest "skipped"; verdict.ts words that "Too many tokens to check them all, so this one was skipped". A wallet of two tokens with a
// slow CoinGecko gets that reason though it holds two tokens (the lookup cap is 25). (wallet-budget.test.ts asserts the same
// text for this very case; it would change with the fix.)
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINTS = [JUP, "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3"];
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown) => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
afterEach(() => vi.restoreAllMocks());
describe("a token skipped only because CoinGecko was slow", () => {
  it("is not said to be one of too many tokens in a two-token wallet", async () => {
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
    const f: FetchLike = async (url) => {
      if (url.includes("/simple/price")) return reply({ "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } });
      clock += 31_000; // each lookup is slow
      if (url.includes("/info")) return reply({ data: { attributes: { address: JUP, name: "Tok", symbol: "TOK", decimals: 6, mint_authority: "no", freeze_authority: "no", is_honeypot: false, gt_verified: true } } });
      return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
    };
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => clock });
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc, cg });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens).toHaveLength(2);
    const second = r.data.tokens.find((t) => t.id === MINTS[1]);
    expect(second?.status).toBe("unknown");
    expect(second?.reasons?.join(" ")).not.toMatch(/Too many tokens/);
  });
});
