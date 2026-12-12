// Adversary wallet round 56: a Token-2022 metadata pointer's account that does describe this mint, with its entry placed
// late in the account. wallet.ts reads only the first POINTED_BYTES (4096) of it; when the entry's fields run past that,
// parseInterfaceMetadata returns null for the whole account, so a readable claim name (or an over-long symbol) is dropped
// and the token is only "unknown" ("unchecked") instead of scam.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressEncoder, address as toAddress } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const str = (s: string) => {
  const b = Buffer.from(s, "utf8");
  const l = Buffer.alloc(4);
  l.writeUInt32LE(b.length);
  return Buffer.concat([l, b]);
};
/** A token-metadata interface account for `mint`, with `lead` bytes of other data before its entry. */
const interfaceAccount = (mint: string, name: string, symbol: string, lead = 0) =>
  Buffer.concat([Buffer.alloc(lead), Buffer.from([112, 132, 90, 90, 11, 88, 157, 87]), Buffer.alloc(4), Buffer.alloc(32), Buffer.from(getAddressEncoder().encode(toAddress(mint)) as Uint8Array), str(name), str(symbol), str("")]);

const cg = () => {
  const f: FetchLike = async (url) => (url.includes("/simple/price") ? reply({ error: "down" }, 500) : reply({}, 404));
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
};
const pointer = { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "metadataPointer", state: { authority: null, metadataAddress: POINTED } }] };
type Slice = { offset: number; length: number } | undefined;
function node(account: Buffer): SolanaRpc {
  return {
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenz") ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string; dataSlice?: Slice }) =>
      send({
        value: keys.map((k) => {
          if (o.encoding === "jsonParsed") return { data: { parsed: { info: pointer } } };
          if (k !== POINTED) return null;
          const part = o.dataSlice ? account.subarray(o.dataSlice.offset, o.dataSlice.offset + o.dataSlice.length) : account;
          return { data: [part.toString("base64"), "base64"] };
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  } as unknown as SolanaRpc;
}
const check = async (account: Buffer) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: node(account), cg: cg() });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens.find((t) => t.id === MINT)!;
};

import { tokenVerdict } from "../src/lib/live/verdict";

// Two look-alike letters that no table lists (Unicode's confusables.txt does not map them either): wildClaim allows only
// one unknown letter per brand ("at most a quarter wild"), so two of them keep a USDC or airdrop name from being a scam.
// Ꝺ U+A779 LATIN CAPITAL LETTER INSULAR D (a D), Ͻ U+03FD GREEK CAPITAL REVERSED LUNATE SIGMA SYMBOL (drawn as a reversed C,
// as Ɔ, which the table does map to C), Ʊ U+01B1 LATIN CAPITAL LETTER UPSILON (a U).
describe("a name that imitates USDC or an airdrop with two look-alike letters the tables lack is still a scam", () => {
  const verdict = (name: string, symbol: string) =>
    tokenVerdict({ mint: MINT, network: "mainnet", claimedName: name, claimedSymbol: symbol, mintAuthority: null, freezeAuthority: null, coingecko: { state: "no-data", why: "not-covered" } });
  it("control: one such letter (USꝹC) is a scam", () => {
    expect(verdict("US\u{a779}C", "X").status).toBe("scam");
  });
  it("control: the same letters beside a real one, with the table's Ɔ for C (USDƆ), are a scam", () => {
    expect(verdict("USDƆ", "X").status).toBe("scam");
  });
  for (const [label, name] of [
    ["US\u{a779}\u{3fd} (Ꝺ for D, Ͻ for C)", "US\u{a779}\u{3fd}"],
    ["\u{1b1}SD\u{3fd} (Ʊ for U, Ͻ for C)", "\u{1b1}SD\u{3fd}"],
    ["\u{1b1}S\u{a779}C (Ʊ for U, Ꝺ for D)", "\u{1b1}S\u{a779}C"],
  ] as const) {
    it(`${label} as the name is a scam`, () => {
      expect(verdict(name, "X").status).toBe("scam");
    });
    it(`${label} as the symbol is a scam`, () => {
      expect(verdict("Fine Token", name).status).toBe("scam");
    });
  }
  it("Air\u{a779}r\u{3fd}p (Ꝺ for D, Ͻ for O) announces an airdrop and is a scam", () => {
    expect(verdict("Air\u{a779}r\u{3fd}p", "X").status).toBe("scam");
  });
});

describe("a pointed account that describes this mint is read even when its entry starts late in the account", () => {
  it("control (entry at the start, claim name, long symbol): scam", async () => {
    const token = await check(interfaceAccount(MINT, "Claim your airdrop", "X".repeat(2000)));
    expect(token.status).toBe("scam");
  });
  it("control (entry late, but whole in the 4096 bytes, claim name): scam", async () => {
    const token = await check(interfaceAccount(MINT, "Claim your airdrop", "OK", 3000));
    expect(token.status).toBe("scam");
  });
  it("entry 3500 bytes in, name 'Claim your airdrop', symbol over 1028 bytes: still a scam, not merely unchecked", async () => {
    const token = await check(interfaceAccount(MINT, "Claim your airdrop", "X".repeat(2000), 3500));
    expect(token.status).toBe("scam");
  });
  it("entry 3500 bytes in, name 'USD Coin', symbol over 1028 bytes: still a scam", async () => {
    const token = await check(interfaceAccount(MINT, "USD Coin", "X".repeat(2000), 3500));
    expect(token.status).toBe("scam");
  });
});
