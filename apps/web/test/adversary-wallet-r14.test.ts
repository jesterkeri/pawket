import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { tokenVerdict, type VerdictInput } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

// Adversary round 14.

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

// ---- 1. a full-name claim with one letter the look-alike table does not know ----
// Spec: "scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike
// letters, separators or spacing)" and "Disguises (look-alike letters from any script ...) must never make a
// token look safe." and "A honeypot or a USDC/USDT impersonation that loses its scam flag" is a win.
// wildClaim reads an unknown letter as "?" only inside ONE word, and the full name "USD Coin" is two words, so
// "USD Cσin" (Greek sigma for the o, Cyrillic barred ө, Armenian ո for the n) is "USD" + "C?in" and claims nothing:
// unknown, with no scam flag. The ticker form has the same hole when 3 of its 4 letters are unknown to the table
// (more than half), as in the Canadian-syllabics "ᑌᔕᗪᑕ".
describe("a USDC or USDT full name or ticker with look-alikes outside the table is still a scam", () => {
  it.each([["USD Cσin"], ["USD Cөin"], ["USD Coiո"], ["Tether USᗪ"]])("%s as name", (name) => {
    expect(v(name).status).toBe("scam");
  });
  it.each([["USD Cσin"], ["USD Coiո"]])("%s as symbol", (sym) => {
    expect(v("Dollar", sym).status).toBe("scam");
  });
  it.each([["ᑌᔕᗪᑕ"], ["⋃SDC"]])("%s as name", (name) => {
    expect(v(name).status).toBe("scam");
  });
});

// ---- 2. wallet.ts: a mint's extensions in a shape the code cannot read ----
// Spec: "known: ... no unvetted Token-2022 extension". wallet.ts says "An extension the node names in a shape we
// can't read still counts, as one we can't check", and does so for an unreadable ARRAY ENTRY, but when `extensions`
// itself is not an array (an object keyed by extension name, or a string) it is replaced by [], so the token reads as
// a classic one and a listed token with a permanent delegate comes out "known".
const send = <T,>(x: T) => ({ send: async () => x });
const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const rpcWith = (info: Record<string, unknown>): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, filter: { programId: string }) =>
      send({ value: filter.programId === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" ? [{ account: { data: { parsed: { info: { mint: JUP, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info } } } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const listedCg = () => {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(200, simplePrice);
    if (url.includes("/info"))
      return reply(200, { data: { attributes: { address: JUP, name: "Jupiter", symbol: "JUP", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "jupiter-exchange-solana" } } });
    if (url.includes("/coins/solana/contract/")) return reply(200, { id: "jupiter-exchange-solana", platforms: { solana: JUP } });
    return reply(200, { data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
const statusWith = async (extensions: unknown) => {
  const info = { mintAuthority: null, freezeAuthority: null, extensions };
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: rpcWith(info), cg: listedCg(), now: () => NOW });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens[0]!.status;
};
describe("a mint whose extensions the code cannot read is never known", () => {
  it("control: a classic mint with no extensions is known", async () => {
    expect(await statusWith(undefined)).toBe("known");
  });
  it("extensions as an object keyed by name", async () => {
    expect(await statusWith({ permanentDelegate: { delegate: "11111111111111111111111111111111" } })).not.toBe("known");
  });
  it("extensions as a string", async () => {
    expect(await statusWith("permanentDelegate")).not.toBe("known");
  });
});

// ---- 3. verdict.ts: a plain name with a title before the dot ----
// Spec: "A plain name that is not an address gets no website caution, e.g. 'Mr.Pepe', 'Pepe 1.50', 'Dr. Me'."
// LABEL excludes the titles mr, mrs, ms, dr, st, jr, sr, prof, so "Mr.Me" and "Dr.Me" get no caution. Other
// titles written the same way ("Capt.Fox", "Rev.Dog", "Mx.Me") are read as a label plus a real ending (.fox, .dog, .me)
// and get the website caution, although they are names exactly as "Mr.Me" is.
describe("a title before a dot is a name, not an address", () => {
  it.each([["Mr.Me"], ["Dr.Me"]])("control %s", (name) => {
    expect(v(name).reasons).not.toContain(CAUTION);
  });
  it.each([["Capt.Fox"], ["Rev.Dog"], ["Mx.Me"]])("%s", (name) => {
    expect(v(name).reasons).not.toContain(CAUTION);
  });
});
