import "server-only";
import {
  address as toAddress,
  createSolanaRpc,
  getAddressEncoder,
  getProgramDerivedAddress,
  isAddress,
  type Address,
} from "@solana/kit";
import { createCoinGecko, type CoinGecko } from "@pawket/coingecko";
import type { CurrencyCode, WalletPage, WalletToken } from "@/lib/mock";
import { getRates } from "./rates";
import { LISTING_MAX_AGE_MS, TETHER_USDT_MINT, USDC_MINT, tokenVerdict, type CoinGeckoView, type ListingView, type Network } from "./verdict";

// checkWallet: every SPL token account the wallet holds (Token and Token-2022), each given a status.
// Authorities and names come from the chain itself. CoinGecko adds listing, honeypot and liquidity,
// and only for mainnet: its onchain data does not cover devnet, so devnet mints are honestly "unknown".

export const DEVNET_RPC = "https://api.devnet.solana.com";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const METAPLEX_METADATA_PROGRAM = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const MAX_COINGECKO_LOOKUPS = 25;
/** CoinGecko lookups stop after this long, so a slow API cannot hold the whole check (one lookup may overrun it). */
const COINGECKO_BUDGET_MS = 30_000;

export type WalletError = { kind: "bad_address" | "rpc" | "rates"; message: string };
export type WalletResult = { ok: true; data: WalletPage } | { ok: false; error: WalletError };

export type SolanaRpc = ReturnType<typeof createSolanaRpc>;
export type CheckWalletOptions = {
  currency: CurrencyCode;
  /** Defaults to env SOLANA_NETWORK, then devnet */
  network?: Network;
  rpc?: SolanaRpc;
  cg?: CoinGecko;
  now?: () => number;
};

const networkFromEnv = (): Network => (process.env.SOLANA_NETWORK === "mainnet" ? "mainnet" : "devnet");

type Holding = { mint: string; amount: number };
type MintFacts = {
  mintAuthority: string | null | undefined;
  freezeAuthority: string | null | undefined;
  name: string | null;
  symbol: string | null;
  /** Every name and symbol the chain gives (Token-2022 and Metaplex), so a claim cannot hide in the second one. */
  names: string[];
  symbols: string[];
  /** Token-2022 extension names on the mint; empty for a classic token. */
  extensions: string[];
};

/** Longest wait for one RPC request: a node that never answers ends in a typed error. */
const RPC_DEADLINE_MS = 15_000;
async function timed<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("the network did not answer in time")), RPC_DEADLINE_MS);
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Token names are plain text: drop control characters. The verdict reads the whole name;
 *  only what is shown is capped (`cap`), so a claim cannot hide past the cap. */
const clean = (s: string | null | undefined): string | null => {
  if (typeof s !== "string") return null;
  const t = s.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return t === "" ? null : t;
};
const cap = (s: string | null, max: number) => (s === null ? null : [...s].slice(0, max).join(""));

const shortMint = (m: string) => `${m.slice(0, 4)}…${m.slice(-4)}`;
const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Reads the Metaplex metadata account (name and symbol are length-prefixed strings after 65 bytes). */
function parseMetaplex(base64: string): { name: string | null; symbol: string | null } {
  const b = Buffer.from(base64, "base64");
  let o = 65;
  const read = () => {
    if (o + 4 > b.length) return null;
    const len = b.readUInt32LE(o);
    o += 4;
    if (len > 200 || o + len > b.length) return null;
    const s = b.subarray(o, o + len).toString("utf8");
    o += len;
    return s;
  };
  const name = read();
  const symbol = name === null ? null : read();
  return { name: clean(name), symbol: clean(symbol) };
}

async function readHoldings(rpc: SolanaRpc, owner: Address): Promise<Holding[]> {
  const byMint = new Map<string, number>();
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const res = await timed(rpc.getTokenAccountsByOwner(owner, { programId: toAddress(programId) }, { encoding: "jsonParsed" }).send());
    for (const acc of res.value) {
      const info = acc.account.data.parsed.info;
      const amount = Number(info.tokenAmount.uiAmountString);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      byMint.set(info.mint, (byMint.get(info.mint) ?? 0) + amount);
    }
  }
  return [...byMint].map(([mint, amount]) => ({ mint, amount }));
}

