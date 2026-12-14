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
import { LISTING_MAX_AGE_MS, TETHER_USDT_MINT, USDC_MINT, tokenVerdict, type CoinGeckoView, type ListingView, type Network } from "./verdict";

// checkWallet: every SPL token account the wallet holds (Token and Token-2022), each given a status.
// Authorities come from the chain itself; names from the chain and CoinGecko, every source judged. CoinGecko adds listing, honeypot and liquidity,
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

/** Token names are plain text: drop control characters. The verdict reads a field of up to 256 characters whole; a
 *  longer one is a scam by its length and is judged on a bounded part (AGENTS.md, round 5). What is shown is capped
 *  separately (`cap`), so a claim the verdict read cannot hide past the display cap. */
const clean = (s: string | null | undefined): string | null => {
  if (typeof s !== "string") return null;
  // over 256 characters is a scam by length alone: keep it too long (control signs shown, never dropped), and read a
  // bounded part, so a name padded with spaces or control signs cannot clean down to a short one
  if (s.length > 256 && [...s.slice(0, 2048)].length > 256) return s.slice(0, 2048).replace(/[\u0000-\u001f\u007f]/g, "\ufffd");
  const t = s.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return t === "" ? null : t;
};
/** The part of a field a record does hold: control signs shown as \ufffd, so it is judged as it would show. */
const partial = (bytes: Buffer): string | null => clean(bytes.toString("utf8").replace(/[\u0000-\u001f\u007f]/g, "\ufffd"));
const cap = (s: string | null, max: number) => (s === null ? null : [...s.slice(0, 2 * max)].slice(0, max).join(""));

const shortMint = (m: string) => `${m.slice(0, 4)}…${m.slice(-4)}`;
const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Reads the Metaplex metadata account (name and symbol are length-prefixed strings after 65 bytes). A string longer
 *  than FIELD_BYTES is read as the interface account's is: its start whole, so the verdict finds it too long. */
function parseMetaplex(base64: string): { name: string | null; symbol: string | null; flawed: boolean } {
  const b = Buffer.from(base64, "base64");
  let o = 65;
  let long = false;
  // a record that ends before a field it holds is not well formed: what it does hold is still judged, unchecked
  let flawed = false;
  const read = () => {
    if (o + 4 > b.length) return (flawed = true), null;
    const len = b.readUInt32LE(o);
    o += 4;
    const take = Math.min(len, FIELD_BYTES);
    // a field that runs past the record: what it does hold is still judged, and nothing after it is read
    if (o + take > b.length) {
      flawed = true;
      long = true;
      return partial(b.subarray(o, b.length));
    }
    const s = b.subarray(o, o + take).toString("utf8");
    o += take;
    long = len > FIELD_BYTES;
    return s;
  };
  const name = read();
  if (long) return { name: name === null ? null : name.replace(/[\u0000-\u001f\u007f]/g, "\ufffd"), symbol: null, flawed };
  const symbol = name === null ? null : read();
  if (long) return { name: clean(name), symbol: symbol === null ? null : symbol.replace(/[\u0000-\u001f\u007f]/g, "\ufffd"), flawed };
  return { name: clean(name), symbol: clean(symbol), flawed };
}

/** 257 characters of 4 bytes: a field longer than this is too long for the verdict to read whole. */
const FIELD_BYTES = 1028;
/** How much of a pointed account is read: its header and two whole fields, with room before them. Entries that
 *  start past this are not looked for. */
const POINTED_BYTES = 4096;
const ZERO_DISCRIMINATOR = Buffer.alloc(8);

/** Reads a token-metadata interface account (the one a Token-2022 metadata pointer may name). It is a list of
 *  entries, each an 8-byte type, a 4-byte length and that many bytes; an all-zero type ends the list. The metadata
 *  entry holds the update authority (32), the mint (32), then length-prefixed name and symbol. The list is walked by
 *  each entry's declared length, and a field is read only inside its own entry, so bytes inside another entry are never
 *  taken for metadata. Null (unchecked) unless an entry starting in the first POINTED_BYTES describes `mint` and is
 *  well formed, so another token's metadata cannot be borrowed; `flawed` (unchecked too) when a metadata entry before
 *  it is not, so a malformed entry can neither hide this mint's name nor make the token look checked.
 *  `b` holds the account from byte `start` (a later read); `{ from }`: the entry starting there runs past what was
 *  read, so it is read again from there (once). `reach`: the entry for this mint runs past what was read, so whether
 *  the account really holds it up to that byte is not known yet (the caller reads that byte). */
