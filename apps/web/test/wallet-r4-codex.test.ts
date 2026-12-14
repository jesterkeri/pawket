// Conformance tests for Codex's wallet review, round 4 (c936513). Each names the finding it pins.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressEncoder, address as toAddress } from "@solana/kit";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { filler, METADATA_TYPE, metadataEntry, tlv } from "./helpers/token-metadata";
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
const page = (tokens: unknown[]) => {
  hooks.slots = [];
  hooks.slots[1] = { address: "A", currency: "NGN", rate: null, checkedAt: new Date().toISOString(), tokens };
  hooks.slots[3] = [];
  hooks.at = 0;
  return renderToStaticMarkup(createElement(WalletPanel));
};

describe("P2 (#1): each verified dollar row says which one funds Pawket pockets", () => {
  it("Circle's devnet USDC and Pawket test dollars each show their own explanation", () => {
    const html = page([
      { id: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", symbol: "USDC", name: "USDC", amount: 5, status: "verified", line: "Circle’s devnet USDC, the verified mint. Pawket’s pockets use Pawket test dollars instead, so they don’t hold this." },
      { id: "7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z", symbol: "USDC", name: "Pawket test dollars", amount: 50, status: "verified", line: "Pawket test dollars, the stand-in for USDC on devnet." },
    ]);
    expect(html).toContain("Pawket’s pockets use Pawket test dollars instead");
    expect(html).toContain("Pawket test dollars, the stand-in");
  });
});

describe("P2 (#2): a missing price is not shown as worthless", () => {
  it("a verified holding without a quote does not say 'No value'", () => {
    const html = page([{ id: "sol", symbol: "SOL", name: "Solana", amount: 1, status: "verified", line: "Solana’s own coin." }]);
    expect(html).toContain("Solana");
    expect(html).not.toContain("No value");
  });
});

describe("P1 (#4): an overlong field stays overlong through the wallet's cleanup", () => {
  it("a 300-character name of spaces and control signs around 'Plain' is a scam, not a short clean name", async () => {
    const padded = " ".repeat(150) + "Plain" + "\u0001".repeat(150);
    expect((await tokenOf(metadataEntry(MINT, padded, "PLN"))).status).toBe("scam");
  });
  it("control: the same name without padding is known", async () => {
    expect((await tokenOf(metadataEntry(MINT, "Plain", "PLN"))).status).toBe("known");
  });
});

describe("P0 (#3): a later entry with an empty name still has its symbol judged", () => {
  it("a plain entry, then a later entry for the mint with no name and symbol USDC: scam", async () => {
    const later = tlv(METADATA_TYPE, Buffer.concat([Buffer.alloc(32), mintBytes(MINT), str(""), str("USDC"), str(""), u32(0)]));
    expect((await tokenOf(Buffer.concat([metadataEntry(MINT, "Plain", "PLN"), filler(100), later]))).status).toBe("scam");
  });
});
