// Adversary wallet round 57: a Token-2022 metadata pointer's account that holds two token-metadata entries, the first
// for another mint (a decoy) and a later one for this mint. parseInterfaceMetadata takes the FIRST occurrence of the
// discriminator (indexOf), finds another mint there and returns null for the whole account, so the later entry that does
// describe this mint (and says "Claim your airdrop") is never read and the token is only "unknown", not a scam.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressEncoder, address as toAddress } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const OTHER = "7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const DISC = Buffer.from([112, 132, 90, 90, 11, 88, 157, 87]);
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const str = (s: string) => {
  const b = Buffer.from(s, "utf8");
  const l = Buffer.alloc(4);
  l.writeUInt32LE(b.length);
  return Buffer.concat([l, b]);
};
const entry = (mint: string, name: string, symbol: string) =>
  Buffer.concat([DISC, Buffer.alloc(4), Buffer.alloc(32), Buffer.from(getAddressEncoder().encode(toAddress(mint)) as Uint8Array), str(name), str(symbol), str("")]);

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

describe("a pointed account with a decoy entry for another mint before this mint's own entry", () => {
  it("control: this mint's entry alone, claim name: scam", async () => {
    expect((await check(entry(MINT, "Claim your airdrop", "X"))).status).toBe("scam");
  });
  it("this mint's entry after a decoy entry for another mint, claim name: still a scam", async () => {
    const token = await check(Buffer.concat([entry(OTHER, "Harmless", "OK"), entry(MINT, "Claim your airdrop", "X")]));
    expect(token.status).toBe("scam");
  });
  it("this mint's entry after a decoy entry for another mint, name 'USD Coin': still a scam", async () => {
    const token = await check(Buffer.concat([entry(OTHER, "Harmless", "OK"), entry(MINT, "USD Coin", "USDC")]));
    expect(token.status).toBe("scam");
  });
});
