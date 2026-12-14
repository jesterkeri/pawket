// Adversary wallet round 64, against de8be1e.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules, and the task brief): "known" only when everything the check
// reads about a token is well formed, belongs to that mint and passes; anything it cannot read in full or that is
// malformed leaves the token unchecked, never known; a scam claim in a name or symbol is never hidden; one bad token or
// account never breaks the others. "A code comment the code contradicts is a finding."
//
// Defect 1: a name or symbol a broken record does hold is thrown away when it is the NAME field that runs past its entry
// (or past the account), so a claim sitting in it is never judged and the token ends "unknown" instead of "scam".
// wallet.ts parseInterfaceMetadata's own comment: "An entry for this mint that is not well formed (it runs past the
// account, or a field runs past it) leaves the token unchecked, and whatever name and symbol it does hold are still
// judged, so a broken entry cannot hide a claim." parseMetaplex's: "a record that ends before a field it holds is not well
// formed: what it does hold is still judged, unchecked". A symbol that runs past is judged along with its name; the
// name itself that runs past is not judged at all.
//
// Defect 2: a metadata pointer (or the mint's own tokenMetadata) in a shape the check cannot read is passed over as if it
// named nothing, so the token can still be "known". The same file already counts an unreadable tokenMetadata state as
// "unreadable" (r63), but a pointer whose address is garbage, missing or not text, and a tokenMetadata whose name or
// symbol is not text, are not.
//
// Defect 3: when the entry for this mint is longer than the 4 KB read, its last byte is read again; if only THAT read
// fails, the name and symbol already read in full are dropped, so a claim in them is not judged (the token ends
// "unknown", not "scam").
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { metadataEntry } from "./helpers/token-metadata";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
// mainnet, listed on CoinGecko under this exact mint with $250,000 of liquidity: only what the chain says can hold it back
const listedCg = () => {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(simplePrice);
    if (url.includes("/info")) return reply({ data: { attributes: { address: MINT, name: "Plain", symbol: "PLN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "plain-coin" } } });
    if (url.includes("/coins/solana/contract/")) return reply({ id: "plain-coin", platforms: { solana: MINT } });
    return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
type Slice = { offset: number; length: number } | undefined;
type Opts = {
  info: unknown;
  metaplex?: Buffer | null;
  pointed?: Buffer;
  /** a read of POINTED that fails (the promise rejects) when this says so */
  failPointed?: (slice: Slice) => boolean;
};
const node = (o: Opts): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenz") ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: string[], opt: { encoding: string; dataSlice?: Slice }) => {
      if (keys.length === 1 && keys[0] === POINTED && o.failPointed?.(opt.dataSlice)) return { send: async () => { throw new Error("node hiccup"); } };
      return send({
        value: keys.map((k) => {
          if (opt.encoding === "jsonParsed") return { data: { parsed: { info: o.info } } };
          if (k === POINTED && o.pointed) {
            const part = opt.dataSlice ? o.pointed.subarray(opt.dataSlice.offset, opt.dataSlice.offset + opt.dataSlice.length) : o.pointed;
            return { data: [part.toString("base64"), "base64"] };
          }
          if (k !== POINTED && o.metaplex) return { data: [o.metaplex.toString("base64"), "base64"] };
          return null;
        }),
      });
    },
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const check = async (o: Opts) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node(o), cg: listedCg(), now: () => NOW });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens.find((t) => t.id === MINT)!;
};
const renounced = { mintAuthority: null, freezeAuthority: null };
const pointer = (metadataAddress: unknown) => ({ ...renounced, extensions: [{ extension: "metadataPointer", state: { authority: null, metadataAddress } }] });
const u32 = (n: number) => {
  const l = Buffer.alloc(4);
  l.writeUInt32LE(n);
  return l;
};
const s = (v: string) => Buffer.concat([u32(Buffer.byteLength(v)), Buffer.from(v)]);

describe("defect 1: a name that runs past its record is still judged, as its comments say", () => {
  it("control: a whole Metaplex record named USDC is a scam", async () => {
    const t = await check({ info: renounced, metaplex: Buffer.concat([Buffer.alloc(65), s("USDC"), s("USDC")]) });
    expect(t.status).toBe("scam");
  });
  it("control: a Metaplex record whose SYMBOL runs past it, its name USDC: the name is judged, a scam", async () => {
    const t = await check({ info: renounced, metaplex: Buffer.concat([Buffer.alloc(65), s("USDC"), u32(200), Buffer.from("PLN")]) });
    expect(t.status).toBe("scam");
  });
  it("a Metaplex record whose NAME claims 200 bytes but holds 'USDC' and ends: the text it holds is judged, a scam", async () => {
    const t = await check({ info: renounced, metaplex: Buffer.concat([Buffer.alloc(65), u32(200), Buffer.from("USDC")]) });
    expect(t.status).toBe("scam");
  });
  it("a Metaplex record whose NAME claims 200 bytes but holds 'Claim your airdrop now' and ends: a scam", async () => {
    const t = await check({ info: renounced, metaplex: Buffer.concat([Buffer.alloc(65), u32(200), Buffer.from("Claim your airdrop now")]) });
    expect(t.status).toBe("scam");
  });
  it("control: a pointed account whose entry holds a whole name USDC is a scam", async () => {
    const t = await check({ info: pointer(POINTED), pointed: metadataEntry(MINT, "USDC", "USDC") });
    expect(t.status).toBe("scam");
  });
  it("a pointed account whose entry's NAME runs past the entry, holding 'USDC': the text it holds is judged, a scam", async () => {
    const e = metadataEntry(MINT, "USDC", "USDC");
    // the name's length prefix (at 12 + 64 = 76) claims 200 bytes; the entry's declared length is not changed
    e.writeUInt32LE(200, 76);
    const t = await check({ info: pointer(POINTED), pointed: e });
    expect(t.status).toBe("scam");
  });
  it("a pointed account that ends inside the NAME, which holds 'USDC': the text it holds is judged, a scam", async () => {
    const e = metadataEntry(MINT, "USDC", "USDC");
    // the name's prefix claims 200 bytes and the account ends right after the 4 it holds
    e.writeUInt32LE(200, 76);
    const cut = e.subarray(0, 76 + 4 + 4);
    const t = await check({ info: pointer(POINTED), pointed: cut });
    expect(t.status).toBe("scam");
  });
});

describe("defect 2: a pointer or a mint's own metadata in a shape that cannot be read is not 'checked'", () => {
  it("control: no pointer at all, a listed plain token: known", async () => {
    expect((await check({ info: renounced })).status).toBe("known");
  });
  it("control: a pointer to the mint itself with its own metadata unread cannot name anything: still known", async () => {
    expect((await check({ info: pointer(MINT) })).status).toBe("known");
  });
  it("a metadataPointer whose address is not an address ('not-an-address'): not known", async () => {
    expect((await check({ info: pointer("not-an-address") })).status).not.toBe("known");
  });
  it("a metadataPointer whose address is a number: not known", async () => {
    expect((await check({ info: pointer(12345) })).status).not.toBe("known");
  });
  it("a metadataPointer with no state: not known", async () => {
    const info = { ...renounced, extensions: [{ extension: "metadataPointer", state: null }] };
    expect((await check({ info })).status).not.toBe("known");
  });
  it("a tokenMetadata whose name and symbol are not text: not known", async () => {
    const info = { ...renounced, extensions: [{ extension: "tokenMetadata", state: { name: 12345, symbol: { a: 1 }, uri: "", additionalMetadata: [] } }] };
    expect((await check({ info })).status).not.toBe("known");
  });
});

describe("defect 3: a failed read of the entry's last byte does not throw away a name already read", () => {
  // an entry for this mint longer than the 4096 bytes read first, its name USDC
  const long = () => {
    const e = metadataEntry(MINT, "USDC", "USDC");
    const big = Buffer.concat([e, Buffer.alloc(6000 - e.length)]);
    big.writeUInt32LE(6000 - 12, 8);
    return big;
  };
  it("control: all reads answer: a scam", async () => {
    expect((await check({ info: pointer(POINTED), pointed: long() })).status).toBe("scam");
  });
  it("the one-byte read at the entry's end fails: the name is still judged, a scam", async () => {
    const t = await check({ info: pointer(POINTED), pointed: long(), failPointed: (sl) => sl?.length === 1 });
    expect(t.status).toBe("scam");
  });
});
