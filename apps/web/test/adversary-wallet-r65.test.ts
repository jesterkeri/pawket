// Adversary wallet round 65, against 2f5a578.
//
// Spec (apps/web/src/lib/live/AGENTS.md, Code Review Rules, and the task brief): "known" only when everything the check
// reads about a token is well formed, belongs to that mint and passes; anything it cannot read in full or that is
// malformed leaves the token unchecked, never known; a scam claim in a name or symbol is never hidden; one bad token or
// account never hides or breaks the others. AGENTS.md: "Every source of a name and symbol is read: ... the account its
// metadata pointer names".
//
// Defect 1: only the FIRST usable metadataPointer extension is followed. wallet.ts's `pointers` returns on the first
// valid address, so a second metadataPointer (a shape the same file already refuses to trust for tokenMetadata: "a second
// tokenMetadata, which a real mint cannot have") is never read and never judged: a claim in the account it names is lost,
// and a second pointer whose address is garbage does not even leave the token unchecked. The token ends "known".
//
// Defect 2: one token account whose parsed mint is not an address ends the whole check ("Solana didn't answer"), where an
// account the node did not parse at all is already passed over (r63). "one bad token or account never hides or breaks the
// others".
//
// Defect 3: a token whose name record cannot be read is told it "has extra built-in rules we can't check". wallet.ts marks an
// unreadable Metaplex record, an unreadable or missing pointed account and a garbled pointer by pushing the pseudo-extension
// "unreadable", and verdict.ts turns every extension it does not know into that sentence. A classic SPL mint has no
// extensions at all, so the sentence is untrue for it. Rule: AGENTS.md "Reasons are plain English, true for the token";
// task spec "the page's words are true".
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";
import { metadataEntry } from "./helpers/token-metadata";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const POINTED_A = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const POINTED_B = "So11111111111111111111111111111111111111112";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const simplePrice = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
// mainnet, listed on CoinGecko under any mint asked about, with $250,000 of liquidity: only what the chain says can hold it back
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
type Opts = {
  /** token accounts the node returns for the Token-2022 program */
  accounts?: unknown[];
  /** mint account info by mint (every mint gets `renounced` when absent) */
  infoOf?: (mint: string) => unknown;
  /** raw bytes of the accounts a pointer may name */
  pointed?: Record<string, Buffer>;
};
const account = (mint: string) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } });
const node = (o: Opts): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenz") ? (o.accounts ?? [account(MINT)]) : [] }),
    getMultipleAccounts: (keys: string[], opt: { encoding: string; dataSlice?: { offset: number; length: number } }) =>
      send({
        value: keys.map((k) => {
          if (opt.encoding === "jsonParsed") return { data: { parsed: { info: o.infoOf ? o.infoOf(k) : renounced } } };
          const raw = o.pointed?.[k];
          if (!raw) return null;
          const part = opt.dataSlice ? raw.subarray(opt.dataSlice.offset, opt.dataSlice.offset + opt.dataSlice.length) : raw;
          return { data: [part.toString("base64"), "base64"] };
        }),
      }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const run = async (o: Opts) => checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: node(o), cg: listedCg(), now: () => NOW });
const renounced = { mintAuthority: null, freezeAuthority: null };
const ptr = (metadataAddress: unknown) => ({ extension: "metadataPointer", state: { authority: null, metadataAddress } });

describe("defect 1: a second metadataPointer is not read, so a claim it names (or a garbage address) leaves the token known", () => {
  const plain = metadataEntry(MINT, "Plain", "PLN");
  it("control: one pointer to an account naming the token 'Plain': known", async () => {
    const r = await run({ infoOf: () => ({ ...renounced, extensions: [ptr(POINTED_A)] }), pointed: { [POINTED_A]: plain } });
    expect(r.ok && r.data.tokens.find((t) => t.id === MINT)!.status).toBe("known");
  });
  it("control: one pointer to an account naming the token 'USDC': a scam", async () => {
    const r = await run({ infoOf: () => ({ ...renounced, extensions: [ptr(POINTED_B)] }), pointed: { [POINTED_B]: metadataEntry(MINT, "USDC", "USDC") } });
    expect(r.ok && r.data.tokens.find((t) => t.id === MINT)!.status).toBe("scam");
  });
  it("two pointers, the first to a plain account and the second to an account naming it 'USDC': not known", async () => {
    const r = await run({
      infoOf: () => ({ ...renounced, extensions: [ptr(POINTED_A), ptr(POINTED_B)] }),
      pointed: { [POINTED_A]: plain, [POINTED_B]: metadataEntry(MINT, "USDC", "USDC") },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens.find((t) => t.id === MINT)!.status).not.toBe("known");
  });
  it("two pointers, the first to a plain account and the second naming something that is not an address: not known", async () => {
    const r = await run({
      infoOf: () => ({ ...renounced, extensions: [ptr(POINTED_A), ptr("not-an-address")] }),
      pointed: { [POINTED_A]: plain },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens.find((t) => t.id === MINT)!.status).not.toBe("known");
  });
});

describe("defect 2: one token account with a mint that is not an address does not end the check for the others", () => {
  it("control: the good token alone is shown", async () => {
    const r = await run({ accounts: [account(MINT)] });
    expect(r.ok && r.data.tokens.map((t) => t.id)).toEqual([MINT]);
  });
  it("a second account whose parsed mint is not an address: the good token is still shown", async () => {
    const r = await run({ accounts: [account("not-a-mint"), account(MINT)] });
    expect(r.ok).toBe(true);
    expect(r.ok && r.data.tokens.map((t) => t.id)).toContain(MINT);
  });
});

describe("defect 3: an unreadable name record is not described as 'extra built-in rules'", () => {
  const u32 = (n: number) => {
    const l = Buffer.alloc(4);
    l.writeUInt32LE(n);
    return l;
  };
  // a classic Token-program mint (no extensions at all) whose Metaplex record ends before its symbol is read
  const cut = Buffer.concat([Buffer.alloc(65), u32(5), Buffer.from("Plain")]);
  const withMetaplex = (raw: Buffer): Opts & { raw: Buffer } => ({ raw, infoOf: () => renounced });
  const nodeWithMetaplex = (raw: Buffer): SolanaRpc => {
    const base = node(withMetaplex(raw)) as unknown as { getMultipleAccounts: (k: string[], o: { encoding: string }) => unknown };
    return new Proxy(base, {
      get: (t, k) =>
        k === "getMultipleAccounts"
          ? (keys: string[], o: { encoding: string }) => (o.encoding === "jsonParsed" ? t.getMultipleAccounts(keys, o) : send({ value: keys.map(() => ({ data: [raw.toString("base64"), "base64"] })) }))
          : Reflect.get(t, k),
    }) as unknown as SolanaRpc;
  };
  it("a classic mint (no extensions) with a Metaplex record cut short: unchecked, and no reason claims it has built-in rules", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: nodeWithMetaplex(cut), cg: listedCg(), now: () => NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.data.tokens.find((x) => x.id === MINT)!;
    expect(t.status).toBe("unknown");
    expect(t.reasons ?? []).not.toContain("It has extra built-in rules we can’t check");
  });
});
