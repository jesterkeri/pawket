import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 13.

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const CAUTION = "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.";

const base: VerdictInput = {
  mint: JUP,
  network: "mainnet",
  claimedName: "Jupiter",
  claimedSymbol: "JUP",
  mintAuthority: null,
  freezeAuthority: null,
  coingecko: { state: "data", coinId: "jupiter-exchange-solana", isHoneypot: false, gtVerified: true, liquidityUsd: 250_000 },
  listing: { state: "none" },
};
const v = (claimedName: string, claimedSymbol = "SOME", over: Partial<VerdictInput> = {}) =>
  tokenVerdict({ ...base, claimedName, claimedSymbol, ...over });

// ---- 1. wallet.ts: every name the chain and CoinGecko give must be read ----
// Spec: "Any name with characters outside plain ASCII can never be known." and
// "scam: a name or symbol that claims to be USDC or USDT ... whatever the listing says."
// verdict.ts says "wallet.ts joins at most three sources' names" and clips to the first MAX_SOURCES (4) lines.
// wallet.ts pushes one name per tokenMetadata extension the node lists, so four of them push CoinGecko's own name to
// line 5, which tokenVerdict never reads: a Cyrillic look-alike name (or a USDC claim) there is invisible, and a
// listed token with clean controls comes out "known".
const send = <T,>(x: T) => ({ send: async () => x });
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const rpcWith4Metadata = (): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({ value: filter.programId === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({
        value: keys.map(() =>
          o.encoding === "jsonParsed"
            ? {
                data: {
                  parsed: {
                    info: {
                      mintAuthority: null,
                      freezeAuthority: null,
                      extensions: Array.from({ length: 4 }, () => ({ extension: "tokenMetadata", state: { name: "Jupiter", symbol: "JUP" } })),
                    },
                  },
                },
              }
            : null,
        ),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
function cgNamed(cgName: string) {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info"))
      return reply(200, { data: { attributes: { address: JUP, name: cgName, symbol: "JUP", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "jupiter-exchange-solana" } } });
    if (url.includes("/coins/solana/contract/")) return reply(200, { id: "jupiter-exchange-solana", platforms: { solana: JUP } });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
}
const statusOf = async (cgName: string) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpcWith4Metadata(), cg: cgNamed(cgName), now: () => NOW });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens[0]!.status;
};
describe("a name given by the fifth source is still read", () => {
  it("a look-alike name from CoinGecko, after four chain names, is never known", async () => {
    expect(await statusOf("Jupitеr")).not.toBe("known");
  });
  it("a USDC claim from CoinGecko, after four chain names, is a scam", async () => {
    expect(await statusOf("USD Coin")).toBe("scam");
  });
});

// ---- 2. verdict.ts: look-alike letters and signs that the table does not know ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike
// letters, separators or spacing)" and "Disguises (look-alike letters from any script ...) must never make a
// token look safe." ₵ (cedi sign) is drawn as a C, like the ¢ and ₮ the table already has, and wildClaim only
// counts \p{L}, so it contributes nothing and "USD" alone is not a claim. Letters outside the table (barred u,
// hooked s, tailed d, Coptic tau) leave more than half of the word as "?", which the wildcard refuses.
describe("a ticker drawn with look-alikes outside the table is still a claim", () => {
  it.each([["USD₵"], ["USD₸"]])("%s as name", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["USD₵"], ["USD₸"]])("%s as symbol", (sym) => {
    expect(v("Dollar", sym).status).toBe("scam");
  });
  it.each([["ʉʂɖƈ"], ["ʉʂɖⲦ"]])("%s as name", (name) => {
    expect(v(name).status).toBe("scam");
  });
});

// ---- 3. verdict.ts: the website scan cut is measured after folding ----
// Spec: "A token whose name looks like a website gets the neutral caution ... when unlisted" and
// "A website-shaped name that escapes the caution when unlisted" is a win.
// The scan keeps the first 256 characters of the FOLDED text, but "name is unusually long" is judged on the raw
// length. 90 ligatures (raw length 97, under the 256 limit) fold to 270 characters, so the domain at the end falls
// off the scan: no caution, and no "unusually long" reason either.
describe("a website after letters that fold longer is still cautioned", () => {
  it("ligatures then a domain, unlisted", () => {
    const r = v(`${"ﬃ".repeat(90)}sol.com`, "TKN");
    expect(r.reasons).toContain(CAUTION);
  });
});