function parseInterfaceMetadata(
  base64: string,
  mint: string,
  start = 0,
  flawedBefore = false,
): { name: string | null; symbol: string | null; flawed: boolean; reach?: number; later: Named[] } | { from: number; flawed: boolean } | null {
  const b = Buffer.from(base64, "base64");
  // a slice shorter than asked for is the end of the account; a full one may have more after it
  const more = b.length >= POINTED_BYTES;
  // a metadata entry that is not well formed is passed over, and leaves the token unchecked whatever follows it,
  // including across the read again from a late entry
  let flawed = flawedBefore;
  const cut = (o: number) => (more && o > 0 ? { from: start + o, flawed } : null);
  for (let o = 0; start + o < POINTED_BYTES; ) {
    if (o + 12 > b.length) return cut(o);
    const type = b.subarray(o, o + 8);
    if (type.equals(ZERO_DISCRIMINATOR)) return null;
    const len = b.readUInt32LE(o + 8);
    const end = o + 12 + len;
    if (!type.equals(TOKEN_METADATA_DISCRIMINATOR)) {
      o = end;
      continue;
    }
    if (len < 64 + 4 + 4) {
      flawed = true;
      o = end;
      continue;
    }
    if (o + 12 + 64 > b.length) return cut(o);
    if (getAddressDecoder().decode(b.subarray(o + 44, o + 76)) !== mint) {
      o = end;
      continue;
    }
    // An entry for this mint that is not well formed (it runs past the account, or a field runs past it) leaves the
    // token unchecked, and whatever name and symbol it does hold are still judged, so a broken entry cannot hide a
    // claim. A field longer than FIELD_BYTES is over 256 characters (4 bytes at most each): its start is passed on
    // whole, nothing trimmed or removed (control signs shown as \ufffd), so the verdict finds it too long; nothing
    // after it is read.
    if (end > b.length && !more) flawed = true;
    const reach = end > b.length && more ? start + end : undefined;
    let at = o + 76;
    let long = false;
    // a string, or undefined: it runs past what was read (read again from the entry), or false: past its entry
    // a string; undefined: it runs past what was read (read again from the entry); false: there is no field at all;
    // { part }: the field runs past its entry or the account, and `part` is what it does hold (judged, unchecked)
    const read = (): string | null | undefined | false | { part: string | null } => {
      if (at + 4 > end) return false;
      if (at + 4 > b.length) return more ? undefined : false;
      const flen = b.readUInt32LE(at);
      at += 4;
      const take = Math.min(flen, FIELD_BYTES);
      const held = (to: number) => ({ part: partial(b.subarray(at, Math.min(to, b.length, at + FIELD_BYTES))) });
      if (at + flen > end) return held(end);
      if (at + take > b.length) return more ? undefined : held(b.length);
      const str = b.subarray(at, at + take).toString("utf8");
      at += take;
      long = flen > FIELD_BYTES;
      return long ? str.replace(/[\u0000-\u001f\u007f]/g, "\ufffd") : clean(str);
    };
    // A second entry for this mint later in the list could hold another name: which one is real is not known, so the
    // token is unchecked, and every later entry's name and symbol are judged too (a scam in any of them is found)
    const done = (r: { name: string | null; symbol: string | null; flawed: boolean }) => {
      const l = laterFor(b, mint, end, start);
      return { ...r, flawed: r.flawed || l.flawed, later: l.sources, ...(reach !== undefined ? { reach } : {}) };
    };
    const name = read();
    if (name === undefined) return cut(o);
    if (name === false) {
      flawed = true;
      o = end;
      continue;
    }
    if (typeof name === "object" && name !== null) return done({ name: name.part, symbol: null, flawed: true });
    const symbol = long ? null : read();
    if (symbol === undefined) return cut(o);
    if (symbol === false) return done({ name, symbol: null, flawed: true });
    if (typeof symbol === "object" && symbol !== null) return done({ name, symbol: symbol.part, flawed: true });
    // the rest of a well-formed entry: a length-prefixed uri, then a counted list of key and value strings, all inside
    // the entry; an entry that stops short of them, or whose tail lies past what was read, is not known to be well formed
    if (!long && framedTail(b, at, end) !== true) flawed = true;
    return done({ name, symbol, flawed });
  }
  return null;
}