async function readMintFacts(rpc: SolanaRpc, mints: string[]): Promise<Map<string, MintFacts>> {
  const facts = new Map<string, MintFacts>();
  const enc = getAddressEncoder();
  const metaProgram = toAddress(METAPLEX_METADATA_PROGRAM);
  for (let i = 0; i < mints.length; i += 100) {
    const chunk = mints.slice(i, i + 100).map((m) => toAddress(m));
    const mintAccounts = (await timed(rpc.getMultipleAccounts(chunk, { encoding: "jsonParsed" }).send())).value;
    const pdas = await Promise.all(
      chunk.map(async (m) => (await getProgramDerivedAddress({ programAddress: metaProgram, seeds: ["metadata", enc.encode(metaProgram), enc.encode(m)] }))[0]),
    );
    const metaAccounts = (await timed(rpc.getMultipleAccounts(pdas, { encoding: "base64" }).send())).value;
    chunk.forEach((m, j) => {
      const info = obj(obj(obj(mintAccounts[j]?.data)?.parsed)?.info);
      const f: MintFacts = { mintAuthority: undefined, freezeAuthority: undefined, name: null, symbol: null, names: [], symbols: [], extensions: [] };
      if (info) {
        const pick = (v: unknown) => (v === null ? null : typeof v === "string" ? v : undefined);
        f.mintAuthority = pick(info.mintAuthority);
        f.freezeAuthority = pick(info.freezeAuthority);
        // Token-2022 can carry its own name and symbol, in at most one tokenMetadata extension
        let metadataSeen = false;
        // Extensions in any shape but a list cannot be read, so they count as one we can't check.
        if (info.extensions !== undefined && info.extensions !== null && !Array.isArray(info.extensions)) f.extensions.push("unreadable");
        for (const ext of Array.isArray(info.extensions) ? info.extensions : []) {
          const e = obj(ext);
          // An extension the node names in a shape we can't read still counts, as one we can't check, and so
          // does a second tokenMetadata, which a real mint cannot have: its names are not read.
          const second = e?.extension === "tokenMetadata" && metadataSeen;
          f.extensions.push(typeof e?.extension === "string" && !second ? e.extension : "unreadable");
          const st = e?.extension === "tokenMetadata" && !second ? obj(e.state) : null;
          if (e?.extension === "tokenMetadata") metadataSeen = true;
          if (st) {
            f.name = clean(typeof st.name === "string" ? st.name : null);
            f.symbol = clean(typeof st.symbol === "string" ? st.symbol : null);
            if (f.name) f.names.push(f.name);
            if (f.symbol) f.symbols.push(f.symbol);
          }
        }
      }
      const meta = metaAccounts[j];
      if (meta) {
        const p = parseMetaplex(meta.data[0]);
        f.name ??= p.name;
        f.symbol ??= p.symbol;
        if (p.name) f.names.push(p.name);
        if (p.symbol) f.symbols.push(p.symbol);
      }
      facts.set(m, f);
    });
  }
  return facts;
}

/**
 * CoinGecko's coin listing for exactly this Solana mint. Only asked when the token info links a coin, so
 * junk tokens cost no extra call; the token info's coin id itself never establishes the match.
 */
async function listingView(cg: CoinGecko, mint: string, linked: boolean, now: number): Promise<ListingView> {
  if (!linked) return { state: "none" };
  const r = await cg.solanaListing(mint);
  if (!r.ok) return r.error.kind === "http" && r.error.status === 404 ? { state: "none" } : { state: "error" };
  const read = Date.parse(r.data.source.fetchedAt);
  if (!Number.isFinite(read) || Math.abs(now - read) > LISTING_MAX_AGE_MS) return { state: "stale" };
  // Exact, case-sensitive: base58 addresses differ by case.
  return r.data.value.solanaAddress === mint ? { state: "match", coinId: r.data.value.coinId } : { state: "mismatch" };
}

