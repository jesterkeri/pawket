// Adversary wallet round 54: attacks on checkWallet's reading of a Token-2022 metadata pointer's account.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressEncoder, address as toAddress } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { tokenVerdict } from "../src/lib/live/verdict";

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
const interfaceAccount = (mint: string, name: string, symbol: string, extra = Buffer.alloc(0)) =>
  Buffer.concat([Buffer.from([112, 132, 90, 90, 11, 88, 157, 87]), Buffer.alloc(4), Buffer.alloc(32), Buffer.from(getAddressEncoder().encode(toAddress(mint)) as Uint8Array), str(name), str(symbol), str(""), extra]);

const cg = () => {
  const f: FetchLike = async (url) => (url.includes("/simple/price") ? reply({ error: "down" }, 500) : reply({}, 404));
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
};
const pointer = { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "metadataPointer", state: { authority: null, metadataAddress: POINTED } }] };

type Slice = { offset: number; length: number } | undefined;
/** A stand-in node: the mint points at POINTED, whose account is `account`; honours dataSlice like a real node and records the bytes it served. */
function node(account: Buffer, served: { bytes: number }): SolanaRpc {
  return {
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenz") ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string; dataSlice?: Slice }) =>
      send({
        value: keys.map((k) => {
          if (o.encoding === "jsonParsed") return { data: { parsed: { info: pointer } } };
          if (k !== POINTED) return null;
          const part = o.dataSlice ? account.subarray(o.dataSlice.offset, o.dataSlice.offset + o.dataSlice.length) : account;
          served.bytes += part.length;
          return { data: [part.toString("base64"), "base64"] };
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  } as unknown as SolanaRpc;
}
const check = async (account: Buffer, served = { bytes: 0 }) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: node(account, served), cg: cg() });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens.find((t) => t.id === MINT)!;
};

describe("a metadata pointer's account is read as fully as Token-2022's own metadata", () => {
  it("a USDC name padded past 200 bytes in the pointed account is still a scam", async () => {
    const token = await check(interfaceAccount(MINT, "USD Coin" + " ".repeat(200), "USDC"));
    expect(token.status).toBe("scam");
  });
  it("a name over 256 characters in the pointed account is a scam, as it is in Token-2022's own metadata", async () => {
    const token = await check(interfaceAccount(MINT, "a".repeat(300), "OK"));
    expect(token.status).toBe("scam");
  });
});

describe("a full USD Coin or Tether USD name with a trademark sign after it still claims to be that token", () => {
  const base = { mint: MINT, network: "mainnet" as const, claimedSymbol: "FAKE", mintAuthority: null, freezeAuthority: null, coingecko: { state: "no-data" as const, why: "error" as const } };
  it("the plain name is a scam (control)", () => {
    expect(tokenVerdict({ ...base, claimedName: "USD Coin" }).status).toBe("scam");
    expect(tokenVerdict({ ...base, claimedName: "Tether USD" }).status).toBe("scam");
  });
  for (const name of ["USD Coin™", "USD Coin℠", "USD Coinᵀᴹ", "Tether USD℠"]) {
    it(`${JSON.stringify(name)} is a scam`, () => {
      expect(tokenVerdict({ ...base, claimedName: name }).status).toBe("scam");
    });
  }
});

describe("a metadata pointer cannot make the check download an account of any size", () => {
  it("a pointer to a 10 MB account costs the node at most 64 KB of data", async () => {
    const served = { bytes: 0 };
    await check(interfaceAccount(MINT, "Fine", "FN", Buffer.alloc(10_000_000, 1)), served);
    expect(served.bytes).toBeLessThan(64 * 1024);
  });
});
