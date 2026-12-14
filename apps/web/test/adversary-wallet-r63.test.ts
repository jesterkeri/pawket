// Adversary wallet round 63.
//
// Defect 1: one token account the node cannot parse (jsonParsed falls back to base64 for it) makes readHoldings throw on
// `acc.account.data.parsed.info`, and the whole wallet check ends in the "Solana didn't answer" error: every other token
// and holding vanishes with it.
// Rule (task spec): "one bad token never hides or breaks the others" and "checkWallet never throws / anything it cannot
// read ... leaves the token unchecked, never known". Documented node behaviour (Solana JSON RPC docs, getTokenAccountsByOwner,
// encoding): "jsonParsed ... If jsonParsed is requested but a parser cannot be found, the field falls back to base64
// encoding, detectable when the data field is type <string>." The mint side already copes (readMintFacts reads
// `obj(obj(obj(account?.data)?.parsed)?.info)` and gives "We couldn't read who controls it"); the holdings side does not.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it } from "vitest";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const GOOD = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const NOW = 1_800_000_000_000;
const cg = () => {
  const f: FetchLike = async (url) =>
    url.includes("/simple/price")
      ? reply({ "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } })
      : reply({}, 404);
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
const good = { account: { data: { parsed: { info: { mint: GOOD, tokenAmount: { uiAmountString: "5" } } } } } };
// a token account the node could not parse: its data comes back as [base64, "base64"], not as { parsed }
const unparsed = { account: { data: ["AAAA", "base64"] } };
const node = (accounts: unknown[]): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) => send({ value: f.programId.startsWith("Tokenk") ? accounts : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;

describe("one token account the node could not parse does not end the whole wallet check", () => {
  it("control: the good token alone is checked and shown", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: node([good]), cg: cg(), now: () => NOW });
    expect(r.ok).toBe(true);
    expect(r.ok && r.data.tokens.map((t) => t.id)).toEqual([GOOD]);
  });
  it("a second account whose data is not parsed: the check still answers, and the good token is still shown", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: node([unparsed, good]), cg: cg(), now: () => NOW });
    expect(r.ok).toBe(true);
    expect(r.ok && r.data.tokens.map((t) => t.id)).toContain(GOOD);
  });
});

// Defect 2 (wording, lowest): on devnet the one "verified" USDC is Pawket's own test dollars, so a copy of Circle's real
// devnet USDC (mint 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU, Circle's published devnet USDC, also kept as
// USDC_MINT_DEVNET in src/lib/mock/index.ts) is rightly not "verified" and, named USDC, is flagged. But the headline the
// page prints for it says "Looks like USDC, but it isn't Circle's", which is untrue of this mint: it is Circle's.
// Rule (task spec): "the page's words are true on devnet and mainnet"; AGENTS.md: reasons are "plain English, true for the
// token". The status stays "scam" (the rule is "whatever the listing says"); only the claim about who issued it is wrong.
const CIRCLE_DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const named = (mint: string, name: string, symbol: string): SolanaRpc => {
  const s = (v: string) => Buffer.concat([Buffer.from([Buffer.byteLength(v), 0, 0, 0]), Buffer.from(v)]);
  const meta = Buffer.concat([Buffer.alloc(65), s(name), s(symbol)]).toString("base64");
  return {
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenk") ? [{ account: { data: { parsed: { info: { mint, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null } } } } : { data: [meta, "base64"] })) }),
    getBalance: () => send({ value: BigInt(0) }),
  } as unknown as SolanaRpc;
};
describe("on devnet Circle's own devnet USDC is not told it 'isn't Circle's'", () => {
  // CHANGED (Codex wallet r3, P1): Circle's devnet USDC is Circle's verified mint, so it is verified, not flagged; its line
  // says Pawket's pockets use the test dollars instead
  it("the mint is verified as Circle's devnet USDC", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: named(CIRCLE_DEVNET_USDC, "USDC", "USDC"), cg: cg(), now: () => NOW });
    expect(r.ok && r.data.tokens[0]!.status).toBe("verified");
  });
  it("the line it is shown does not say the token is not Circle's", async () => {
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: named(CIRCLE_DEVNET_USDC, "USDC", "USDC"), cg: cg(), now: () => NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tokens[0]!.line).not.toMatch(/isn.t Circle.s/);
  });
});

// Defect 3 (lowest; needs a node that returns a Metaplex or Token-2022 metadata record in a shape the programs never
// write): a metadata record that cannot be read in full leaves the token "known" when it is a Metaplex account or the
// Token-2022 mint's own tokenMetadata, but "unchecked" when it is the account a metadata pointer names.
// Rule (task spec): "a token is 'known' only when everything the check reads about it is well formed ...; anything it
// cannot read in full or that is malformed leaves the token unchecked, never known"; wallet.ts's own comment on
// parseInterfaceMetadata: "a malformed entry can neither hide this mint's name nor make the token look checked".
const MINT = GOOD;
const listedCg = () => {
  const f: FetchLike = async (url) => {
    if (url.includes("/simple/price")) return reply({ "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } });
    if (url.includes("/info")) return reply({ data: { attributes: { address: MINT, name: "Plain", symbol: "PLN", decimals: 6, mint_authority: null, freeze_authority: null, is_honeypot: false, gt_verified: true, coingecko_coin_id: "plain-coin" } } });
    if (url.includes("/coins/solana/contract/")) return reply({ id: "plain-coin", platforms: { solana: MINT } });
    return reply({ data: [{ attributes: { address: "p", name: "p", volume_usd: { h24: "1" }, reserve_in_usd: "250000" } }] });
  };
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => NOW });
};
const listedNode = (info: unknown, metaplex: Buffer | null): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenz") ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: string[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info } } } : metaplex ? { data: [metaplex.toString("base64"), "base64"] } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const statusOf = async (info: unknown, metaplex: Buffer | null) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "mainnet", rpc: listedNode(info, metaplex), cg: listedCg(), now: () => NOW });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens.find((t) => t.id === MINT)!.status;
};
const renounced = { mintAuthority: null, freezeAuthority: null };
describe("a metadata record read only in part never leaves a listed token known", () => {
  it("control: a whole Metaplex record with a plain name: known", async () => {
    const s = (v: string) => Buffer.concat([Buffer.from([v.length, 0, 0, 0]), Buffer.from(v)]);
    expect(await statusOf(renounced, Buffer.concat([Buffer.alloc(65), s("Plain"), s("PLN")]))).toBe("known");
  });
  it("a Metaplex name that claims 200 bytes in an account that holds 5 of them: not known", async () => {
    const lying = Buffer.concat([Buffer.alloc(65), Buffer.from([200, 0, 0, 0]), Buffer.from("Plain")]);
    expect(await statusOf(renounced, lying)).not.toBe("known");
  });
  it("a Metaplex account that ends before its name: not known", async () => {
    expect(await statusOf(renounced, Buffer.alloc(70))).not.toBe("known");
  });
  it("the mint's own tokenMetadata whose state the node gives no name or symbol in: not known", async () => {
    expect(await statusOf({ ...renounced, extensions: [{ extension: "tokenMetadata", state: null }] }, null)).not.toBe("known");
  });
});