async function coingeckoView(cg: CoinGecko, mint: string): Promise<{ view: CoinGeckoView; name?: string; symbol?: string; mintAuthority?: string | null; freezeAuthority?: string | null }> {
  const [info, pools] = await Promise.all([cg.solanaTokenInfo(mint), cg.solanaTopPools(mint)]);
  if (!info.ok) {
    const missing = info.error.kind === "http" && info.error.status === 404;
    return { view: { state: "no-data", why: missing ? "not-found" : "error" } };
  }
  const t = info.data.value;
  // A failed pools lookup leaves the token info in force (a honeypot flag or a USDC name still counts),
  // but its trading stays unread, so it can never look known.
  const liquidity = pools.ok
    ? pools.data.value.reduce<number | null>((best, p) => (p.liquidityUsd === null ? best : Math.max(best ?? 0, p.liquidityUsd)), null)
    : "unread";
  return {
    view: { state: "data", coinId: t.coingeckoCoinId, isHoneypot: t.isHoneypot, gtVerified: t.gtVerified, liquidityUsd: liquidity },
    name: t.name,
    symbol: t.symbol,
    mintAuthority: t.mintAuthority,
    freezeAuthority: t.freezeAuthority,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function checkWallet(addr: string, opts: CheckWalletOptions): Promise<WalletResult> {
  if (!isAddress(addr)) return { ok: false, error: { kind: "bad_address", message: "That isn’t a Solana wallet address." } };
  const owner = toAddress(addr);
  const network = opts.network ?? networkFromEnv();
  const rpc = opts.rpc ?? createSolanaRpc(process.env.SOLANA_RPC_URL || DEVNET_RPC);
  const cg = opts.cg ?? createCoinGecko();
  const now = opts.now ?? Date.now;

  const rates = await getRates(opts.currency, cg);
  if (!rates.ok) return { ok: false, error: { kind: "rates", message: `No live rate: ${rates.error.message}` } };

  let holdings: Holding[];
  let facts: Map<string, MintFacts>;
  let lamports: bigint;
  try {
    holdings = await readHoldings(rpc, owner);
    [facts, lamports] = await Promise.all([
      readMintFacts(rpc, holdings.map((h) => h.mint)),
      timed(rpc.getBalance(owner).send()).then((r) => r.value),
    ]);
  } catch (e) {
    // only the error's name is logged and nothing of it is shown: an RPC error can carry the node's URL and its key
    console.error("wallet check: Solana read failed:", e instanceof Error ? e.name : typeof e);
    return { ok: false, error: { kind: "rpc", message: "Solana didn’t answer. Try again in a moment." } };
  }

  const usdcRate = rates.data.rate.usdcToLocal;
  const tokens: WalletToken[] = [];
  const sol = Number(lamports) / 1e9;
  if (sol > 0) {
    tokens.push({
      id: "sol", symbol: "SOL", name: "Solana", amount: sol, status: "verified",
      line: "Solana’s own coin. A little is kept for network fees.",
      valueLocal: round2(sol * rates.data.solToLocal),
    });
  }

  let lookups = 0;
  const lookupsEnd = Date.now() + COINGECKO_BUDGET_MS;
  for (const h of holdings) {
    const f = facts.get(h.mint);
    const isUsdc = h.mint === USDC_MINT[network];
    let view: CoinGeckoView = { state: "no-data", why: "not-covered" };
    let cgFacts: Awaited<ReturnType<typeof coingeckoView>> | null = null;
    let listing: ListingView | undefined;
    let skipped = false;
    if (!isUsdc && network === "mainnet") {
      if (lookups++ < MAX_COINGECKO_LOOKUPS && Date.now() < lookupsEnd) {
        cgFacts = await coingeckoView(cg, h.mint);
        view = cgFacts.view;
        if (view.state === "data") listing = await listingView(cg, h.mint, view.coinId !== null, now());
      } else {
        // Tether's mint is verified by its address alone, so it is never reported as skipped.
        skipped = h.mint !== TETHER_USDT_MINT[network];
        view = { state: "no-data", why: "error" };
      }
    }
    const cgName = clean(cgFacts?.name);
    const cgSymbol = clean(cgFacts?.symbol);
    const name = isUsdc ? (network === "mainnet" ? "USD Coin" : "Pawket test dollars") : cap(f?.name ?? cgName, 60);
    const symbol = isUsdc ? "USDC" : cap(f?.symbol ?? cgSymbol, 12);
    // The verdict reads every name and symbol from every source, one per line, so none can hide behind another.
    // At most three lines (Token-2022, Metaplex, CoinGecko), each name once.
    const all = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))].join("\n") || null;
    const claimedName = all([...(f?.names ?? []), cgName]);
    const claimedSymbol = all([...(f?.symbols ?? []), cgSymbol]);
    // Who controls a token comes from the chain alone: without the chain's answer it stays unknown,
    // so CoinGecko's copy can never make a token look safe.
    const v = tokenVerdict({
      mint: h.mint,
      network,
      claimedName,
      claimedSymbol,
      mintAuthority: f?.mintAuthority,
      freezeAuthority: f?.freezeAuthority,
      coingecko: view,
      listing,
      extensions: f?.extensions,
    });
    const reasons = [...v.reasons];
    if (skipped) reasons.push("Too many tokens to check them all, so this one was skipped");
    tokens.push({
      id: h.mint,
      symbol: symbol ?? shortMint(h.mint),
      name: name ?? "Unnamed token",
      amount: h.amount,
      status: v.status,
      line: v.line,
      ...(reasons.length > 0 ? { reasons } : {}),
      ...(isUsdc ? { valueLocal: round2(h.amount * usdcRate) } : {}),
    });
  }

  return { ok: true, data: { address: addr, currency: opts.currency, rate: usdcRate, checkedAt: new Date(now()).toISOString(), tokens } };
}

