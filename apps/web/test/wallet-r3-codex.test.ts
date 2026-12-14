// Conformance tests for Codex's wallet review, round 3 (a8ef307). Each names the finding it pins.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressEncoder, address as toAddress } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { filler, METADATA_TYPE, metadataEntry, tlv } from "./helpers/token-metadata";
import { tokenVerdict } from "../src/lib/live/verdict";
import { WalletPanel } from "../src/app/wallet/WalletView";

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0 }));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  return {
    ...real,
    useState: (init: unknown) => {
      const i = hooks.at++;
      if (!(i in hooks.slots)) hooks.slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
      return [hooks.slots[i], (v: unknown) => (hooks.slots[i] = typeof v === "function" ? (v as (x: unknown) => unknown)(hooks.slots[i]) : v)];
    },
    useEffect: () => {},
  };
});
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));
vi.mock("@/lib/services/wallet", () => ({
  getWallet: async () => ({}),
  hideToken: async (id: string) => ({ ok: true, id }),
  unhideTokens: async (ids: string[]) => ({ ok: true, ids }),
}));

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const NOW = 1_800_000_000_000;
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
// mainnet, listed under any mint asked about, with $250,000 of liquidity: only what the chain says can hold a token back
const listedCg = () => {
  const f: FetchLike = async (url) => {
    const mint = /tokens\/([^/]+)\//.exec(url)?.[1] ?? /contract\/([^/?]+)/.exec(url)?.[1] ?? MINT;
    if (url.includes("/simple/price")) return reply(simplePrice);
    if (url.includes("/info")) return reply({ data: { attributes: { address: mint, name: "Plain", symbol: "PLN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "plain-coin" } } });
    if (url.includes("/coins/solana/contract/")) return reply({ id: "plain-coin", platforms: { solana: mint } });
    return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
const renounced = { mintAuthority: null, freezeAuthority: null };
const account = (mint: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } });
const pointedNode = (raw: Buffer): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenz") ? [account(MINT)] : [] }),
    getMultipleAccounts: (keys: string[], opt: { encoding: string; dataSlice?: { offset: number; length: number } }) =>
      send({
        value: keys.map((k) => {
          if (opt.encoding === "jsonParsed") return { data: { parsed: { info: { ...renounced, extensions: [{ extension: "metadataPointer", state: { authority: null, metadataAddress: POINTED } }] } } } };
          if (k !== POINTED) return null;
          const part = opt.dataSlice ? raw.subarray(opt.dataSlice.offset, opt.dataSlice.offset + opt.dataSlice.length) : raw;
          return { data: [part.toString("base64"), "base64"] };
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const tokenOf = async (raw: Buffer) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: pointedNode(raw), cg: listedCg(), now: () => NOW });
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

describe("P0: an in-range later external metadata entry supplies its scam verdict", () => {
  it("control: one plain, well-formed entry is known", async () => {
    expect((await tokenOf(metadataEntry(MINT, "Plain", "PLN"))).status).toBe("known");
  });
  it("a plain entry, then a later entry for the mint naming it USDC: scam", async () => {
    const plain = metadataEntry(MINT, "Plain", "PLN");
    expect((await tokenOf(Buffer.concat([plain, filler(400), metadataEntry(MINT, "USDC", "USDC")]))).status).toBe("scam");
  });
  it("an earlier entry for the mint that is incomplete (its name runs past its entry), then a USDC entry: scam", async () => {
    const broken = tlv(METADATA_TYPE, Buffer.concat([Buffer.alloc(32), mintBytes(MINT), u32(500), Buffer.from("Plain")]));
    expect((await tokenOf(Buffer.concat([broken, metadataEntry(MINT, "USDC", "USDC")]))).status).toBe("scam");
  });
});

describe("P1: external metadata truncated after its symbol stays unchecked", () => {
  it("an entry that ends right after its symbol (no uri, no additional metadata) is not known", async () => {
    const short = tlv(METADATA_TYPE, Buffer.concat([Buffer.alloc(32), mintBytes(MINT), str("Plain"), str("PLN")]));
    expect((await tokenOf(short)).status).not.toBe("known");
  });
  it("an entry whose additional metadata list claims more pairs than it holds is not known", async () => {
    const bad = tlv(METADATA_TYPE, Buffer.concat([Buffer.alloc(32), mintBytes(MINT), str("Plain"), str("PLN"), str(""), u32(3), str("k"), str("v")]));
    expect((await tokenOf(bad)).status).not.toBe("known");
  });
  it("control: the same name with a complete tail (uri and one pair) is known", async () => {
    const good = tlv(METADATA_TYPE, Buffer.concat([Buffer.alloc(32), mintBytes(MINT), str("Plain"), str("PLN"), str("https://x.example/m.json"), u32(1), str("k"), str("v")]));
    expect((await tokenOf(good)).status).toBe("known");
  });
});

describe("P1: Circle's verified devnet USDC has a truthful verdict", () => {
  const v = (mint: string) => tokenVerdict({ mint, network: "devnet", claimedName: "USDC", claimedSymbol: "USDC", mintAuthority: null, freezeAuthority: null, coingecko: { state: "no-data", why: "not-covered" } });
  it("Circle's devnet mint is verified and says Pawket's pockets use another asset", () => {
    const r = v("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
    expect(r.status).toBe("verified");
    expect(r.line).toMatch(/Circle’s devnet USDC/);
    expect(r.line).toMatch(/Pawket’s pockets use Pawket test dollars/);
  });
  it("it stays distinct from Pawket's test dollars and from a mint that imitates USDC", () => {
    expect(v("7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z").line).toMatch(/Pawket test dollars, the stand-in/);
    expect(v(MINT).status).toBe("scam");
  });
});

describe("P1: a valid base64 fallback token account appears with its own verdict", () => {
  const RAW_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
  const rawAccount = (owner: string, amount: bigint, state = 1) => {
    const b = Buffer.alloc(165);
    mintBytes(RAW_MINT).copy(b, 0);
    mintBytes(owner).copy(b, 32);
    b.writeBigUInt64LE(amount, 64);
    b[108] = state;
    return { account: { data: [b.toString("base64"), "base64"] } };
  };
  const node = (accounts: unknown[]): SolanaRpc =>
    ({
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenkeg") ? accounts : [] }),
      getMultipleAccounts: (keys: string[], o: { encoding: string; dataSlice?: { offset: number } }) =>
        send({
          value: keys.map(() =>
            o.encoding === "jsonParsed" ? { data: { parsed: { info: renounced } } } : o.dataSlice?.offset === 44 ? { data: [Buffer.from([6]).toString("base64"), "base64"] } : null,
          ),
        }),
      getBalance: () => send({ value: BigInt(0) }),
    }) as unknown as SolanaRpc;
  it("its mint, amount and verdict reach the result, beside a parsed holding", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node([account(MINT), rawAccount(OWNER, 5_000_000n)]), cg: listedCg(), now: () => NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.data.tokens.find((x) => x.id === RAW_MINT);
    expect(t?.amount).toBe(5);
    expect(t?.status).toBe("known");
    expect(r.data.tokens.some((x) => x.id === MINT)).toBe(true);
  });
  it("raw bytes of another owner's account, or of an uninitialized one, are no holding", async () => {
    const OTHER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node([rawAccount(OTHER, 5n), rawAccount(OWNER, 5n, 0)]), cg: listedCg(), now: () => NOW });
    expect(r.ok && r.data.tokens.some((x) => x.id === RAW_MINT)).toBe(false);
  });
});

describe("P2: an overlong field's unchecked middle costs nothing", () => {
  it("a warm verdict on a 20 million character name with no line breaks takes under 100 ms", () => {
    const input = { mint: MINT, network: "mainnet" as const, claimedName: "A".repeat(20_000_000), claimedSymbol: "A", mintAuthority: null, freezeAuthority: null, coingecko: { state: "no-data" as const, why: "not-found" as const } };
    tokenVerdict(input);
    const t = performance.now();
    const r = tokenVerdict(input);
    expect(performance.now() - t).toBeLessThan(100);
    expect(r.status).toBe("scam");
  });
});

describe("P2: a wallet with only an unchecked token is not told it holds a drainer", () => {
  function textOf(n: unknown, out: string[] = []): string[] {
    if (typeof n === "string" || typeof n === "number") out.push(String(n));
    else if (Array.isArray(n)) n.forEach((c) => textOf(c, out));
    else if (n && typeof n === "object") {
      const el = n as { type?: unknown; props?: Record<string, unknown> };
      if (typeof el.type === "function" && el.type.name === "Hero") textOf((el.type as (p: unknown) => unknown)(el.props), out);
      else if (el.props) for (const v of Object.values(el.props)) textOf(v, out);
    }
    return out;
  }
  const page = (tokens: unknown[]) => {
    hooks.slots = [];
    hooks.slots[1] = { address: "A", currency: "NGN", rate: 1, checkedAt: new Date().toISOString(), tokens };
    hooks.slots[3] = [];
    hooks.at = 0;
    return textOf(WalletPanel()).join(" | ");
  };
  it("a skipped unknown token reads as unchecked, with no scam claim, and the lookup cap is stated", () => {
    const text = page([{ id: MINT, symbol: "PLN", name: "Plain", amount: 5, status: "unknown", line: "x", reasons: ["Too many tokens to check them all, so this one was skipped"] }]);
    expect(text).toMatch(/couldn’t check/);
    expect(text).not.toMatch(/looks? like a scam|empty wallets/i);
    expect(text).toMatch(/25 tokens a check at most/);
  });
  it("control: a scam token is still called one", () => {
    expect(page([{ id: MINT, symbol: "FAKE", name: "Free Airdrop", amount: 5, status: "scam", line: "x", reasons: ["y"] }])).toMatch(/looks like a scam/);
  });
});