type Named = { name: string | null; symbol: string | null };

/** true: the uri and additional metadata after the symbol at `at` are framed inside the entry ending at `end`; false:
 *  they are not; undefined: they run past what was read, so it is not known. */
function framedTail(b: Buffer, at: number, end: number): boolean | undefined {
  const u32 = (q: number) => (q + 4 > end ? false : q + 4 > b.length ? undefined : b.readUInt32LE(q));
  const uri = u32(at);
  if (typeof uri !== "number") return uri;
  let q = at + 4 + uri;
  const count = u32(q);
  if (typeof count !== "number") return count;
  q += 4;
  // each key and each value is a length-prefixed string; the list cannot hold more than its entry's bytes allow
  for (let i = 0; i < count * 2; i++) {
    const n = u32(q);
    if (typeof n !== "number") return n;
    q += 4 + n;
    if (q > end) return false;
  }
  return q <= end;
}

/** Every other metadata entry for `mint` that starts at or after byte `from` of what was read (inside the first
 *  POINTED_BYTES): `flawed` if there is one (or one may be, its header cut by the read), and the name and symbol each
 *  holds, as far as they are inside the entry and the read, so a claim in any of them is judged. */
function laterFor(b: Buffer, mint: string, from: number, start: number): { flawed: boolean; sources: Named[] } {
  const sources: Named[] = [];
  let flawed = false;
  let q = from;
  for (; start + q < POINTED_BYTES && q < b.length; ) {
    // an entry that starts inside the first 4 KB but is cut by the read could be one for this mint: unchecked, unless it
    // is padding at the account's end (a short read); cut by a full read, even zeros may be the start of another entry
    if (q + 8 > b.length) return { flawed: flawed || b.length >= POINTED_BYTES || b.subarray(q).some((x) => x !== 0), sources };
    const type = b.subarray(q, q + 8);
    if (type.equals(ZERO_DISCRIMINATOR)) return { flawed, sources };
    if (type.equals(TOKEN_METADATA_DISCRIMINATOR)) {
      if (q + 76 > b.length) return { flawed: true, sources };
      if (getAddressDecoder().decode(b.subarray(q + 44, q + 76)) === mint) {
        flawed = true;
        const lim = Math.min(q + 12 + b.readUInt32LE(q + 8), b.length);
        let at = q + 76;
        const field = (): string | null => {
          if (at + 4 > lim) return null;
          const n = b.readUInt32LE(at);
          at += 4;
          const s = partial(b.subarray(at, Math.min(at + Math.min(n, FIELD_BYTES), lim)));
          at += n;
          return s;
        };
        // an empty name is still a field read: the symbol after it is read and judged too
        const nameAt = at;
        const name = field();
        sources.push({ name, symbol: at > nameAt ? field() : null });
      }
    }
    // another kind of entry whose length is cut: whatever follows it starts past what was read
    if (q + 12 > b.length) break;
    q += 12 + b.readUInt32LE(q + 8);
  }
  // the list runs on past the first 4 KB of the account (`start` places this read in it), or past what was read (a full
  // read): an entry for this mint may start there, unchecked
  return { flawed: flawed || (q < b.length && start + q >= POINTED_BYTES) || b.length >= POINTED_BYTES, sources };
}

