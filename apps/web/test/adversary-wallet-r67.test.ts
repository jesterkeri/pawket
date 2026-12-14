// Adversary wallet round 67, against 1e1f523.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules, and the task brief): a token is "known" only when everything
// the check reads about it is well formed, belongs to that mint and passes; one bad token or account never hides or
// breaks the others; the page's words are true. AGENTS.md: "Every source of a name and symbol is read: Token-2022's own
// metadata, the account its metadata pointer names ..., Metaplex and CoinGecko."
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { metadataEntry } from "./helpers/token-metadata";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
// mainnet, listed on CoinGecko under any mint asked about, with $250,000 of liquidity: only what the chain says can hold it back
const listedCg = () => {
  const f: FetchLike = async (url) => {
    const mint = /tokens\/([^/]+)\//.exec(url)?.[1] ?? /contract\/([^/?]+)/.exec(url)?.[1] ?? MINT;
    if (url.includes("/simple/price")) return reply(simplePrice);
    if (url.includes("/info")) return reply({ data: { attributes: { address: mint, name: "Plain", symbol: "PLN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "plain-coin" } } });
    if (url.includes("/coins/solana/contract/")) return reply({ id: "plain-coin", platforms: { solana: mint } });
    return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
const renounced = { mintAuthority: null, freezeAuthority: null };
const account = (mint: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } });
type Opts = {
  infoOf?: (mint: string) => unknown;
  /** raw bytes of the accounts a pointer may name */
  pointed?: Record<string, Buffer>;
  /** what the node answers for a Metaplex metadata address (a whole-account base64 read of an address not pointed at) */
  metaplex?: unknown;
};
const node = (o: Opts): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenz") ? [account(MINT)] : [] }),
    getMultipleAccounts: (keys: string[], opt: { encoding: string; dataSlice?: { offset: number; length: number } }) =>
      send({
        value: keys.map((k) => {
          if (opt.encoding === "jsonParsed") return { data: { parsed: { info: o.infoOf ? o.infoOf(k) : renounced } } };
          const raw = o.pointed?.[k];
          if (raw) {
            const part = opt.dataSlice ? raw.subarray(opt.dataSlice.offset, opt.dataSlice.offset + opt.dataSlice.length) : raw;
            return { data: [part.toString("base64"), "base64"] };
          }
          return opt.dataSlice ? null : (o.metaplex ?? null);
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const tokenOf = async (o: Opts) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node(o), cg: listedCg(), now: () => NOW });
  expect(r.ok).toBe(true);
  if (!r.ok) throw new Error("check failed");
  return r.data.tokens.find((t) => t.id === MINT)!;
};
const ptr = (metadataAddress: unknown) => ({ extension: "metadataPointer", state: { authority: null, metadataAddress } });

describe("an account at a token's Metaplex address that is not Metaplex's is not a metadata record", () => {
  it("control: a listed classic token with no account at its Metaplex address is known", async () => {
    expect((await tokenOf({})).status).toBe("known");
  });
  it("someone sends lamports to the token's Metaplex metadata address (a system account, no data): the token is still known", async () => {
    // Anyone can fund any address. A rent-exempt transfer to the (off-curve) Metaplex PDA of a token that has no Metaplex
    // metadata (a Token-2022 token with its own metadata, say) makes a system-owned account with empty data there.
    // It is no metadata record, so it must not make the token's name "unreadable" for every wallet that holds it.
    const t = await tokenOf({ metaplex: { executable: false, lamports: 890880, owner: SYSTEM_PROGRAM, rentEpoch: 0, space: 0, data: ["", "base64"] } });
    expect(t.reasons ?? []).toEqual([]);
    expect(t.status).toBe("known");
  });
});

describe("every entry for this mint in a pointed account is judged", () => {
  it("control: one entry naming it USDC is a scam", async () => {
    const t = await tokenOf({ infoOf: () => ({ ...renounced, extensions: [ptr(POINTED)] }), pointed: { [POINTED]: metadataEntry(MINT, "USDC", "USDC") } });
    expect(t.status).toBe("scam");
  });
  it("a plain entry for this mint, then a second entry for it naming it USDC: not known", async () => {
    const t = await tokenOf({
      infoOf: () => ({ ...renounced, extensions: [ptr(POINTED)] }),
      pointed: { [POINTED]: Buffer.concat([metadataEntry(MINT, "Plain", "PLN"), metadataEntry(MINT, "USDC", "USDC")]) },
    });
    expect(t.status).not.toBe("known");
  });
});

describe("a reason is true for the token (AGENTS.md: 'Reasons are plain English, true for the token')", () => {
  const MOVE = "Its issuer can move or burn the tokens in your wallet";
  it("control: a permanent delegate that is set says the issuer can move or burn the tokens", async () => {
    const t = await tokenOf({ infoOf: () => ({ ...renounced, extensions: [{ extension: "permanentDelegate", state: { delegate: OWNER } }] }) });
    expect(t.status).toBe("unknown");
    expect(t.reasons).toContain(MOVE);
  });
  it("a permanent delegate that was set to none (SetAuthority PermanentDelegate, no new authority) does not say anyone can move or burn the tokens", async () => {
    // r58 did the same for a pause authority set to none; wallet.ts keeps only the extension's NAME for every other extension
    const t = await tokenOf({ infoOf: () => ({ ...renounced, extensions: [{ extension: "permanentDelegate", state: { delegate: null } }] }) });
    expect(t.reasons ?? []).not.toContain(MOVE);
  });
});
