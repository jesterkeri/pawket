// Adversary wallet round 59: a Token-2022 metadata pointer's account whose entry for this mint starts in the last
// seven bytes of the 4096 bytes wallet.ts reads first.
// Rule (apps/web/src/lib/live/AGENTS.md): "the account its metadata pointer names (only when that account describes this
// mint; otherwise the token is unchecked, never known; its entry is looked for in the account's first 4 KB and read whole
// from where it starts)".
// An entry whose first byte lies at offset 4089 to 4095 starts in the first 4 KB, but the first read holds only part of
// its 8-byte discriminator, so parseInterfaceMetadata finds no entry (indexOf needs all 8 bytes) and returns null for the
// account. The name is never read, so "Claim your airdrop" or "USD Coin" in that entry gives "unknown" instead of scam.
// An entry starting at 4088 (whole discriminator, mint cut off) is re-read from where it starts and is a scam: the control.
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

describe("a pointed account's entry for this mint that starts in the last bytes of the first 4 KB is read", () => {
  it("control: the entry starts at 4088 (whole discriminator, mint cut off): 'Claim your airdrop' is a scam", async () => {
    expect((await check(interfaceAccount(MINT, "Claim your airdrop", "X", 4088))).status).toBe("scam");
  });
  it("control: the entry starts at 4080: 'USD Coin' is a scam", async () => {
    expect((await check(interfaceAccount(MINT, "USD Coin", "X", 4080))).status).toBe("scam");
  });
  for (const lead of [4089, 4090, 4091, 4092, 4093, 4094, 4095]) {
    it(`the entry starts at ${lead}: 'Claim your airdrop' is a scam`, async () => {
      const token = await check(interfaceAccount(MINT, "Claim your airdrop", "X", lead));
      expect(token.status).toBe("scam");
    });
  }
  it("the entry starts at 4092: 'USD Coin' is a scam", async () => {
    expect((await check(interfaceAccount(MINT, "USD Coin", "X", 4092))).status).toBe("scam");
  });
});
