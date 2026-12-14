// Codex wallet round 2, P0 (apps/web/src/lib/live/AGENTS.md: "Every source of a name and symbol is read", the pointed
// account read "only when that account describes this mint; otherwise the token is unchecked, never known"). The pointed
// account is a list of entries (type, length, contents); it is walked by each entry's declared length, so bytes inside
// another entry are never read as metadata, and an entry that is not well formed leaves the token unchecked.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it, vi } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { filler, METADATA_TYPE, metadataEntry, tlv } from "./helpers/token-metadata";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const entry = (mint: string, name: string, symbol: string) =>
  metadataEntry(mint, name, symbol);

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

// CHANGED (adversary wallet r65): an unreadable name has its own true reason, not the built-in-rules one
const UNCHECKED = "Its name couldn’t be read in full, so Pawket can’t check it";

describe("the pointed account is read entry by entry", () => {
  it("control: a well-formed entry for this mint named 'Fine' is read and leaves nothing unchecked", async () => {
    const token = await check(entry(MINT, "Fine", "FN"));
    expect(token.name).toBe("Fine");
    expect(token.reasons).not.toContain(UNCHECKED);
  });

  it("control: this mint's entry after an unrelated entry is read (a claim name is a scam)", async () => {
    expect((await check(Buffer.concat([filler(200), entry(MINT, "Claim your airdrop", "X")]))).status).toBe("scam");
  });

  it("a harmless-looking metadata header for this mint inside another entry's contents is not read: the real entry after it is", async () => {
    // the unrelated entry's contents happen to hold a whole metadata entry for this mint named "Fine"
    const inside = tlv(Buffer.alloc(8, 9), Buffer.concat([Buffer.alloc(16), entry(MINT, "Fine", "FN"), Buffer.alloc(16)]));
    const token = await check(Buffer.concat([inside, entry(MINT, "USD Coin", "USDC")]));
    expect(token.status).toBe("scam");
  });

  it("an entry whose name runs past its own declared length is not well formed: unchecked, never known", async () => {
    const good = entry(MINT, "Fine", "FN");
    const short = Buffer.from(good);
    short.writeUInt32LE(64 + 4 + 2, 8); // declared shorter than its name and symbol
    const token = await check(short);
    expect(token.reasons).toContain(UNCHECKED);
  });

  it("an entry declared longer than the account is not well formed: unchecked, never known", async () => {
    const good = entry(MINT, "Fine", "FN");
    const long = Buffer.from(good);
    long.writeUInt32LE(good.length + 500, 8);
    const token = await check(long);
    expect(token.reasons).toContain(UNCHECKED);
  });

  it("a list ended by an all-zero type: an entry after the end is not read", async () => {
    const token = await check(Buffer.concat([Buffer.alloc(20), entry(MINT, "Claim your airdrop", "X")]));
    expect(token.status).not.toBe("scam");
    expect(token.reasons).toContain(UNCHECKED);
  });

  it("a malformed metadata entry before this mint's own does not hide its claim name", async () => {
    const token = await check(Buffer.concat([tlv(METADATA_TYPE, Buffer.alloc(0)), entry(MINT, "USD Coin", "USDC")]));
    expect(token.status).toBe("scam");
  });
});

describe("a malformed metadata entry leaves the token unchecked even when a harmless entry follows", () => {
  it("a zero-length metadata entry, then this mint's entry named 'Fine': never known", async () => {
    const token = await check(Buffer.concat([tlv(METADATA_TYPE, Buffer.alloc(0)), entry(MINT, "Fine", "FN")]));
    expect(token.reasons).toContain(UNCHECKED);
  });
});

