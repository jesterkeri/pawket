import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 7. Mocked RPC and fetch only.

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
  // (setup, changed with the 8 Dec decision: "known" needs CoinGecko's listing for this exact mint)
  listing: { state: "match", coinId: "x" },
};
const statusFor = (name: string, symbol = "X") => tokenVerdict({ ...base, claimedName: name, claimedSymbol: symbol }).status;

// Spec: "claim/airdrop bait ... is flagged as a likely scam" and "Disguises (look-alike letters ... digits)
// must not make a token look safe: either the claim is caught, or the token is at worst unknown".
// The bait test only looks at word starts, and "$" and digits are folded into letters first, so a
// leading "$" or digit hides the word.
describe("bait with a leading symbol or digit is not known", () => {
  it.each([
    ["$CLAIM", "$CLAIM"],
    ["$AIRDROP", "$AIRDROP"],
    ["100Claim", "100Claim"],
    ["FREE-AIRDROP", "FREE-AIRDROP"],
    ["Free_Claim", "Free_Claim"],
  ])("%s", (_l, name) => {
    expect(statusFor(name, "FREE")).not.toBe("known");
  });
});

// Spec: "Disguises (... spacing ...)": a prefix glued to a spaced-out USDC hides it.
describe("spaced-out USDC with a glued prefix is not known", () => {
  it.each([["xU S D C"], ["Circle USD C"], ["TheUSD C"]])("%s", (name) => {
    expect(statusFor(name, "X")).not.toBe("known");
  });
});

// Spec: "A token is known only when the chain's own data shows nobody can mint more or freeze it".
// Token-2022 pausable and permanent delegate let an authority freeze or seize every balance, even with
// mint and freeze authority renounced.
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const cg = () => {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info")) return reply(200, { data: { attributes: { address: JUP, name: "Plain Coin", symbol: "PLAIN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true } } });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => 1_800_000_000_000 });
};
const rpcWith = (extensions: unknown[]): SolanaRpc => {
  const fake = {
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({
        value:
          filter.programId === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
            ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }]
            : [],
      }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null, extensions } } } } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  };
  return fake as unknown as SolanaRpc;
};
describe("Token-2022 powers that act like a freeze", () => {
  it.each([
    ["pausableConfig with an authority", [{ extension: "pausableConfig", state: { authority: OWNER, paused: false } }]],
    ["permanentDelegate set", [{ extension: "permanentDelegate", state: { delegate: OWNER } }]],
  ])("%s is not known", async (_l, extensions) => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpcWith(extensions), cg: cg() });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens[0]!.status).not.toBe("known");
  });
});

// Spec: "an ordinary plain token that can never reach known". A title with a full stop is not a web address.
describe("a title with a full stop can reach known", () => {
  it.each([["Mr. Pepe"], ["Dr. Doge"], ["St. Patrick Coin"]])("%s", (name) => {
    expect(statusFor(name, "OKAY")).toBe("known");
  });
});
