import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";

// Adversary round 26. Spec for all three (AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or
// USDT (... through ... right-to-left tricks) ... A disguise that keeps such a token from being a scam is P0." and the
// brief: "a name is read as the Unicode bidi algorithm, UAX #9, draws it". Each name below draws a USDC claim in a
// left-to-right line (the first strong letter is Latin, so the paragraph level is 0, P2 and P3), checked by hand and, for
// the record, for cases 1 and 2, against libfribidi (fribidi_log2vis with a left-to-right paragraph: the visual strings
// quoted below). Case 3 is derived by hand from P1 and X8 only.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const base: VerdictInput = {
  mint: JUP, network: "mainnet", claimedName: "x", claimedSymbol: "X", mintAuthority: null, freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 }, listing: { state: "none" },
};
const asName = (name: string) => tokenVerdict({ ...base, claimedName: name }).status;
const asSymbol = (symbol: string) => tokenVerdict({ ...base, claimedSymbol: symbol }).status;

// ---- 1. an isolate inside an embedding keeps its own level, and the isolate mark is a character that splits runs ----
// Name "U" RLE "DC" LRI "S" PDI PDF (U+202B, U+2066, U+2069, U+202C). UAX #9, paragraph level 0:
//   U            L, level 0.
//   RLE (X2)     next odd level: 1. Removed from the text by X9 (it draws nothing).
//   D, C         L at embedding level 1; I2: a left-to-right letter at an odd level goes up one: level 2.
//   LRI (X5a)    the isolate initiator itself takes the current embedding level, 1, then opens an even level, 2.
//   S            L inside the isolate at level 2; I1: even level, L stays: level 2.
//   PDI (X6a)    closes the isolate and takes level 1. PDF (X7) closes the RLE; X9 removes it.
//   L1           the PDI is a trailing isolate formatting character: reset to the paragraph level, 0.
// Levels in logical order: U0 D2 C2 LRI1 S2 PDI0.
// L2, highest level 2 down to the lowest odd level 1:
//   level 2: reverse each run at level 2 or more: [D C] becomes [C D]; [S] stays. Text: U C D LRI S PDI.
//   level 1: reverse each run at level 1 or more: [C D LRI S] (levels 2 2 1 2) becomes [S LRI D C]. Text: U S LRI D C PDI.
// The screen draws U S D C = "USDC" (libfribidi: levels [0,0,2,2,1,2,0,0], visual "USDC").
// verdict.ts `drawn` drops the LRI and the PDI instead of keeping them as characters, so D C and S sit in one run at level
// 2 with nothing at level 1 between them, no level-1 reversal happens, and it draws "UDCS". No reading shows USDC.
describe("an isolate inside an embedding (UAX #9 X5a, X6a, L2)", () => {
  const drawsUsdc = "U‫DC⁦S⁩‬";
  it("a name that draws USDC is a scam", () => expect(asName(drawsUsdc)).toBe("scam"));
  it("a symbol that draws USDC is a scam", () => expect(asSymbol(drawsUsdc)).toBe("scam"));
  it("control: an override alone is read (RLO makes C D right-to-left at level 1, reversed once)", () => {
    expect(asName("US‮CD")).toBe("scam");
  });
});

// ---- 2. L1: trailing whitespace goes back to the paragraph level ----
// Name "wUS" RLO "CD" space PDF (U+202E, U+202C). UAX #9, paragraph level 0:
//   w, U, S      L, level 0.
//   RLO (X4)     next odd level 1, override right-to-left. Removed by X9.
//   C, D, space  forced to R by the override (X6): level 1 (an R at an odd level stays).
//   PDF (X7)     ends the override; removed by X9, so the space is the last character of the line.
//   L1           "any sequence of whitespace characters ... at the end of the line" is reset to the paragraph level: space 0.
// Levels: w0 U0 S0 C1 D1 space0. L2: level 1, reverse [C D] into [D C]. The screen draws "wUSDC " (libfribidi: levels
// [0,0,0,0,1,1,0,0], visual "wUSDC "). "wUSDC" is one word that holds USDC, like "USDC_v2".
// verdict.ts `drawn` has no L1: the space is reversed with C and D, so it draws "wUS DC", two words, and no reading
// shows "wUSDC". The PDF (not whitespace) is last, so String.trim in wallet.ts `clean` leaves the space where it is.
describe("trailing whitespace is reset by L1", () => {
  const drawsUsdc = "wUS‮CD ‬";
  it("a name that draws wUSDC is a scam", () => expect(asName(drawsUsdc)).toBe("scam"));
  it("a symbol that draws wUSDC is a scam", () => expect(asSymbol(drawsUsdc)).toBe("scam"));
  it("control: the same with no trailing space is a scam", () => expect(asName("wUS‮CD‬")).toBe("scam"));
});

// ---- 3. a paragraph separator ends every embedding and override (UAX #9 P1, X8) ----
// Name "US" RLO "CD" U+2029 "X". U+2029 PARAGRAPH SEPARATOR has bidi class B. P1 splits the text into paragraphs and keeps
// the separator with the one before it: paragraph 1 is "US" RLO "CD" U+2029, paragraph 2 is "X". X8: "All explicit directional
// embeddings, overrides and isolates are completely terminated at the end of each paragraph", so the override does not reach
// the X. Paragraph 1 (level 0): U S L at 0; C D forced R at level 1; U+2029 at level 0 (L1). L2 reverses [C D] into [D C].
// The screen draws "USDC" then the separator then "X": the claim is intact, and the separator is whitespace to every reader.
// verdict.ts `drawn` ends a line only at "\n", so the override runs on over U+2029 into the X and it draws "US" "X" U+2029 "DC":
// "USX DC". No reading shows USDC. wallet.ts `clean` drops only U+0000 to U+001F and U+007F, so U+2029 and U+0085 (also class B)
// reach the verdict from a chain name.
describe("a paragraph separator ends the override (UAX #9 P1, X8)", () => {
  it.each([["2029", " "], ["0085", "\u0085"]])("a name drawing USDC before U+%s is a scam", (_code, sep) => expect(asName(`US‮CD${sep}X`)).toBe("scam"));
  it("a symbol drawing USDC before U+2029 is a scam", () => expect(asSymbol("US‮CD X")).toBe("scam"));
  it("control: a line feed already ends it", () => expect(asName("US‮CD\nX")).toBe("scam"));

  const send = <T,>(v: T) => ({ send: async () => v });
  const reply = (body: unknown) => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
  it("through checkWallet, a Token-2022 name is not shown as anything but a scam", async () => {
    const name = "US‮CD X";
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
        send({ value: f.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
      getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
        send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { name, symbol: "FAKE" } }] } } } } : null)) }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const f: FetchLike = async () => reply({ "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } });
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => 1_800_000_000_000 });
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc, cg });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens[0]?.status).toBe("scam");
  });
});
