// Adversary wallet round 60.
//
// Defect 2 (the second half of this file): "N hidden" counts a token twice when its "Hide it" is pressed twice.
// Spec (task brief and apps/web/src/lib/live/AGENTS.md via the wallet page): "N hidden" must be true: one hidden token is
// "1 hidden". WalletView.tsx's hide() appends every id it is given (setHidden((h) => [...h, ...ids])) and the per-token
// "Hide it" button is not disabled while a hide is in flight, so a second press before the first finishes (a double
// click) stores the id twice: the page says "2 hidden" for one token, and "Show them again" sends the id twice.
//
//
// Defect 1: a malformed metadata entry before this mint's entry makes the token unchecked, unless this mint's entry
// starts late, and so is read again from where it starts.
// Rule (apps/web/src/lib/live/AGENTS.md): "the account its metadata pointer names (only when that account describes
// this mint; otherwise the token is unchecked, never known ...)", and the comment on parseInterfaceMetadata in wallet.ts:
// "`flawed` (unchecked too) when a metadata entry before it is not [well formed], so a malformed entry can neither hide
// this mint's name nor make the token look checked." The same account, with the same entries in the same order, gives
// an unchecked token when this mint's entry starts early and a "known" one when it starts at byte 4089 or later,
// because the second read of the entry starts from a fresh `flawed = false`.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { filler, metadataEntry, tlv, METADATA_TYPE } from "./helpers/token-metadata";
import { WalletPanel } from "../src/app/wallet/WalletView";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const cg = () => {
  const f: FetchLike = async (url) => (url.includes("/simple/price") ? reply({ error: "down" }, 500) : reply({}, 404));
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
};
const metaplex = (name: string, symbol: string) => {
  const s = (v: string) => {
    const b = Buffer.from(v, "utf8");
    const len = Buffer.alloc(4);
    len.writeUInt32LE(b.length);
    return Buffer.concat([len, b]);
  };
  return Buffer.concat([Buffer.alloc(65), s(name), s(symbol)]).toString("base64");
};
type Slice = { offset: number; length: number } | undefined;
function node(opts: { account?: Buffer; own?: { name: string; symbol: string }; meta?: { name: string; symbol: string } }): SolanaRpc {
  const exts: unknown[] = [];
  if (opts.account) exts.push({ extension: "metadataPointer", state: { authority: null, metadataAddress: POINTED } });
  if (opts.own) exts.push({ extension: "tokenMetadata", state: { name: opts.own.name, symbol: opts.own.symbol } });
  const info = { mintAuthority: null, freezeAuthority: null, extensions: exts };
  return {
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenz") ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string; dataSlice?: Slice }) =>
      send({
        value: keys.map((k) => {
          if (o.encoding === "jsonParsed") return { data: { parsed: { info } } };
          if (k === POINTED && opts.account) {
            const part = o.dataSlice ? opts.account.subarray(o.dataSlice.offset, o.dataSlice.offset + o.dataSlice.length) : opts.account;
            return { data: [part.toString("base64"), "base64"] };
          }
          if (!opts.account || k !== POINTED) return opts.meta ? { data: [metaplex(opts.meta.name, opts.meta.symbol), "base64"] } : null;
          return null;
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  } as unknown as SolanaRpc;
}
const check = async (rpc: SolanaRpc) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc, cg: cg() });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens.find((t) => t.id === MINT)!;
};


// mainnet, the token is listed on CoinGecko under this exact mint, so only the unchecked metadata keeps it from "known"
const JUP = MINT;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
const NOW = 1_800_000_000_000;
const listedCg = () => {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply(simplePrice);
    if (url.includes("/info")) return reply({ data: { attributes: { address: JUP, name: "Plain", symbol: "PLN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "plain-coin" } } });
    if (url.includes("/coins/solana/contract/")) return reply({ id: "plain-coin", platforms: { solana: JUP } });
    return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
const checkListed = async (account: Buffer) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node({ account }), cg: listedCg(), now: () => NOW });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens.find((t) => t.id === MINT)!;
};
/** A metadata entry too short to hold a name and symbol: not well formed. */
const malformed = () => tlv(METADATA_TYPE, Buffer.alloc(40));
// CHANGED (adversary wallet r65): an unreadable name has its own true reason, not the built-in-rules one
const UNREADABLE = "Its name couldn’t be read in full, so Pawket can’t check it";

describe("a malformed metadata entry before this mint's entry leaves the token unchecked wherever the entry starts", () => {
  it("control: the entry is early: unchecked, so not known", async () => {
    const t = await checkListed(Buffer.concat([malformed(), metadataEntry(MINT, "Plain", "PLN")]));
    expect(t.status).toBe("unknown");
    expect(t.reasons).toContain(UNREADABLE);
  });
  it("control: the entry is early and well formed behind a plain filler: known", async () => {
    const t = await checkListed(Buffer.concat([filler(52), metadataEntry(MINT, "Plain", "PLN")]));
    expect(t.status).toBe("known");
  });
  for (const lead of [4040, 4089]) {
    it(`the entry starts at ${lead}, after a malformed entry: still unchecked, not known`, async () => {
      const first = malformed();
      const t = await checkListed(Buffer.concat([first, filler(lead - first.length), metadataEntry(MINT, "Plain", "PLN")]));
      expect(t.status).toBe("unknown");
      expect(t.reasons).toContain(UNREADABLE);
    });
  }
});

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
const unhidden = vi.hoisted(() => [] as string[][]);
const hideCalls = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/services/wallet", () => ({
  getWallet: async () => ({}),
  hideToken: async (id: string) => {
    hideCalls.push(id);
    await new Promise((r) => setTimeout(r, 5));
    return { ok: true, id };
  },
  unhideTokens: async (ids: string[]) => (unhidden.push(ids), { ok: true, ids }),
}));