async function readHoldings(rpc: SolanaRpc, owner: Address): Promise<Holding[]> {
  const byMint = new Map<string, number>();
  // accounts the node sent as raw bytes (it had no parser for them): their balance in base units, by mint
  const raw = new Map<string, bigint>();
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const res = await timed(rpc.getTokenAccountsByOwner(owner, { programId: toAddress(programId) }, { encoding: "jsonParsed" }).send());
    for (const acc of res.value) {
      const data = obj(acc?.account)?.data;
      if (Array.isArray(data)) {
        // the base64 fallback: the SPL account layout is read from its bytes (mint 0..32, owner 32..64, amount 64..72,
        // state at 108). Bytes that are not a token account of this owner are no holding, and do not end the check
        const r = rawAccount(data, owner);
        if (r) raw.set(r.mint, (raw.get(r.mint) ?? 0n) + r.amount);
        continue;
      }
      const info = obj(obj(obj(data)?.parsed)?.info);
      const mint = info?.mint;
      // one whose mint is not an address cannot be read, and must not end the check for the rest
      if (typeof mint !== "string" || !isAddress(mint)) continue;
      const amount = Number(obj(info?.tokenAmount)?.uiAmountString);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      byMint.set(mint, (byMint.get(mint) ?? 0) + amount);
    }
  }
  if (raw.size) {
    // their decimals, from each mint's own bytes (byte 44 of the mint layout); a mint that cannot be read leaves a holding
    // that cannot be shown, so the check says Solana didn't answer rather than leave it out
    const mints = [...raw.keys()];
    // a node takes at most 100 addresses a call
    const accs: ({ data: readonly [string, string] } | null)[] = [];
    for (let i = 0; i < mints.length; i += 100) {
      const chunk = mints.slice(i, i + 100).map((m) => toAddress(m));
      accs.push(...(await timed(rpc.getMultipleAccounts(chunk, { encoding: "base64", dataSlice: { offset: 44, length: 1 } }).send())).value);
    }
    mints.forEach((m, k) => {
      const d = accs[k] ? Buffer.from(accs[k]!.data[0], "base64")[0] : undefined;
      if (d === undefined) throw new Error("a held token's mint could not be read");
      const amount = Number(raw.get(m)!) / 10 ** d;
      if (Number.isFinite(amount) && amount > 0) byMint.set(m, (byMint.get(m) ?? 0) + amount);
    });
  }
  return [...byMint].map(([mint, amount]) => ({ mint, amount }));
}

