// Codex wallet round 1: conformance tests for its findings (the sample-holdings page is in wallet-page-real.test.ts).
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressEncoder, getProgramDerivedAddress, address as toAddress } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";
import { tokenVerdict } from "../src/lib/live/verdict";
import { metadataEntry } from "./helpers/token-metadata";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const OTHER_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const META = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const str = (s: string) => {
  const b = Buffer.from(s, "utf8");
  const l = Buffer.alloc(4);
  l.writeUInt32LE(b.length);
  return Buffer.concat([l, b]);
};
/** A token-metadata interface account for `mint`, as a Token-2022 metadata pointer may name. */
const interfaceAccount = (mint: string, name: string, symbol: string) =>
  metadataEntry(mint, name, symbol).toString("base64");
/** A Metaplex metadata account: 65 bytes, then name and symbol. */
const metaplexAccount = (name: string, symbol: string) => Buffer.concat([Buffer.alloc(65), str(name), str(symbol)]).toString("base64");

type Node = { genesis?: string; mintInfo: Record<string, unknown>; pointed?: string | null; metaplex?: string | null };
async function node(n: Node): Promise<SolanaRpc> {
  const enc = getAddressEncoder();
  const pda = (await getProgramDerivedAddress({ programAddress: toAddress(META), seeds: ["metadata", enc.encode(toAddress(META)), enc.encode(toAddress(MINT))] }))[0];
  return {
    getGenesisHash: () => send(n.genesis ?? DEVNET),
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenz") ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string }) =>
      send({
        value: keys.map((k) => {
          if (o.encoding === "jsonParsed") return { data: { parsed: { info: n.mintInfo } } };
          if (k === POINTED) return n.pointed ? { data: [n.pointed, "base64"] } : null;
          if (k === pda) return n.metaplex ? { data: [n.metaplex, "base64"] } : null;
          return null;
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  } as unknown as SolanaRpc;
}
const cgWith = (pricesDown = false) => {
  const f: FetchLike = async (url) =>
    url.includes("/simple/price")
      ? pricesDown
        ? reply({ error: "down" }, 500)
        : reply({ "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } })
      : reply({}, 404);
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
};
const pointerTo = (to: string) => ({ mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "metadataPointer", state: { authority: null, metadataAddress: to } }] });
const tokenOf = async (n: Node, pricesDown = false) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: await node(n), cg: cgWith(pricesDown) });
  if (!r.ok) throw new Error(r.error.message);
  return { page: r.data, token: r.data.tokens.find((t) => t.id === MINT)! };
};

describe("A valid Token-2022 external metadata pointer supplies the name and symbol for scam checks", () => {
  it("a pointer to an account naming this mint USDC makes it a scam", async () => {
    const { token } = await tokenOf({ mintInfo: pointerTo(POINTED), pointed: interfaceAccount(MINT, "USD Coin", "USDC") });
    expect(token.status).toBe("scam");
    expect(token.name).toBe("USD Coin");
  });
  it("a pointer to metadata of another mint, or to nothing readable, is not read as this token's name and keeps it unchecked", async () => {
    for (const pointed of [interfaceAccount(OTHER_MINT, "USD Coin", "USDC"), null]) {
      const { token } = await tokenOf({ mintInfo: pointerTo(POINTED), pointed });
      expect(token.status).not.toBe("scam");
      expect(token.status).not.toBe("known");
      // CHANGED (adversary wallet r65): an unreadable name has its own true reason, not the built-in-rules one
      expect(token.reasons).toContain("Its name couldn’t be read in full, so Pawket can’t check it");
    }
  });
});

describe("A devnet RPC cannot produce a mainnet known or verified verdict", () => {
  it("a node whose genesis is devnet, asked for a mainnet check, gives no verdicts and says why", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: await node({ mintInfo: {} }), cg: cgWith() });
    expect(r).toMatchObject({ ok: false, error: { kind: "network" } });
  });
});

describe("A price outage leaves on-chain holdings and scam verdicts visible", () => {
  it("prices down: the token is listed, still a scam, with no local value", async () => {
    const { page, token } = await tokenOf({ mintInfo: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { name: "USD Coin", symbol: "USDC" } }] } }, true);
    expect(page.rate).toBeNull();
    expect(token.status).toBe("scam");
    expect(token.valueLocal).toBeUndefined();
  });
});

describe("Independent metadata fields cannot complete each other's claim or exceed the per-field character limit together", () => {
  it("'Hippo US' from Token-2022 and 'DC Fund' from Metaplex make no USDC claim", async () => {
    const { token } = await tokenOf({ mintInfo: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { name: "Hippo US", symbol: "HUS" } }] }, metaplex: metaplexAccount("DC Fund", "DCF") });
    expect(token.status).not.toBe("scam");
  });
  it("two 150-character names, each within the limit, are not too long together", async () => {
    const long = (c: string) => `${c} ${"Fund ".repeat(29)}`.trim();
    const { token } = await tokenOf({ mintInfo: { mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "tokenMetadata", state: { name: long("Alpha"), symbol: "ALF" } }] }, metaplex: metaplexAccount(long("Beta"), "BTF") });
    expect(token.status).not.toBe("scam");
    expect(token.reasons ?? []).not.toContain("Its name is too long for us to read all of it, so it could hide a claim");
  });
});

describe("Overlong metadata takes bounded work regardless of the size of the middle", () => {
  it("a 4 million character name is judged about as fast as a 600 character one", () => {
    const base = { mint: MINT, network: "devnet" as const, claimedSymbol: "X", mintAuthority: null, freezeAuthority: null, coingecko: { state: "no-data" as const, why: "not-covered" as const } };
    const small = "Ab ".repeat(200);
    const huge = "Ab ".repeat(1_333_333);
    tokenVerdict({ ...base, claimedName: small }); // warm
    const t0 = performance.now();
    const v = tokenVerdict({ ...base, claimedName: huge });
    const took = performance.now() - t0;
    expect(v.status).toBe("scam");
    expect(took).toBeLessThan(100);
  });
});
