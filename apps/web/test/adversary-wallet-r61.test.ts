// Adversary wallet round 61.
//
// Defect 1: a metadata entry that names this mint and holds a readable USDC name, but is cut short before its symbol
// (or declares more bytes than the account holds), is thrown away whole, so the claim is never judged: the token ends
// "unknown", not "scam".
// Rule (apps/web/src/lib/live/AGENTS.md, Code Review Rules): "Scam: a name or symbol that claims to be USDC or USDT ...
// whatever the listing says ... A disguise that keeps such a token from being a scam is P0." and "Every source of a name
// and symbol is read: ... the account its metadata pointer names ... its entry is looked for in the account's first 4 KB
// and read whole from where it starts". The comment on parseInterfaceMetadata (wallet.ts) says a malformed entry can
// "neither hide this mint's name nor make the token look checked": here it hides the name that is plainly there.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { getAddressEncoder, address as toAddress } from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { METADATA_TYPE, tlv } from "./helpers/token-metadata";
import { WalletPanel } from "../src/app/wallet/WalletView";

// React's hooks are replaced by a tiny harness (no DOM here), as wallet-page-real.test.ts and adversary-wallet-r60 do.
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
afterEach(() => {
  hooks.slots.length = 0;
});

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const cg = () => {
  const f: FetchLike = async (url) => (url.includes("/simple/price") ? reply({ error: "down" }, 500) : reply({}, 404));
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
};
const u32 = (n: number) => {
  const l = Buffer.alloc(4);
  l.writeUInt32LE(n);
  return l;
};
const str = (s: string) => {
  const b = Buffer.from(s, "utf8");
  return Buffer.concat([u32(b.length), b]);
};
const mintBytes = Buffer.from(getAddressEncoder().encode(toAddress(MINT)) as Uint8Array);
const head = Buffer.concat([Buffer.alloc(32), mintBytes]);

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
const check = async (account: Buffer) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: node(account), cg: cg() });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens.find((t) => t.id === MINT)!;
};

describe("a USDC name in this mint's metadata entry is judged even when the entry is cut short", () => {
  it("control: name and symbol whole, name USDC: scam", async () => {
    expect((await check(tlv(METADATA_TYPE, Buffer.concat([head, str("USDC"), str("PLN"), str(""), u32(0)])))).status).toBe("scam");
  });
  it("control: name and symbol whole, symbol USDC, no uri after them: scam", async () => {
    expect((await check(tlv(METADATA_TYPE, Buffer.concat([head, str("Plain"), str("USDC")])))).status).toBe("scam");
  });
  it("the entry ends right after the name USDC (no symbol): scam, not unknown", async () => {
    const t = await check(tlv(METADATA_TYPE, Buffer.concat([head, str("USDC")])));
    expect(t.status).toBe("scam");
  });
  it("the symbol claims more bytes than the entry holds, after the name USDC: scam, not unknown", async () => {
    const t = await check(tlv(METADATA_TYPE, Buffer.concat([head, str("USDC"), u32(50), Buffer.from("PLN")])));
    expect(t.status).toBe("scam");
  });
  it("the entry declares more bytes than the account holds, but its name and symbol are there (USDC): scam, not unknown", async () => {
    const whole = tlv(METADATA_TYPE, Buffer.concat([head, str("USDC"), str("USDC"), str("x".repeat(400))]));
    const cut = whole.subarray(0, 12 + 64 + 4 + 4 + 4 + 4 + 20);
    expect(cut.readUInt32LE(8)).toBeGreaterThan(cut.length);
    const t = await check(cut);
    expect(t.status).toBe("scam");
  });
});

// Defect 2: the wallet page's hero says "All clear" and "Every token in your wallet is one Pawket recognises" whenever
// no token is on the list to leave alone, which is also true when the person has hidden the scam tokens they hold
// (hiding removes them from `flagged`), and when the only tokens shown are "known" ones.
// Rule (AGENTS.md): "'Known' means passed these checks, not safe or endorsed." and the task's "the page presents
// 'known' as safe or endorsed"; WalletView.tsx's own comment: "passed the checks, which is not a promise that a token is
// safe". "All clear" is a promise of safety, and "Every token in your wallet" is untrue while a hidden scam token is in it.

/** Every string in a rendered tree, expanding the page's own Hero component (it uses no hooks). */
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
const MINT2 = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const page = (tokens: unknown[], hidden: string[]) => {
  hooks.slots[1] = { address: "A", currency: "NGN", rate: 1, checkedAt: new Date().toISOString(), tokens };
  hooks.slots[3] = hidden;
  hooks.at = 0;
  return textOf(WalletPanel()).join(" | ");
};
describe("the wallet page's hero does not call a wallet clear or recognised when it is not", () => {
  it("a wallet holding only a known token is not told 'All clear'", () => {
    const text = page([{ id: MINT2, symbol: "JUP", name: "Jupiter", amount: 5, status: "known", line: "x" }], []);
    expect(text).toContain("Checked today");
    expect(text).not.toMatch(/all clear/i);
  });
  it("a wallet whose scam token is hidden is not told that every token in it is recognised", () => {
    const text = page([{ id: MINT, symbol: "FAKE", name: "Free Airdrop", amount: 5, status: "scam", line: "x", reasons: ["y"] }], [MINT]);
    expect(text).toMatch(/\b1 \| +hidden\. Nothing was signed/); // the page prints "1" and " hidden." as two pieces
    expect(text).not.toMatch(/every token in your wallet is one pawket recognises/i);
    expect(text).not.toMatch(/all clear/i);
  });
});

// Defect 3 (lowest; a real Metaplex program caps a name at 32 and a symbol at 10, so only an account that is not the
// program's own shows it): parseMetaplex gives up on any string over 200 bytes and returns no name and no symbol, so a
// Metaplex name or symbol over 200 bytes is neither read for a claim nor counted as too long, and the token is not even
// marked unchecked.
// Rule (AGENTS.md): "A name or symbol too long for the checks to read whole (over 256 characters ...) is a scam too" and
// "Every source of a name and symbol is read: ... Metaplex ... Each source is judged on its own".
const metaplexOnly = (name: string, symbol: string): SolanaRpc => {
  const s = (v: string) => Buffer.concat([u32(Buffer.byteLength(v)), Buffer.from(v)]);
  const meta = Buffer.concat([Buffer.alloc(65), s(name), s(symbol)]).toString("base64");
  return {
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenk") ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : { data: [meta, "base64"] })) }),
    getBalance: () => send({ value: BigInt(0) }),
  } as unknown as SolanaRpc;
};
describe("a Metaplex name or symbol over 200 bytes is still judged", () => {
  it("control: a 150 byte name that starts USDC is a scam", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: metaplexOnly("USDC" + "x".repeat(146), "P"), cg: cg() });
    expect(r.ok && r.data.tokens[0]!.status).toBe("scam");
  });
  it("a 304 character name that starts USDC (over 256 characters) is a scam", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: metaplexOnly("USDC" + "x".repeat(300), "P"), cg: cg() });
    expect(r.ok && r.data.tokens[0]!.status).toBe("scam");
  });
});
