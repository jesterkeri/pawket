// Adversary wallet round 62.
//
// Defect: a metadata entry for this mint that declares more bytes than the pointed account holds (it "runs past the
// account") leaves the token unchecked when the account is shorter than 4096 bytes, but not when the account is 4096
// bytes or longer: there `more` is true, the entry is taken for one that merely runs past the part read, and the token
// is read as checked and ends "known".
// Rules: the comment on parseInterfaceMetadata in wallet.ts, "An entry for this mint that is not well formed (it runs
// past the account, or a field runs past it) leaves the token unchecked" (AGENTS.md: "A code comment the code
// contradicts is a finding."), and apps/web/src/lib/live/AGENTS.md, Code Review Rules: "the account its metadata pointer
// names (only when that account describes this mint; otherwise the token is unchecked, never known ...)" and "known"
// requires that nothing about the token goes unchecked. The same entry, with the same name and symbol, gives an
// unchecked token in a 3000 byte account and a "known" one in a 5000 byte account.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { filler, metadataEntry } from "./helpers/token-metadata";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
// mainnet, listed on CoinGecko under this exact mint, so only the unchecked metadata keeps it from "known"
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
function node(account: Buffer): SolanaRpc {
  const info = {
    mintAuthority: null,
    freezeAuthority: null,
    extensions: [{ extension: "metadataPointer", state: { authority: null, metadataAddress: POINTED } }],
  };
  return {
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenz") ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string; dataSlice?: Slice }) =>
      send({
        value: keys.map((k) => {
          if (o.encoding === "jsonParsed") return { data: { parsed: { info } } };
          if (k === POINTED) {
            const part = o.dataSlice ? account.subarray(o.dataSlice.offset, o.dataSlice.offset + o.dataSlice.length) : account;
            return { data: [part.toString("base64"), "base64"] };
          }
          return null;
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  } as unknown as SolanaRpc;
}
const checkListed = async (account: Buffer) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node(account), cg: listedCg(), now: () => NOW });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens.find((t) => t.id === MINT)!;
};
// CHANGED (adversary wallet r65): an unreadable name has its own true reason, not the built-in-rules one
const UNREADABLE = "Its name couldn’t be read in full, so Pawket can’t check it";
/** The entry as written, its declared length changed to `declared`; the account is padded with zeros to `total` bytes. */
const lying = (lead: Buffer, declared: number, total: number) => {
  const e = metadataEntry(MINT, "Plain", "PLN");
  e.writeUInt32LE(declared, 8);
  const a = Buffer.concat([lead, e]);
  return Buffer.concat([a, Buffer.alloc(Math.max(0, total - a.length))]);
};

describe("a metadata entry that runs past its account leaves the token unchecked whatever the account's size", () => {
  it("control: a well formed entry, account 5000 bytes: known", async () => {
    const e = metadataEntry(MINT, "Plain", "PLN");
    expect((await checkListed(Buffer.concat([e, Buffer.alloc(5000 - e.length)]))).status).toBe("known");
  });
  // CHANGED (wallet r72): an entry running past the 4 KB read may be followed by another entry for the mint that the check
  // never reads (the stated 4 KB limit), so it is unchecked, never known; it was "known" before
  it("control: a well formed entry whose own length runs on to 6000 bytes, in an account that holds all of it: not known", async () => {
    const e = metadataEntry(MINT, "Plain", "PLN");
    const big = Buffer.concat([e, Buffer.alloc(6000 - e.length)]);
    big.writeUInt32LE(6000 - 12, 8);
    expect((await checkListed(big)).status).toBe("unknown");
  });
  it("control: the entry declares 100000 bytes in an account of 3000: unchecked, not known", async () => {
    const t = await checkListed(lying(Buffer.alloc(0), 100_000, 3000));
    expect(t.status).toBe("unknown");
    expect(t.reasons).toContain(UNREADABLE);
  });
  it("the entry declares 100000 bytes in an account of 5000: unchecked, not known", async () => {
    const t = await checkListed(lying(Buffer.alloc(0), 100_000, 5000));
    expect(t.status).toBe("unknown");
    expect(t.reasons).toContain(UNREADABLE);
  });
  it("the entry starts late (byte 4000), declares 100000 bytes, in an account of 9000: unchecked, not known", async () => {
    const t = await checkListed(lying(filler(4000), 100_000, 9000));
    expect(t.status).toBe("unknown");
    expect(t.reasons).toContain(UNREADABLE);
  });
});
