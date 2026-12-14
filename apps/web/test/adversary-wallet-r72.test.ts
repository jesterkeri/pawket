// Adversary wallet round 72, against 8a9cd2f (diff c936513..8a9cd2f).
//
// Spec (apps/web/src/lib/live/AGENTS.md): "Known limits that leave a token unknown, never known (to fix after 15 Dec): a
// later metadata entry for the same mint is read only as far as the first 4 KB of the pointed account". And: "A scam
// claim in any source makes the token a scam"; a name or symbol over 256 characters is a scam.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressEncoder, address as toAddress } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { filler, METADATA_TYPE, metadataEntry, tlv } from "./helpers/token-metadata";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const NOW = 1_800_000_000_000;
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const listedCg = (name = "Plain", symbol = "PLN") => {
  const f: FetchLike = async (url) => {
    const mint = /tokens\/([^/]+)\//.exec(url)?.[1] ?? /contract\/([^/?]+)/.exec(url)?.[1] ?? MINT;
    if (url.includes("/simple/price")) return reply(simplePrice);
    if (url.includes("/info")) return reply({ data: { attributes: { address: mint, name, symbol, decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "plain-coin" } } });
    if (url.includes("/coins/solana/contract/")) return reply({ id: "plain-coin", name, symbol, platforms: { solana: mint } });
    return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
const account = (mint: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } });
const pointedNode = (raw: Buffer): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenz") ? [account(MINT)] : [] }),
    getMultipleAccounts: (keys: string[], opt: { encoding: string; dataSlice?: { offset: number; length: number } }) =>
      send({
        value: keys.map((k) => {
          if (opt.encoding === "jsonParsed")
            return { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "metadataPointer", state: { authority: null, metadataAddress: POINTED } }] } } } };
          if (k !== POINTED) return null;
          const part = opt.dataSlice ? raw.subarray(opt.dataSlice.offset, opt.dataSlice.offset + opt.dataSlice.length) : raw;
          return { data: [part.toString("base64"), "base64"] };
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const tokenOf = async (raw: Buffer, cg = listedCg()) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: pointedNode(raw), cg, now: () => NOW });
  if (!r.ok) throw new Error("check failed");
  return r.data.tokens.find((t) => t.id === MINT)!;
};
const u32 = (n: number) => {
  const l = Buffer.alloc(4);
  l.writeUInt32LE(n);
  return l;
};
const str = (s: string) => Buffer.concat([u32(Buffer.byteLength(s)), Buffer.from(s)]);
const mintBytes = (m: string) => Buffer.from(getAddressEncoder().encode(toAddress(m)) as Uint8Array);
const entryFor = (name: string, symbol: string) => tlv(METADATA_TYPE, Buffer.concat([Buffer.alloc(32), mintBytes(MINT), str(name), str(symbol), str(""), u32(0)]));

describe("a later entry for the same mint past the first 4 KB leaves the token unknown, never known (AGENTS.md known limit)", () => {
  it("control: the same later entry inside the first 4 KB is not known", async () => {
    const t = await tokenOf(Buffer.concat([metadataEntry(MINT, "Plain", "PLN"), filler(100), entryFor("USDC", "USDC")]));
    expect(t.status).toBe("scam");
  });
  it("a plain entry, 4200 bytes of another type, then a second entry for the mint named USDC: never known", async () => {
    const t = await tokenOf(Buffer.concat([metadataEntry(MINT, "Plain", "PLN"), filler(4200), entryFor("USDC", "USDC")]));
    expect(t.status).not.toBe("known");
  });
});

describe("probes (kept only if they pass: each is an attack the code resisted)", () => {
  it("a 256-character name is not a scam by length; a 257-character one is", async () => {
    expect((await tokenOf(metadataEntry(MINT, "a".repeat(256), "PLN"))).status).not.toBe("scam");
    expect((await tokenOf(metadataEntry(MINT, "a".repeat(257), "PLN"))).status).toBe("scam");
  });
  it("258 UTF-16 units that are 129 characters are not a scam by length", async () => {
    expect((await tokenOf(metadataEntry(MINT, "\u{1F600}".repeat(129), "PLN"))).status).not.toBe("scam");
  });
  it("a CoinGecko name of 5 million characters is a scam, fast", async () => {
    const t0 = Date.now();
    const t = await tokenOf(metadataEntry(MINT, "", ""), listedCg("x".repeat(5_000_000), "PLN"));
    expect(t.status).toBe("scam");
    expect(Date.now() - t0).toBeLessThan(2000);
  });
  it("a CoinGecko name of 300 control signs and spaces is a scam", async () => {
    const t = await tokenOf(metadataEntry(MINT, "Plain", "PLN"), listedCg(" ".repeat(150) + "Plain" + "\n".repeat(150), "PLN"));
    expect(t.status).toBe("scam");
  });
  it("a later entry with a whitespace name and symbol USDC is a scam", async () => {
    const t = await tokenOf(Buffer.concat([metadataEntry(MINT, "Plain", "PLN"), filler(100), entryFor("   ", "USDC")]));
    expect(t.status).toBe("scam");
  });
  it("a later entry with an empty name and a 300 character symbol is a scam", async () => {
    const t = await tokenOf(Buffer.concat([metadataEntry(MINT, "Plain", "PLN"), filler(100), entryFor("", "S".repeat(300))]));
    expect(t.status).toBe("scam");
  });
  it("a later entry with an empty name and a symbol of padding around USDC is a scam", async () => {
    const t = await tokenOf(Buffer.concat([metadataEntry(MINT, "Plain", "PLN"), filler(100), entryFor("", " ".repeat(200) + "USDC")]));
    expect(t.status).toBe("scam");
  });
  it("a later entry whose name is cut by a huge length and holds nothing then: unknown or scam, no throw", async () => {
    const bad = tlv(METADATA_TYPE, Buffer.concat([Buffer.alloc(32), mintBytes(MINT), u32(0xffffffff)]));
    const t = await tokenOf(Buffer.concat([metadataEntry(MINT, "Plain", "PLN"), filler(100), bad]));
    expect(t.status).not.toBe("known");
  });
  it("many later entries fill the first 4 KB: bounded and not known", async () => {
    const parts = [metadataEntry(MINT, "Plain", "PLN")];
    for (let i = 0; i < 40; i++) parts.push(entryFor("", ""));
    const t0 = Date.now();
    const t = await tokenOf(Buffer.concat(parts));
    expect(t.status).not.toBe("known");
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

// Spec (task brief): "A missing price leaves the value out and never claims the token is worthless", and page text is
// "true for the token". The page now says "No price" for any row without a value, so a holding whose price Pawket
// does have must carry its value.
import { TETHER_USDT_MINT } from "../src/lib/live/verdict";

describe("a verified USDT holding, whose price the check has, carries its value (else the row says 'No price' untruly)", () => {
  it("mainnet wallet holding Tether's USDT with CoinGecko rates answering: valueLocal is set", async () => {
    const usdt = TETHER_USDT_MINT.mainnet!;
    const node = {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenkeg") ? [account(usdt)] : [] }),
      getMultipleAccounts: (keys: string[]) => send({ value: keys.map(() => null) }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node, cg: listedCg(), now: () => NOW });
    if (!r.ok) throw new Error("check failed");
    const t = r.data.tokens.find((x) => x.id === usdt)!;
    expect(t.status).toBe("verified");
    expect(t.valueLocal).toBeCloseTo(5 * 1364.37, 1);
  });
});
