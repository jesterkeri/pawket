// Adversary wallet round 70, against f9c5fc0.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressDecoder, getAddressEncoder, address as toAddress } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const NOW = 1_800_000_000_000;
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const enc = getAddressEncoder();
const dec = getAddressDecoder();

/** n distinct valid addresses, made from the repo's own address codec */
const mintN = (n: number) => {
  const b = new Uint8Array(32);
  b[0] = 7;
  b[30] = n >> 8;
  b[31] = n & 255;
  return dec.decode(b);
};
/** a token account as the SPL layout writes it (mint 0..32, owner 32..64, amount 64..72, state at 108) */
const rawTokenAccount = (mint: string, amount: bigint) => {
  const b = Buffer.alloc(165);
  Buffer.from(enc.encode(toAddress(mint)) as Uint8Array).copy(b, 0);
  Buffer.from(enc.encode(toAddress(OWNER)) as Uint8Array).copy(b, 32);
  b.writeBigUInt64LE(amount, 64);
  b[108] = 1;
  return b;
};

describe("a wallet with many token accounts the node sends as raw bytes", () => {
  for (const n of [100, 150]) it(`${n} raw-byte holdings: the check still answers, every holding shown (a real node refuses more than 100 keys in one getMultipleAccounts)`, async () => {
    const mints = Array.from({ length: n }, (_, i) => mintN(i + 1));
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
        send({ value: f.programId.startsWith("Tokenkeg") ? mints.map((m) => ({ account: { data: [rawTokenAccount(m, 5_000_000n).toString("base64"), "base64"] } })) : [] }),
      getMultipleAccounts: (keys: string[], o: { encoding: string; dataSlice?: { offset: number; length: number } }) => {
        // what Solana nodes do: at most 100 addresses a call
        if (keys.length > 100) return { send: async () => { throw new Error("Too many inputs provided; max 100"); } };
        return send({
          value: keys.map((k) => {
            if (o.dataSlice) return { data: [Buffer.from([6]).toString("base64"), "base64"] }; // decimals byte of the mint
            return o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null;
          }),
        });
      },
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const cg = createCoinGecko({ fetch: (async () => reply(simplePrice)) as FetchLike, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc, cg, now: () => NOW });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens.length).toBe(n);
  });
});

const account = (mint: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } });
const cleanChainNode = () =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenkeg") ? [account(MINT)] : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const cgWith = (info: { name: string; symbol: string }, listing: Record<string, unknown>) => {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(simplePrice);
    if (url.includes("/info")) return reply({ data: { attributes: { address: MINT, ...info, decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "plain-coin" } } });
    if (url.includes("/coins/solana/contract/")) return reply(listing);
    return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
const tokenOf = async (cg: ReturnType<typeof cgWith>) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: cleanChainNode(), cg, now: () => NOW });
  if (!r.ok) throw new Error("check failed");
  return r.data.tokens.find((t) => t.id === MINT)!;
};

describe("CoinGecko's listing is a source of a name too (AGENTS.md: 'Every source of a name and symbol is read ... Metaplex and CoinGecko')", () => {
  it("control: a plain token info and a plain listing: known", async () => {
    expect((await tokenOf(cgWith({ name: "Plain", symbol: "PLN" }, { id: "plain-coin", name: "Plain", symbol: "pln", platforms: { solana: MINT } }))).status).toBe("known");
  });
  it("the listing calls the coin USD Coin / usdc under this exact mint: scam, never known", async () => {
    const t = await tokenOf(cgWith({ name: "Plain", symbol: "PLN" }, { id: "plain-coin", name: "USD Coin", symbol: "usdc", platforms: { solana: MINT } }));
    expect(t.status).toBe("scam");
  });
  it("the listing's coin name tells the holder to claim an airdrop: scam, never known", async () => {
    const t = await tokenOf(cgWith({ name: "Plain", symbol: "PLN" }, { id: "plain-coin", name: "Claim Airdrop", symbol: "plain", platforms: { solana: MINT } }));
    expect(t.status).toBe("scam");
  });
});

// A Metaplex metadata account as the verdict reads it: 65 bytes of header, then length-prefixed name and symbol.
const u32 = (n: number) => {
  const l = Buffer.alloc(4);
  l.writeUInt32LE(n);
  return l;
};
const lp = (s: string) => Buffer.concat([u32(Buffer.byteLength(s)), Buffer.from(s)]);
const metaplexRecord = (name: string, symbol: string) => Buffer.concat([Buffer.alloc(65), lp(name), lp(symbol), lp("")]);
const METAPLEX = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";

describe("the name the page shows is the name the verdict is about (AGENTS.md: 'Reasons are plain English, true for the token')", () => {
  it("Token-2022 metadata says Plain Coin / PLN, Metaplex says USDC / USDC: scam, and the name and symbol shown with it carry the claim", async () => {
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenz") ? [account(MINT)] : [] }),
      getMultipleAccounts: (keys: string[], o: { encoding: string }) =>
        send({
          value: keys.map(() =>
            o.encoding === "jsonParsed"
              ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { name: "Plain Coin", symbol: "PLN", mint: MINT } }] } } } }
              : { owner: METAPLEX, data: [metaplexRecord("USDC", "USDC").toString("base64"), "base64"] },
          ),
        }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const cg = createCoinGecko({ fetch: (async () => reply({}, 404)) as FetchLike, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc, cg, now: () => NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.data.tokens.find((x) => x.id === MINT)!;
    expect(t.status).toBe("scam");
    expect(t.reasons).toContain("Same name or symbol as USDC, but a different mint");
    // the page prints `Its name: “${t.name}”` and `t.symbol` beside that reason: they must themselves read as the claim
    const { tokenVerdict } = await import("../src/lib/live/verdict");
    const shown = tokenVerdict({ mint: MINT, network: "devnet", claimedName: t.name, claimedSymbol: t.symbol, mintAuthority: null, freezeAuthority: null, coingecko: { state: "no-data", why: "not-covered" } });
    expect(shown.status, `page shows name "${t.name}" and symbol "${t.symbol}" under the reason "${t.reasons?.[0]}"`).toBe("scam");
  });
});
