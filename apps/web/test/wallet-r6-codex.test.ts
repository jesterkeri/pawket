// Conformance tests for Codex wallet review round 6 (setup copied from adversary-wallet-r72).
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


// Codex wallet round 6, P0: the first 4 KB read ends partway through the next entry's 8-byte type, and the bytes it
// does hold are zeros: that is not the list's end (the type may go on with other bytes), so never known.
describe("a full first read that ends inside an entry's type is unchecked, even when the part read is zeros", () => {
  const first = metadataEntry(MINT, "Plain", "PLN");
  const edge = tlv(Buffer.from([0, 0, 0, 0, 1, 2, 3, 4]), Buffer.alloc(20));
  it("control: a whole zero terminator inside the 4 KB, then nothing, is known", async () => {
    expect((await tokenOf(Buffer.concat([first, filler(100), Buffer.alloc(8)]))).status).toBe("known");
  });
  it("a type cut at the 4 KB line after four zero bytes, with an entry for the mint after it: never known", async () => {
    const pad = filler(4092 - first.length);
    const raw = Buffer.concat([first, pad, edge, entryFor("USDC", "USDC")]);
    expect(first.length + pad.length).toBe(4092);
    expect((await tokenOf(raw)).status).not.toBe("known");
  });
});