// Codex wallet round 2, P1: "where valid metadata cannot be established, the token is unchecked, never known", so a
// failed read of the pointed account costs that token its check, not the whole wallet.
describe("a pointed account read that fails", () => {
  const PLAIN = "So11111111111111111111111111111111111111112";
  function failing(ownName: string | null, again = false): SolanaRpc {
    const account = Buffer.concat([filler(4060), entry(MINT, "Fine", "FN")]); // its mint lies past the first 4096 bytes
    const info = (m: string) =>
      m === MINT
        ? { ...pointer, extensions: [...pointer.extensions, ...(ownName ? [{ extension: "tokenMetadata", state: { name: ownName, symbol: "X" } }] : [])] }
        : { mintAuthority: null, freezeAuthority: null };
    return {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
        send({
          value: f.programId.startsWith("Tokenz")
            ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }]
            : [{ account: { data: { parsed: { info: { mint: PLAIN, tokenAmount: { uiAmountString: "2" } } } } } }],
        }),
      getMultipleAccounts: (keys: string[], o: { encoding: string; dataSlice?: Slice }) => ({
        send: async () => {
          if (o.encoding === "jsonParsed") return { value: keys.map((k) => ({ data: { parsed: { info: info(k) } } })) };
          if (keys.includes(POINTED)) {
            // the first read, or only the read again from where a late entry starts
            if (!again || (o.dataSlice?.offset ?? 0) > 0) throw new Error("timed out");
            return { value: [{ data: [account.subarray(0, 4096).toString("base64"), "base64"] }] };
          }
          return { value: keys.map(() => null) };
        },
      }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
  }
  const page = async (rpc: SolanaRpc) => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc, cg: cg() });
    if (!r.ok) throw new Error(`the whole wallet failed: ${r.error.message}`);
    return r.data;
  };

  for (const again of [false, true]) {
    const which = again ? "the read again from a late entry" : "the first read";
    it(`${which} fails: the wallet still shows every holding, and that token is unchecked`, async () => {
      const p = await page(failing(null, again));
      expect(p.tokens.map((t) => t.id).sort()).toEqual([MINT, PLAIN].sort());
      expect(p.tokens.find((t) => t.id === MINT)!.reasons).toContain(UNCHECKED);
    });
    it(`${which} fails: a scam name in the mint's own metadata is still a scam`, async () => {
      const p = await page(failing("Claim your airdrop", again));
      expect(p.tokens.find((t) => t.id === MINT)!.status).toBe("scam");
    });
  }
});

// Codex wallet round 2, P2: "A person can hide tokens and show them again" (the review brief), after a reload too.
describe("a token hidden before a reload can be shown again", () => {
  it("the wallet sends the held tokens that are hidden, and none it no longer holds", async () => {
    vi.resetModules();
    vi.doMock("@/lib/data/wallet", () => ({
      getWalletAddress: async () => ({ ok: true, data: OWNER }),
      listHiddenTokens: async () => ({ ok: true, data: [MINT, "GoneMint1111111111111111111111111111111111"] }),
      hideToken: async () => ({ ok: true, data: { id: MINT } }),
      unhideToken: async () => ({ ok: true, data: { id: MINT } }),
    }));
    vi.doMock("@/lib/data/profile", () => ({ getProfile: async () => ({ ok: true, data: { currency: "NGN" } }) }));
    vi.doMock("@/lib/live/wallet", () => ({
      checkWallet: async () => ({
        ok: true,
        data: { address: OWNER, currency: "NGN", rate: null, checkedAt: "2026-12-14T00:00:00Z", tokens: [{ id: MINT, status: "known" }, { id: "Plain111", status: "known" }] },
      }),
    }));
    const { loadWallet } = await import("../src/lib/services/wallet/actions");
    const r = await loadWallet();
    expect(r.ok && r.data.tokens.map((t) => t.id)).toEqual(["Plain111"]);
    expect(r.ok && r.data.hidden).toEqual([MINT]);
    vi.doUnmock("@/lib/data/wallet");
    vi.doUnmock("@/lib/data/profile");
    vi.doUnmock("@/lib/live/wallet");
  });

  it("the page starts with the hidden tokens it was sent, and checks the wallet again after showing them", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../src/app/wallet/WalletView.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/setHidden\(d\.hidden \?\? \[\]\)/);
    expect(src).toMatch(/await unhideTokens\(hidden\);[\s\S]{0,200}setAttempt\(/);
  });
});

// Codex wallet round 2, P2: "Known" means passed these checks, not safe or endorsed.
describe("a known token is not presented as safe", () => {
  it("the group that holds known tokens is not headed Safe", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../src/app/wallet/WalletView.tsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/>\s*Safe\s*</);
    expect(src).not.toMatch(/aria-label="Safe"/);
  });
});