/** A token account from its raw bytes, when they are one this owner holds with a balance; null otherwise. */
function rawAccount(data: unknown[], owner: Address): { mint: string; amount: bigint } | null {
  if (data[1] !== "base64" || typeof data[0] !== "string") return null;
  const b = Buffer.from(data[0], "base64");
  // 165 bytes is the account layout (Token-2022 adds extensions after it); state 1 is initialized, 2 frozen
  if (b.length < 165 || (b[108] !== 1 && b[108] !== 2)) return null;
  const dec = getAddressDecoder();
  if (dec.decode(b.subarray(32, 64)) !== owner) return null;
  const amount = b.readBigUInt64LE(64);
  return amount > 0n ? { mint: dec.decode(b.subarray(0, 32)), amount } : null;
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
    // a metadata pointer in a shape that cannot be read (no state, an address that is not one) may hide the account
    // holding the token's name, so that token is unchecked, never known; an unset one (null) or one naming the mint
    // itself points nowhere else
    const badPointer = new Set<number>();
    const pointers = chunk.map((m, j) => {
      let at: Address | null = null;
      let seen = 0;
      for (const ext of Array.isArray(infos[j]?.extensions) ? (infos[j]!.extensions as unknown[]) : []) {
        const e = obj(ext);
        if (e?.extension !== "metadataPointer") continue;
        // a real mint has one pointer at most: a second one could name the account that holds the real name, so unchecked
        if (++seen > 1) {
          badPointer.add(j);
          continue;
        }
        const st = obj(e.state);
        const to = st?.metadataAddress;
        if (typeof to === "string" && to !== m && isAddress(to)) at = to;
        else if (!st || (to !== null && to !== m)) badPointer.add(j);
      }
      return at;
    });
    const named = pointers.filter((p): p is Address => p !== null);
    // only the front of each: an account of any size costs the same, and holds the whole of any name the check reads
    // a read that fails leaves those tokens unchecked (never known); every other source and holding still shows
    const pointed = named.length
      ? await timed(rpc.getMultipleAccounts(named, { encoding: "base64", dataSlice: { offset: 0, length: POINTED_BYTES } }).send()).then(
          (r) => r.value,
          () => [],
        )
      : [];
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
        const again = await timed(rpc.getMultipleAccounts([pointers[j]!], { encoding: "base64", dataSlice: { offset: p.from, length: POINTED_BYTES } }).send()).then(
          (r) => r.value[0],
          () => null,
        );
        const q = again ? parseInterfaceMetadata(again.data[0], chunk[j]!, p.from, p.flawed) : null;
        parsed[j] = q && !("from" in q) ? q : null;
      }),
    );
    // an entry for this mint longer than what was read: its last byte is read, and an account that ends before it
    // (the entry claims more bytes than the account holds) leaves the token unchecked; a failed read, unchecked too
    await Promise.all(
      parsed.map(async (p, j) => {
        if (!p || "from" in p || p.reach === undefined) return;
        const last = await timed(rpc.getMultipleAccounts([pointers[j]!], { encoding: "base64", dataSlice: { offset: p.reach - 1, length: 1 } }).send()).then(
          (r) => r.value[0],
          () => null,
        );
        if (!last) parsed[j] = { ...p, flawed: true };
        else if (Buffer.from(last.data[0], "base64").length < 1) parsed[j] = { ...p, flawed: true };
      }),
    );
    chunk.forEach((m, j) => {
      const info = infos[j];
      const f: MintFacts = { mintAuthority: undefined, freezeAuthority: undefined, name: null, symbol: null, sources: [], extensions: [] };
      if (info) {
        // an authority is renounced (null) or an address; anything else is not known, so never read as renounced
        const pick = (v: unknown) => (v === null ? null : typeof v === "string" && isAddress(v) ? v : undefined);
        f.mintAuthority = pick(info.mintAuthority);
        f.freezeAuthority = pick(info.freezeAuthority);
        // Token-2022 can carry its own name and symbol, in at most one tokenMetadata extension
        let metadataSeen = false;
        // Extensions in any shape but a list cannot be read, so they count as one we can't check.
        if (info.extensions !== undefined && info.extensions !== null && !Array.isArray(info.extensions)) f.extensions.push("unreadable");
        for (const ext of Array.isArray(info.extensions) ? info.extensions : []) {
          const e = obj(ext);
          // An extension the node names in a shape we can't read still counts, as one we can't check, and so
          // does a second tokenMetadata, which a real mint cannot have: its names are judged, never shown.
          const second = e?.extension === "tokenMetadata" && metadataSeen;
          const pause = e?.extension === "pausableConfig" ? obj(e.state) : null;
          // a pause rule nobody holds: harmless while unpaused, and for good once paused
          if (pause && pause.authority === null) {
            if (pause.paused === true) f.extensions.push("pausedForGood");
            else if (pause.paused !== false) f.extensions.push("unreadable");
          } else if (e?.extension === "permanentDelegate" && obj(e.state) && obj(e.state)!.delegate === null) {
            // a permanent delegate set to nobody: no one can move or burn the tokens, so it gives no power over holders
          } else f.extensions.push(typeof e?.extension === "string" && !second ? e.extension : "unreadable");
          const st = e?.extension === "tokenMetadata" ? obj(e.state) : null;
          // the mint's own metadata in a shape that holds no name or symbol to read: unchecked, never known
          if (e?.extension === "tokenMetadata" && !second && !st) f.extensions.push("unreadableName");
          if (e?.extension === "tokenMetadata") metadataSeen = true;
          // a name or symbol that is not text cannot be read: unchecked, never known
          if (st && (typeof st.name !== "string" || typeof st.symbol !== "string")) f.extensions.push("unreadableName");
          // metadata that names another mint is not this token's: its names are still judged, and the token is unchecked
          if (st && st.mint !== m) f.extensions.push("unreadableName");
          if (st) {
            const name = clean(typeof st.name === "string" ? st.name : null);
            const symbol = clean(typeof st.symbol === "string" ? st.symbol : null);
            if (!second) {
              f.name = name;
              f.symbol = symbol;
            }
            f.sources.push({ name, symbol });
          }
        }
      }
      if (badPointer.has(j)) f.extensions.push("unreadableName");
      if (pointers[j]) {
        const p = parsed[j];
        // metadata the pointer names but that cannot be read as this mint's: unchecked, so never known
        if (!p || "from" in p) f.extensions.push("unreadableName");
        else {
          if (p.flawed) f.extensions.push("unreadableName");
          f.name ??= p.name;
          f.symbol ??= p.symbol;
          f.sources.push({ name: p.name, symbol: p.symbol }, ...p.later);
        }
      }
      const meta = metaAccounts[j];
      // only the Metaplex program can write a record at its address: an account there that it does not own (anyone can
      // send lamports to the address) is no record, and must not make the token look unreadable
      if (meta && (typeof meta.owner !== "string" || meta.owner === METAPLEX_METADATA_PROGRAM)) {
        const p = parseMetaplex(meta.data[0]);
        if (p.flawed) f.extensions.push("unreadableName");
        f.name ??= p.name;
        f.symbol ??= p.symbol;
        f.sources.push({ name: p.name, symbol: p.symbol });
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
  if (!linked) return { state: "unlinked" };
  const r = await cg.solanaListing(mint);
  if (!r.ok) return r.error.kind === "http" && r.error.status === 404 ? { state: "none" } : { state: "error" };
  const read = Date.parse(r.data.source.fetchedAt);
  if (!Number.isFinite(read) || Math.abs(now - read) > LISTING_MAX_AGE_MS) return { state: "stale" };
  // Exact, case-sensitive: base58 addresses differ by case.
  const l = r.data.value;
  return l.solanaAddress === mint ? { state: "match", coinId: l.coinId, name: l.name, symbol: l.symbol } : { state: "mismatch" };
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
  const usdtRate = rates.ok ? rates.data.usdtToLocal : null;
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
    // 60 like the name, on every card: the text a reason cites is on the card
    const symbol = isUsdc ? "USDC" : cap(f?.symbol ?? cgSymbol, 60);
    // Every source's name and symbol is judged on its own (Token-2022, its pointer's account, Metaplex, CoinGecko), so
    // none can hide behind another and no two can make a claim together; the token takes the worst verdict, with
    // every reason any of them gives.
    const seen = new Set<string>();
    const listed = listing?.state === "match" ? { name: clean(listing.name), symbol: clean(listing.symbol) } : { name: null, symbol: null };
    const sources = [...(f?.sources ?? []), { name: cgName, symbol: cgSymbol }, listed].filter((s) => {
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
    const worst = verdicts.reduce((w, x, k) => (RANK[x.status] < RANK[verdicts[w].status] ? k : w), 0);
    const v = verdicts[worst];
    // a scam is shown under the first name that makes it one (see AGENTS.md: other sources' reasons are listed too)
    const shown = v.status === "scam" && sources[worst] ? sources[worst] : null;
    const reasons = [...new Set(verdicts.flatMap((x) => (RANK[x.status] === RANK[v.status] ? x.reasons : [])))];
    tokens.push({
      id: h.mint,
      // a scam row keeps 60 characters of its symbol, like its name, so the text a reason cites is on the card
      symbol: (shown?.symbol ? cap(shown.symbol, 60) : symbol) ?? shortMint(h.mint),
      name: (shown?.name ? cap(shown.name, 60) : name) ?? "Unnamed token",
      amount: h.amount,
      status: v.status,
      line: v.line,
      ...(reasons.length > 0 ? { reasons } : {}),
      ...(isUsdc && usdcRate !== null ? { valueLocal: round2(h.amount * usdcRate) } : {}),
      ...(h.mint === TETHER_USDT_MINT[network] && usdtRate !== null ? { valueLocal: round2(h.amount * usdtRate) } : {}),
    });
  }

  return { ok: true, data: { address: addr, currency: opts.currency, rate: usdcRate, checkedAt: new Date(now()).toISOString(), tokens } };
}