afterEach(() => {
  hooks.slots.length = 0;
  unhidden.length = 0;
  hideCalls.length = 0;
});
const render = () => {
  hooks.at = 0;
  return WalletPanel();
};
/** Every string and number in the tree, and every element's props, walked. */
function walk(n: unknown, visit: (o: Record<string, unknown>) => void, text: string[] = []): string[] {
  if (typeof n === "string" || typeof n === "number") text.push(String(n));
  else if (Array.isArray(n)) n.forEach((c) => walk(c, visit, text));
  else if (n && typeof n === "object") {
    visit(n as Record<string, unknown>);
    for (const v of Object.values(n as object)) walk(v, visit, text);
  }
  return text;
}
const hideButtonOf = (tree: unknown) => {
  let found: (() => Promise<void>) | null = null;
  walk(tree, (o) => {
    if (o.type === "button" && JSON.stringify((o.props as { children?: unknown })?.children ?? "").includes("Hide it")) found = (o.props as { onClick: () => Promise<void> }).onClick;
  });
  return found as (() => Promise<void>) | null;
};

describe("N hidden is true after a double press on Hide it", () => {
  it("one scam token, Hide it pressed twice before the first save returns: the page says 1 hidden and un-hides it once", async () => {
    hooks.slots[1] = {
      address: "A", currency: "NGN", rate: 1, checkedAt: new Date().toISOString(),
      tokens: [{ id: MINT, symbol: "FAKE", name: "Free Airdrop", amount: 5, status: "scam", line: "x", reasons: ["y"] }],
    };
    const button = hideButtonOf(render());
    expect(button, "the Hide it button of the flagged token").not.toBeNull();
    await Promise.all([button!(), button!()]);
    let shown: unknown;
    walk(render(), (o) => {
      const props = o.props as { role?: string; children?: unknown[] } | undefined;
      if (props?.role === "status" && Array.isArray(props.children)) shown = props.children.find((c) => typeof c === "number");
    });
    // the count the page prints in "N hidden. Nothing was signed or sent."
    expect(shown).toBe(1);
    expect(hooks.slots[3]).toEqual([MINT]);
  });
});
