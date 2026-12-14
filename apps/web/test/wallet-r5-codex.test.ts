// Conformance tests for Codex wallet review round 5 (setup copied from adversary-wallet-r72).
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


// Codex wallet round 5, P0: an entry for this mint that starts inside the first 4 KB but whose name runs past it is read
// again from where it starts; when the account ends inside that second read, a later entry past the absolute 4 KB must
// still leave the token unchecked, never known.
describe("a metadata list that crosses the account's first 4 KB is unchecked, even when the second read is short", () => {
  const first = metadataEntry(MINT, "a".repeat(200), "PLN");
  it("control: the entry alone, read again and whole in a short account, is known", async () => {
    expect((await tokenOf(Buffer.concat([filler(3950), first]))).status).toBe("known");
  });
  it("with another entry for the mint after it, past 4 KB: never known", async () => {
    const raw = Buffer.concat([filler(3950), first, entryFor("a".repeat(200), "PLN")]);
    expect(raw.length).toBeLessThan(3950 + 4096);
    expect((await tokenOf(raw)).status).not.toBe("known");
  });
});
