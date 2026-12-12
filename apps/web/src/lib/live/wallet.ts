import "server-only";
import {
  address as toAddress,
  createSolanaRpc,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  isAddress,
  type Address,
} from "@solana/kit";
import { createCoinGecko, type CoinGecko } from "@pawket/coingecko";
import type { CurrencyCode, WalletPage, WalletToken } from "@/lib/mock";
import { getRates } from "./rates";
import { LISTING_MAX_AGE_MS, USDC_MINT, tokenVerdict, type CoinGeckoView, type ListingView, type Network } from "./verdict";

// checkWallet: every SPL token account the wallet holds (Token and Token-2022), each given a status.
// Authorities and names come from the chain itself. CoinGecko adds listing, honeypot and liquidity,
// and only for mainnet: its onchain data does not cover devnet, so devnet mints are honestly "unknown".

export const DEVNET_RPC = "https://api.devnet.solana.com";
export const MAINNET_RPC = "https://api.mainnet-beta.solana.com";
/** Each network's genesis hash: the node must be on the network the verdicts are for. */
const GENESIS_HASH: Record<Network, string> = {
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
};
/** The token-metadata interface's account discriminator (the first 8 bytes of sha256 of
 *  "spl_token_metadata_interface:token_metadata"), as a metadata account a Token-2022 pointer names starts its entry. */
const TOKEN_METADATA_DISCRIMINATOR = Buffer.from([112, 132, 90, 90, 11, 88, 157, 87]);
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const METAPLEX_METADATA_PROGRAM = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const MAX_COINGECKO_LOOKUPS = 25;
/** CoinGecko lookups stop after this long, so a slow API cannot hold the whole check (one lookup may overrun it). */
const COINGECKO_BUDGET_MS = 30_000;

export type WalletError = { kind: "bad_address" | "rpc" | "network"; message: string };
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
  /** Each source's name and symbol (Token-2022's own, the account its metadata pointer names, Metaplex), so a claim
   *  cannot hide in a second one; each is judged on its own, so no two can make a claim together. */
  sources: { name: string | null; symbol: string | null }[];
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
const cap = (s: string | null, max: number) => (s === null ? null : [...s.slice(0, 2 * max)].slice(0, max).join(""));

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

/** Reads a token-metadata interface account (the one a Token-2022 metadata pointer may name): its entry's
 *  discriminator, a 4-byte length, the update authority (32), the mint (32), then length-prefixed name and symbol.
 *  Null unless it is that layout and describes `mint`, so another token's metadata cannot be borrowed. */
