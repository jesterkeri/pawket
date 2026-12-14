// Adversary wallet round 69, against 49b3a93.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Reasons are plain English, true for the token". A reason
// that says "No CoinGecko listing for this exact token" is untrue when CoinGecko does list the coin under this exact mint.
// wallet.ts asks for the listing only when the on-chain token info links a coin (view.coinId !== null), so a token whose
// info has no coin id never has its listing read, yet the verdict reports "No CoinGecko listing".
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const account = (mint: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } });

describe("a reason is true for the token (AGENTS.md: 'Reasons are plain English, true for the token')", () => {
  it("CoinGecko lists the coin under this exact mint, but its token info carries no coin id: the verdict does not say 'No CoinGecko listing'", async () => {
    const asked: string[] = [];
    const f: FetchLike = async (url) => {
      asked.push(url);
      if (url.includes("/simple/price")) return reply(simplePrice);
      if (url.includes("/info")) {
        // the token info exists and is clean, but links no coin
        return reply({ data: { attributes: { address: MINT, name: "Plain", symbol: "PLN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: null } } });
      }
      // the coin list says: this coin is listed, and its Solana address is exactly this mint
      if (url.includes("/coins/solana/contract/")) return reply({ id: "plain-coin", platforms: { solana: MINT } });
      return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
    };
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, fl: { programId: string }) => send({ value: fl.programId.startsWith("Tokenkeg") ? [account(MINT)] : [] }),
      getMultipleAccounts: (keys: string[], o: { encoding: string }) =>
        send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null)) }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc, cg, now: () => NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.data.tokens.find((x) => x.id === MINT)!;
    // whichever way it is fixed (ask the listing anyway, then it is known; or word the reason as unchecked), the token is
    // either known or carries no claim that CoinGecko has no listing for it
    const claimsNoListing = (t.reasons ?? []).includes("No CoinGecko listing for this exact token");
    expect(t.status === "known" || !claimsNoListing, `status ${t.status}, reasons ${JSON.stringify(t.reasons)}; listing endpoint asked: ${asked.some((u) => u.includes("/coins/solana/contract/"))}`).toBe(true);
  });
});
