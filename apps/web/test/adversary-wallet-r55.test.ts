// Adversary wallet round 55: attacks on checkWallet's reading of a Token-2022 metadata pointer's account.
// The pointed account's name is read only up to FIELD_BYTES (1028) bytes, then cleaned of control characters and
// spaces; a name padded with those past that point leaves its claim unread, and nothing flags it as too long.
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
/** A token-metadata interface account for `mint`: discriminator, length, update authority, mint, name, symbol, uri. */
const interfaceAccount = (mint: string, name: string, symbol: string) =>
  Buffer.concat([Buffer.from([112, 132, 90, 90, 11, 88, 157, 87]), Buffer.alloc(4), Buffer.alloc(32), Buffer.from(getAddressEncoder().encode(toAddress(mint)) as Uint8Array), str(name), str(symbol), str("")]);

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

describe("a claim hidden after a long run of invisible padding in a pointed account's name is still a scam", () => {
  it("control (padding short enough to be read whole): scam", async () => {
    const token = await check(interfaceAccount(MINT, "\u0000".repeat(300) + "Claim your airdrop", "OK"));
    expect(token.status).toBe("scam");
  });
  for (const [label, pad] of [["NUL", "\u0000"], ["space", " "], ["tab", "\t"]] as const) {
    it(`${label} padding past 1028 bytes, then "Claim your airdrop"`, async () => {
      const token = await check(interfaceAccount(MINT, pad.repeat(1100) + "Claim your airdrop", "OK"));
      expect(token.status).toBe("scam");
    });
  }
  it("padding past 1028 bytes and a USDC name after it", async () => {
    const token = await check(interfaceAccount(MINT, " ".repeat(1100) + "USD Coin", "OK"));
    expect(token.status).toBe("scam");
  });
  it("the same padding in the pointed account's symbol, then USDC", async () => {
    const token = await check(interfaceAccount(MINT, "Fine Token", " ".repeat(1100) + "USDC"));
    expect(token.status).toBe("scam");
  });
});
