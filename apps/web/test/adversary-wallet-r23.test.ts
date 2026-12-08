import { afterEach, describe, expect, it, vi } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 23.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const OTHER = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Jupiter",
  claimedSymbol: "JUP",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "x", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "none" },
};
const caution = (name: string) => tokenVerdict({ ...base, claimedName: name, claimedSymbol: "SOME" }).reasons.filter((r) => /looks like a website/.test(r));

// ---- 1. a real address whose first label is a title word ----
// Spec: "A name shaped like a web address (a real top-level domain, a scheme, www, t.me, a path) gets one neutral caution
// reason". verdict.ts LABEL refuses any label that is a title followed by a dot ("mr.", "ft.", "rt.", "ms.", "st.", "dr.",
// "gov.", "ceo."), meant for "Mr.Dog". But the same exclusion also fires when what follows the dot is a real top-level
// domain and the whole name is the address: ft.com (Financial Times), rt.com, ms.com, st.com are real websites, and
// "ft.com/x" has a path as well. None gets the caution.
describe("a real address whose first label is also a title word", () => {
  it.each([["Mr.Pepe"], ["Dr. Me"], ["Pepe 1.50"]])("control: the plain name %s gets none", (name) => {
    expect(caution(name)).toHaveLength(0);
  });
  it.each([["pepe.com"], ["www.ft.com"]])("control: %s gets the caution", (name) => {
    expect(caution(name)).toHaveLength(1);
  });
  it.each([["ft.com"], ["rt.com"], ["ms.com"], ["st.com"], ["dr.com"], ["ceo.com"], ["ft.com/markets"]])("%s gets the caution", (name) => {
    expect(caution(name)).toHaveLength(1);
  });
});

// ---- 2. a verified token that says it was skipped ----
// Spec: "Reasons are plain English, true for the token". tokenVerdict returns verified for Tether's mint without reading
// CoinGecko, yet wallet.ts spends a CoinGecko lookup on it (only USDC is exempt) and, when the lookup budget is gone,
// appends "Too many tokens to check them all, so this one was skipped" to the reasons of a verified token. It was not
// skipped: its mint verified it, and the reason is untrue.
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown) => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
afterEach(() => vi.restoreAllMocks());

describe("wallet check: Tether's mint is verified and never skipped", () => {
  it("a verified USDT after the CoinGecko budget is spent carries no 'skipped' reason", async () => {
    let clock = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const mints = [OTHER, USDT];
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
        send({
          value:
            f.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
              ? mints.map((mint) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } }))
              : [],
        }),
      getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
        send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null)) }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const f: FetchLike = async (url) => {
      if (url.includes("/simple/price")) return reply({ "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } });
      clock += 31_000; // each lookup is slow, so the first one spends the whole budget
      if (url.includes("/info")) return reply({ data: { attributes: { address: OTHER, name: "Tok", symbol: "TOK", decimals: 6, mint_authority: "no", freeze_authority: "no", is_honeypot: false, gt_verified: true } } });
      return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
    };
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => clock });
    const r = await checkWallet(USDT, { currency: "NGN", network: "mainnet", rpc, cg });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.data.tokens.find((x) => x.id === USDT)!;
    expect(t.status).toBe("verified");
    expect(t.reasons ?? []).not.toContain("Too many tokens to check them all, so this one was skipped");
  });
});