/** 257 characters of 4 bytes: a field longer than this is too long for the verdict to read whole. */
const FIELD_BYTES = 1028;
/** How much of a pointed account is read: its header and two whole fields, with room before them. */
const POINTED_BYTES = 4096;
/** { from }: the entry starts at `from` but runs past what was read, so it is read again from there (once). */
function parseInterfaceMetadata(base64: string, mint: string): { name: string | null; symbol: string | null } | { from: number } | null {
  const b = Buffer.from(base64, "base64");
  // the first entry that names this mint: an entry for another mint before it is passed over
  let at = -1;
  for (let i = b.indexOf(TOKEN_METADATA_DISCRIMINATOR); i !== -1; i = b.indexOf(TOKEN_METADATA_DISCRIMINATOR, i + 1)) {
    if (i + 76 > b.length) {
      at = i; // its mint lies past what was read
      break;
    }
    if (getAddressDecoder().decode(b.subarray(i + 44, i + 76)) === mint) {
      at = i;
      break;
    }
  }
  if (at === -1) {
    // an entry whose discriminator is cut by the end of what was read: read again from where it starts
    for (let k = 7; k > 0; k--) {
      const from = b.length - k;
      if (from > 0 && b.subarray(from).equals(TOKEN_METADATA_DISCRIMINATOR.subarray(0, k))) return { from };
    }
    return null;
  }
  const cut = at > 0 ? { from: at } : null;
  let o = at + 8 + 4 + 32;
  if (o + 32 > b.length) return cut;
  o += 32;
  // A field longer than FIELD_BYTES is over 256 characters (4 bytes at most each): its start is passed on whole, nothing
  // trimmed or removed (control signs shown as \ufffd), so the verdict finds it too long; nothing after it is read.
  let long = false;
  const read = () => {
    if (o + 4 > b.length) return undefined;
    const len = b.readUInt32LE(o);
    o += 4;
    const take = Math.min(len, FIELD_BYTES);
    if (o + take > b.length) return undefined;
    const s = b.subarray(o, o + take).toString("utf8");
    o += take;
    long = len > FIELD_BYTES;
    return long ? s.replace(/[\u0000-\u001f\u007f]/g, "\ufffd") : clean(s);
  };
  const name = read();
  if (name === undefined) return cut;
  if (long) return { name, symbol: null };
  const symbol = read();
  return symbol === undefined ? cut : { name, symbol };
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
    // A Token-2022 metadata pointer naming an account other than the mint: that account is read too (one batch)
    const infos = chunk.map((_, j) => obj(obj(obj(mintAccounts[j]?.data)?.parsed)?.info));
    const pointers = chunk.map((m, j) => {
      for (const ext of Array.isArray(infos[j]?.extensions) ? (infos[j]!.extensions as unknown[]) : []) {
        const e = obj(ext);
        const to = e?.extension === "metadataPointer" ? obj(e.state)?.metadataAddress : undefined;
        if (typeof to === "string" && to !== m && isAddress(to)) return to;
      }
      return null;
    });
    const named = pointers.filter((p): p is Address => p !== null);
    // only the front of each: an account of any size costs the same, and holds the whole of any name the check reads
    const pointed = named.length ? (await timed(rpc.getMultipleAccounts(named, { encoding: "base64", dataSlice: { offset: 0, length: POINTED_BYTES } }).send())).value : [];
    const pointedAt = new Map(named.map((p, k) => [p as string, pointed[k]] as const));
    // an entry for this mint that starts late and runs past that front is read again from where it starts: one more
    // read of the same size, so it is read whole (its header and two whole fields fit in POINTED_BYTES)
    const parsed = chunk.map((m, j) => {
      const acc = pointers[j] ? pointedAt.get(pointers[j]) : null;
      return acc ? parseInterfaceMetadata(acc.data[0], m) : null;
    });
    await Promise.all(
      parsed.map(async (p, j) => {
        if (!p || !("from" in p)) return;
        const again = (await timed(rpc.getMultipleAccounts([pointers[j]!], { encoding: "base64", dataSlice: { offset: p.from, length: POINTED_BYTES } }).send())).value[0];
        const q = again ? parseInterfaceMetadata(again.data[0], chunk[j]!) : null;
        parsed[j] = q && !("from" in q) ? q : null;
      }),
    );
    chunk.forEach((m, j) => {
      const info = infos[j];
      const f: MintFacts = { mintAuthority: undefined, freezeAuthority: undefined, name: null, symbol: null, sources: [], extensions: [] };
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
          const pause = e?.extension === "pausableConfig" ? obj(e.state) : null;
          // a pause rule nobody holds: harmless while unpaused, and for good once paused
          if (pause && pause.authority === null) {
            if (pause.paused === true) f.extensions.push("pausedForGood");
            else if (pause.paused !== false) f.extensions.push("unreadable");
          } else f.extensions.push(typeof e?.extension === "string" && !second ? e.extension : "unreadable");
          const st = e?.extension === "tokenMetadata" && !second ? obj(e.state) : null;
          if (e?.extension === "tokenMetadata") metadataSeen = true;
          if (st) {
            f.name = clean(typeof st.name === "string" ? st.name : null);
            f.symbol = clean(typeof st.symbol === "string" ? st.symbol : null);
            f.sources.push({ name: f.name, symbol: f.symbol });
          }
        }
      }
      if (pointers[j]) {
        const p = parsed[j];
        // metadata the pointer names but that cannot be read as this mint's: unchecked, so never known
        if (!p || "from" in p) f.extensions.push("unreadable");
        else {
          f.name ??= p.name;
          f.symbol ??= p.symbol;
          f.sources.push(p);
        }
      }
      const meta = metaAccounts[j];
      if (meta) {
        const p = parseMetaplex(meta.data[0]);
        f.name ??= p.name;
        f.symbol ??= p.symbol;
        f.sources.push(p);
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
/** Worst first: a token takes the worst verdict any of its names gets. */
const RANK: Record<WalletToken["status"], number> = { scam: 0, unknown: 1, known: 2, verified: 3 };

export async function checkWallet(addr: string, opts: CheckWalletOptions): Promise<WalletResult> {
  if (!isAddress(addr)) return { ok: false, error: { kind: "bad_address", message: "That isn’t a Solana wallet address." } };
  const owner = toAddress(addr);
  const network = opts.network ?? networkFromEnv();
  const rpc = opts.rpc ?? createSolanaRpc(process.env.SOLANA_RPC_URL || (network === "mainnet" ? MAINNET_RPC : DEVNET_RPC));
  const cg = opts.cg ?? createCoinGecko();
  const now = opts.now ?? Date.now;

  // Prices only add local values: without them every holding and verdict still shows, with no value
  const rates = await getRates(opts.currency, cg);

  let holdings: Holding[];
  let facts: Map<string, MintFacts>;
  let lamports: bigint;
  try {
    // the verified mints and CoinGecko's data are per network: the node must really be on that network
    const genesis = await timed(rpc.getGenesisHash().send());
    if (genesis !== GENESIS_HASH[network]) {
      return { ok: false, error: { kind: "network", message: "Pawket reached a Solana node on another network, so it can’t check this wallet. Try again later." } };
    }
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

  const usdcRate = rates.ok ? rates.data.rate.usdcToLocal : null;
  const tokens: WalletToken[] = [];
  const sol = Number(lamports) / 1e9;
  if (sol > 0) {
    tokens.push({
      id: "sol", symbol: "SOL", name: "Solana", amount: sol, status: "verified",
      line: "Solana’s own coin. A little is kept for network fees.",
      ...(rates.ok ? { valueLocal: round2(sol * rates.data.solToLocal) } : {}),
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
    if (!isUsdc && network === "mainnet") {
      const tooMany = lookups++ >= MAX_COINGECKO_LOOKUPS;
      if (!tooMany && Date.now() < lookupsEnd) {
        cgFacts = await coingeckoView(cg, h.mint);
        view = cgFacts.view;
        if (view.state === "data") listing = await listingView(cg, h.mint, view.coinId !== null, now());
      } else {
        // never asked; the verdict says so (Tether's mint is verified by its address alone, with no reasons)
        view = { state: "no-data", why: tooMany ? "skipped" : "slow" };
      }
    }
    const cgName = clean(cgFacts?.name);
    const cgSymbol = clean(cgFacts?.symbol);
    const name = isUsdc ? (network === "mainnet" ? "USD Coin" : "Pawket test dollars") : cap(f?.name ?? cgName, 60);
    const symbol = isUsdc ? "USDC" : cap(f?.symbol ?? cgSymbol, 12);
    // Every source's name and symbol is judged on its own (Token-2022, its pointer's account, Metaplex, CoinGecko), so
    // none can hide behind another and no two can make a claim together; the token takes the worst verdict, with
    // every reason any of them gives.
    const seen = new Set<string>();
    const sources = [...(f?.sources ?? []), { name: cgName, symbol: cgSymbol }].filter((s) => {
      const k = `${s.name ?? ""}\u0000${s.symbol ?? ""}`;
      if ((!s.name && !s.symbol) || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    // Who controls a token comes from the chain alone: without the chain's answer it stays unknown,
    // so CoinGecko's copy can never make a token look safe.
    const verdicts = (sources.length ? sources : [{ name: null, symbol: null }]).map((s) =>
      tokenVerdict({
        mint: h.mint,
        network,
        claimedName: s.name,
        claimedSymbol: s.symbol,
        mintAuthority: f?.mintAuthority,
        freezeAuthority: f?.freezeAuthority,
        coingecko: view,
        listing,
        extensions: f?.extensions,
      }),
    );
    const v = verdicts.reduce((w, x) => (RANK[x.status] < RANK[w.status] ? x : w));
    const reasons = [...new Set(verdicts.flatMap((x) => (RANK[x.status] === RANK[v.status] ? x.reasons : [])))];
    tokens.push({
      id: h.mint,
      symbol: symbol ?? shortMint(h.mint),
      name: name ?? "Unnamed token",
      amount: h.amount,
      status: v.status,
      line: v.line,
      ...(reasons.length > 0 ? { reasons } : {}),
      ...(isUsdc && usdcRate !== null ? { valueLocal: round2(h.amount * usdcRate) } : {}),
    });
  }

  return { ok: true, data: { address: addr, currency: opts.currency, rate: usdcRate, checkedAt: new Date(now()).toISOString(), tokens } };
}

