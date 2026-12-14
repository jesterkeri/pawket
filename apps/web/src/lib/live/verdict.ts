import { CONFUSABLES } from "./confusables";
import { LATIN_MARKED } from "./latin-lookalikes";
import { BIDI_CLASSES } from "./bidi-classes";
import { BRACKETS } from "./brackets";
import { MIRRORS } from "./mirrors";
import { CC_TLDS, IDN_ASCII_TLDS, IDN_TLDS, WEB_TLDS } from "./tlds";
import type { TokenStatus } from "@/lib/mock";

// The verdict rules for one token, as a pure function. No network, no clock.
// Never trusts a token's own name or symbol: only the mint decides what is verified or known.
//
// Statuses:
// - verified: one of the mints Pawket names below (USDC, USDT), or SOL itself (wallet.ts: SOL is the
//   network's own coin, not a token, so it has no mint to match and is the one explicit exception).
// - known: CoinGecko lists a coin whose Solana address is exactly this mint (chain and address match,
//   case-sensitive), the listing was read within LISTING_MAX_AGE_MS, and the token passes every other check
//   (nobody can mint more, freeze, pause or take it; it trades; its name raises nothing). Names, symbols,
//   logos and anything the token says about itself never establish the match. "Known" means it passed these
//   checks, not that it is safe or that Pawket endorses it.
// - scam: a strong warning sign (claims to be USDC or USDT, bait in its name, a CoinGecko honeypot flag),
//   whatever its listing says. A listing never overrides a warning.
// - unknown: everything else, including a missing, mismatched, stale or unreadable listing.
// Listings are refreshed by reading them again: a listing is cached for at most an hour, so a coin CoinGecko
// removes, or whose Solana address it changes, stops being known within the hour. Devnet has no listings.

/** The USDC Pawket's pockets hold: Circle's on mainnet; on devnet, Pawket's own test dollars
 *  (the stand-in the pockets program pins there), not Circle's devnet USDC. */
export const USDC_MINT = {
  devnet: "7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z",
  mainnet: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
} as const;
export type Network = keyof typeof USDC_MINT;

/** Circle's own devnet USDC (developers.circle.com, USDC contract addresses): verified as Circle's, though Pawket's
 *  pockets hold Pawket's test dollars on devnet instead. */
export const CIRCLE_DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

/** Tether's USDT mint. Pawket accepts USDT for payments; it keeps a freeze authority,
 *  so it is verified by its mint, like USDC. No official devnet USDT exists. */
export const TETHER_USDT_MINT: Partial<Record<Network, string>> = {
  mainnet: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
};

/** Least top-pool liquidity, in US dollars, for a token to count as traded. */
export const MIN_LIQUIDITY_USD = 10_000;

export type CoinGeckoView =
  /** skipped: never asked, because the wallet had more tokens than one check can look up; slow: never asked, because
   *  CoinGecko's earlier answers used up the time one check has */
  | { state: "no-data"; why: "not-covered" | "not-found" | "error" | "skipped" | "slow" }
  | {
      state: "data";
      coinId: string | null;
      isHoneypot: boolean | string | null;
      gtVerified: boolean | null;
      /** Biggest pool, null when CoinGecko lists none; "unread" when the pools lookup failed */
      liquidityUsd: number | null | "unread";
    };

/** A CoinGecko listing is trusted for this long after it was read. */
export const LISTING_MAX_AGE_MS = 3_600_000;

/** CoinGecko's coin listing for this exact Solana mint: "match" only when its Solana address equals the mint. */
export type ListingView =
  | { state: "match"; coinId: string; name?: string | null; symbol?: string | null }
  // unlinked: CoinGecko's token info names no coin for it, so the listing was not asked
  | { state: "none" | "unlinked" | "mismatch" | "stale" | "error" };

/** Token-2022 extensions that give the issuer no power over holders. Any other one keeps a token from "known". */
const HARMLESS_EXTENSIONS = new Set(["metadataPointer", "tokenMetadata", "groupPointer", "groupMemberPointer", "tokenGroup", "tokenGroupMember"]);
const EXTENSION_REASON: Record<string, string> = {
  pausableConfig: "Its issuer can pause it, so you might not be able to send or sell it",
  pausedForGood: "It is paused and nobody can unpause it, so you can’t send or sell it",
  permanentDelegate: "Its issuer can move or burn the tokens in your wallet",
  // the wallet check could not read a name or symbol in full (a broken, cut short or garbled record)
  unreadableName: "Its name couldn’t be read in full, so Pawket can’t check it",
};

export type VerdictInput = {
  mint: string;
  network: Network;
  /** What the token calls itself. Only ever used to catch impostors. */
  claimedName: string | null;
  claimedSymbol: string | null;
  /** string = active authority, null = renounced, undefined = not known */
  mintAuthority: string | null | undefined;
  freezeAuthority: string | null | undefined;
  coingecko: CoinGeckoView;
  /** CoinGecko's listing for this mint; absent means none was read. */
  listing?: ListingView;
  /** The mint's Token-2022 extensions by name; absent or empty for a classic token. */
  extensions?: string[];
};

export type Verdict = { status: TokenStatus; line: string; reasons: string[] };

const active = (a: string | null | undefined) => typeof a === "string" && a !== "no";
const renounced = (a: string | null | undefined) => a === null || a === "no";
/** Characters that look like Latin letters in token names (Cyrillic, Greek, Cherokee, small
 *  capitals, stroked letters, signs and digits), then Unicode's confusables and Latin marked letters. Anything else non-Latin is dropped by the skeleton,
 *  and a name with any such character can never look safe (see `unusual`). */
const LOOKALIKE: Record<string, string> = {
  "А": "A", "а": "A", "Α": "A", "α": "A", "ᴀ": "A", "4": "A",
  "В": "B", "в": "B", "Β": "B", "ʙ": "B",
  "С": "C", "с": "C", "Ϲ": "C", "ϲ": "C", "Ꮯ": "C", "Ⅽ": "C", "ⅽ": "C", "ᴄ": "C",
  "Ԁ": "D", "ԁ": "D", "Ꭰ": "D", "Ⅾ": "D", "ⅾ": "D", "ᴅ": "D", "Đ": "D", "đ": "D", "Ð": "D",
  "Е": "E", "е": "E", "Ε": "E", "ᴇ": "E", "3": "E",
  "Н": "H", "Η": "H", "ʜ": "H",
  "І": "I", "і": "I", "Ι": "I", "ɪ": "I", "1": "I", "|": "I", "!": "I",
  "К": "K", "к": "K", "Κ": "K", "ᴋ": "K",
  "М": "M", "м": "M", "Μ": "M", "ᴍ": "M",
  "Ν": "N", "ɴ": "N",
  "О": "O", "о": "O", "Ο": "O", "ο": "O", "ᴏ": "O", "0": "O",
  "Р": "P", "р": "P", "Ρ": "P", "ρ": "P", "ᴘ": "P",
  "Ѕ": "S", "ѕ": "S", "Ꮪ": "S", "Ꮥ": "S", "ꜱ": "S", "$": "S", "5": "S",
  "Т": "T", "т": "T", "Τ": "T", "τ": "T", "ᴛ": "T", "Ŧ": "T", "ŧ": "T", "₮": "T", "7": "T",
  "Ս": "U", "υ": "U", "∪": "U", "ᴜ": "U",
  "Х": "X", "х": "X", "Χ": "X",
  "@": "A", "(": "C", "^": "A", "#": "H", "[": "C", "<": "C", "{": "C",
  // signs and symbols drawn like a letter (not letters, so no wildcard reads them)
  "∆": "A", "∀": "A", "€": "E", "®": "R", "○": "O", "◯": "O", "⊙": "O", "₱": "P", "£": "L",
  "△": "A", "▲": "A", "∧": "A", "●": "O", "⚪": "O", "⚫": "O", "⭕": "O", "⬤": "O", "⊔": "U", "⨆": "U",
  "▏": "I", "∟": "L", "└": "L", "♏": "M", "Ꮖ": "I", "ꮖ": "I", "Ⲁ": "A", "ⲁ": "A",
  // letters drawn like a Latin one turned or reversed
  "Я": "R", "я": "R", "Λ": "A", "Ꞁ": "L", "Ƨ": "S", "ƨ": "S", "Ц": "U", "ц": "U", "ꓷ": "D", "Ɔ": "C", "ɔ": "C",
  "У": "Y", "у": "Y", "Υ": "Y",
  "Տ": "S", "Ꭲ": "T", "Ⲥ": "C", "ⲥ": "C", "ᑌ": "U",
  "ɑ": "A", "Ɑ": "A", "ӏ": "I", "Ӏ": "I", "ս": "U", "օ": "O", "Օ": "O", "ꓲ": "I",
  // Lisu, a whole alphabet of Latin capital look-alikes
  "ꓮ": "A", "ꓐ": "B", "ꓚ": "C", "ꓓ": "D", "ꓰ": "E", "ꓝ": "F", "ꓖ": "G", "ꓧ": "H", "ꓙ": "J", "ꓗ": "K",
  "ꓡ": "L", "ꓟ": "M", "ꓠ": "N", "ꓳ": "O", "ꓑ": "P", "ꓣ": "R", "ꓢ": "S", "ꓔ": "T", "ꓴ": "U", "ꓦ": "V",
  "ꓪ": "W", "ꓫ": "X", "ꓬ": "Y", "ꓜ": "Z",
};
// Enclosed capitals with no NFKD form: negative circled (🅐), negative squared (🅰) and regional indicators (🇦).
for (const start of [0x1f150, 0x1f170, 0x1f1e6]) {
  for (let i = 0; i < 26; i++) LOOKALIKE[String.fromCodePoint(start + i)] = String.fromCharCode(65 + i);
}
Object.assign(LOOKALIKE, { "Ⲧ": "T", "ⲧ": "T", "Դ": "D", "ᗞ": "D", "Ҫ": "C", "ҫ": "C", "⊂": "C", "§": "S", "¢": "C", "©": "C", "⊤": "T", "⟙": "T", "₵": "C", "₸": "T", "⋃": "U", "σ": "O", "ө": "O", "Ө": "O", "ո": "N", "ռ": "N", "Ɖ": "D", "𐐕": "C", "𐐽": "C" });
// Letters drawn like a Latin one that Unicode's confusables table lacks: insular D, reversed C (also with a dot),
// upsilon drawn as U, the turned and reversed D, the small eth, and the Cyrillic dze drawn as S.
Object.assign(LOOKALIKE, { "Ꝺ": "D", "ꝺ": "D", "Ͻ": "C", "ͻ": "C", "Ꜿ": "C", "ꜿ": "C", "Ʊ": "U", "ʊ": "U", "ᗡ": "D", "ᴆ": "D", "Ꙅ": "S", "ꙅ": "S" });
// Canadian syllabics drawn like Latin capitals (ᑌᔕᗪᑕ reads USDC)
Object.assign(LOOKALIKE, { "ᔕ": "S", "ᗪ": "D", "ᑕ": "C", "ᑎ": "N", "ᗩ": "A", "ᕼ": "H", "ᖇ": "R", "ᗷ": "B", "ᗰ": "M", "ᒪ": "L", "ᑭ": "P", "ᗯ": "W", "ᘔ": "Z", "ᓰ": "I" });
// The CJK "fancy text" alphabet text generators print (ㄩ丂ᗪ匚 reads USDC, 卂丨尺ᗪ尺ㄖ卩 AIRDROP), and currency signs
// drawn like a letter (U₴DC, ₳IRDROP, C₤AIM); the tables above win.
for (const [c, l] of Object.entries({
  "卂": "A", "乃": "B", "匚": "C", "乇": "E", "千": "F", "Ꮆ": "G", "卄": "H", "丨": "I", "ﾌ": "J", "Ҝ": "K", "ㄥ": "L",
  "爪": "M", "几": "N", "ㄖ": "O", "卩": "P", "Ɋ": "Q", "尺": "R", "丂": "S", "ㄒ": "T", "ㄩ": "U", "ᐯ": "V", "山": "W",
  "乂": "X", "ㄚ": "Y", "乙": "Z",
  "₳": "A", "฿": "B", "₿": "B", "₡": "C", "₫": "D", "€": "E", "₣": "F", "₲": "G", "₴": "S", "₭": "K", "₤": "L", "£": "L",
  "₥": "M", "₦": "N", "₱": "P", "₽": "P", "₮": "T", "₩": "W", "¥": "Y",
})) LOOKALIKE[c] ??= l;
// Unicode's own look-alikes (confusables.ts: ʋ is u, ∣ is l, ֆ is $); the tables above win.
for (const [c, l] of CONFUSABLES.match(/../gu)!.map((p) => [...p])) LOOKALIKE[c!] ??= l!;
// Latin letters with hooks, bars, strokes and tails (ɖ, ʂ, ʉ, ƈ), from their Unicode names; the tables above win.
for (const [c, l] of LATIN_MARKED.match(/../gu)!.map((p) => [...p])) LOOKALIKE[c!] ??= l!;
/** A non-ASCII character's Latin look-alike, also through its capital form (Cherokee small ꮯ is capital Ꮯ). */
const look = (c: string): string | undefined => {
  if (lookSeen.has(c)) return lookSeen.get(c);
  const l = LOOKALIKE[c] ?? (c > "\x7f" ? LOOKALIKE[c.toUpperCase()] : undefined);
  return remember(lookSeen, c, l);
};
/** Per-character answers kept across verdicts: a name reads each character many times. At most 4096 kept, so a
 *  stream of names in every script cannot grow them without bound. */
const lookSeen = new Map<string, string | undefined>();
const remember = <V>(m: Map<string, V>, k: string, v: V): V => {
  if (m.size >= 4096) m.clear();
  m.set(k, v);
  return v;
};
/** Look-alikes that NFKD would turn into something else first (the lunate sigmas Ϲ and ϲ become Σ and σ), and
 *  spacing marks drawn like a letter (Telugu ం is o), which would otherwise be dropped with the accents: both are
 *  mapped before normalising. One NFKD already makes a Latin letter is left to it: the long s ſ is s, though Unicode's
 *  look-alike table also lists it as f. */
const EARLY: Record<string, string> = Object.fromEntries(
  Object.entries(LOOKALIKE).filter(
    ([k]) => /^\p{Mc}$/u.test(k) || (k.normalize("NFKD") !== k && !/^[A-Za-z]$/.test(k.normalize("NFKD").replace(/\p{M}/gu, ""))),
  ),
);
/** A run of trademark signs or superscript letters after other text starts a new word, as it reads: "USD Coin™" is
 *  "USD Coin TM", not "USD CoinTM", while a name spelled in superscripts alone ("ᵁˢᴰᶜ") still reads "USDC". */
const MARK_RUN = /(?<=[^\u2120\u2122\u02b0-\u02b8\u02e0-\u02e4\u1d2c-\u1d6a\u1d9b-\u1dbf\u2070-\u209c])(?=[\u2120\u2122\u02b0-\u02b8\u02e0-\u02e4\u1d2c-\u1d6a\u1d9b-\u1dbf\u2070-\u209c])/gu;
/** Letters that draw nothing (Hangul fillers, the blank braille cell), removed like invisible format characters. */
const BLANK_LETTERS = /[\u115f\u1160\u3164\uffa0\u2800]/g;
/** Compatibility forms folded (fullwidth, ligatures), accents and invisible characters removed, and the
 *  ideographic full stops a browser's address bar reads as a dot (U+3002, U+FF61) made one. */
const plain = (s: string) => {
  let p = plainSeen.get(s);
  if (p === undefined) {
    p = afterEarly([...s.replace(MARK_RUN, " ")].map((c) => EARLY[c] ?? c).join(""));
    plainSeen.set(s, p);
  }
  return p;
};
const afterEarly = (s: string) =>
  s.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").replace(BLANK_LETTERS, "").replace(/[\u3002\uff61]/g, ".");
/** plain() of each text one verdict reads, since every check reads every reading; emptied at each verdict. */
const plainSeen = new Map<string, string>();
/** Caches emptied at the start of each verdict, so a name's word lists are built once however many checks read them. */
const verdictCaches: Map<string, unknown>[] = [plainSeen];
const perVerdict = <V>(f: (s: string) => V): ((s: string) => V) => {
  const m = new Map<string, V>();
  verdictCaches.push(m as Map<string, unknown>);
  return (s) => {
    if (m.has(s)) return m.get(s)!;
    const v = f(s);
    m.set(s, v);
    return v;
  };
};
/** Compatibility forms folded but letters kept whole (the й of .онлайн), for endings in other scripts. */
const composed = (s: string) => s.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(BLANK_LETTERS, "").replace(/[\u3002\uff61]/g, ".");
/** Only non-ASCII look-alikes replaced, so digits stay digits: "Pepe 1.50" is a price, not a web address. */
const foldLetters = (s: string) => [...plain(s)].map((c) => (c > "\x7f" ? look(c) ?? c : c)).join("");
/** Look-alikes replaced by the Latin letter they imitate; punctuation kept. */
const fold = perVerdict((s: string) => [...plain(s)].map((c) => look(c) ?? c).join(""));
/** Like fold, but a run of digits with no letter in it stays digits ("1.50" is a price), and so does a number
 *  with a one-letter unit ("1.5x", "2.5k", "v1.0a"), while other digits mixed with letters are read as the
 *  letters they imitate ("c0m", "0rg"). */
const foldMixed = (s: string) =>
  plain(s).replace(/[\p{L}\p{N}$|!]+/gu, (run) => (/\p{L}/u.test(run) && !/^\p{N}+\p{L}$/u.test(run) ? fold(run) : run));
/** Each word as its Latin capitals, look-alikes read as the letters they imitate, and a sign left between letters a
 *  word break: claimsIn joins split words back exactly ("U-S-D-C", "US.DC", "USD-C"), but "USD-Treasury" is two words,
 *  as "USD Treasury" is. I and L are one letter here ("CIaim", "Alrdrop"); no brand or bait word needs them apart. */
/** A bracketed word is a word of its own: standing alone ("USD (2)", "USD ($)", "USD (1:1)"), or glued to another
 *  ("USD(Old)", "USD[v2]"); its brackets are not the C an open bracket can draw. One letter between brackets glued to
 *  another word is left alone ("CLAI(V)": "(V)" can be a drawn M). */
const unbracket = (w: string) =>
  w.replace(/(^|\s)[(\[{<]([^()[\]{}<>\s]+)[)\]}>](?=\s|$)/g, "$1 $2 ").replace(/[(\[{<]([^()[\]{}<>\s]{2,})[)\]}>]/g, " $1 ");
/** A lone letter hyphened to a word is that word's first letter ("T-Bill", "C-Note"), not a letter on its own to glue to
 *  the word before ("USD T-Bill" is not USDT). A lone letter at the end stays one ("USD-C"). */
const unhyphen = (w: string) => w.replace(/(?<![\p{L}\p{N}])(\p{L})-(?=\p{L}{2})/gu, "$1");
/** A word reader applied to each whitespace-separated piece apart, each piece read once per verdict: every step of
 *  the readers below is per character or stops at whitespace, so the words are the same, and the many readings of one
 *  long name, which differ in a few places, share the pieces they have in common. */
const byPiece = (f: (s: string) => string[]) => {
  const piece = perVerdict(f);
  return perVerdict((s: string) => s.split(/\s+/).flatMap((p) => (p ? piece(p) : [])));
};
const words = byPiece((s: string) =>
  unhyphen(unbracket(plain(s))).split(/\s+/).flatMap((w) => fold(w).toUpperCase().split(/[^A-Z]+/)).map((w) => w.replace(/L/g, "I")).filter(Boolean));
/** A brand with L read as I. Only the fixed brand and bait words pass through here, so the answers are kept. */
const IL = (b: string) => ilSeen.get(b) ?? remember(ilSeen, b, b.replace(/L/g, "I"));
const ilSeen = new Map<string, string>();
const AIRDROP = "AIRDROP";
const CLAIM_ = "CIAIM";
const BAIT_WORDS = [CLAIM_, AIRDROP];
/** Only letters, digits and symbols as separators ("$CLAIM", "100Claim", "FREE-AIRDROP" read as their words). */
const letterWords = byPiece((s: string) =>
  foldLetters(s).toUpperCase().split(/[^A-Z]+/).map((w) => w.replace(/L/g, "I")).filter(Boolean));
/** Only letters as letters: every sign, digit and symbol separates, even one drawn like a letter ("U§S§D§C",
 *  "C∪L∪A∪I∪M"), the third way a name is read, so no sign can be both a letter in one reading and hide the claim in the
 *  others. Here the early look-alike step maps letters only, so a fullwidth or small-form sign ("＄", "﹩") is folded to
 *  its sign and separates ("US＄DC" reads as "US$DC"), as plain() would otherwise make it a letter. */
const signWords = byPiece((s: string) =>
  [...afterEarly([...s].map((c) => (/\p{L}/u.test(c) ? EARLY[c] ?? c : c)).join(""))]
    .map((c) => (/\p{L}/u.test(c) ? fold(c) : " ")).join("").toUpperCase().split(/[^A-Z]+/).map((w) => w.replace(/L/g, "I")).filter(Boolean));
/** A right-to-left letter and the other letters beside it are drawn apart, so they are read as two words ("اCLAIM"). */
const RTL_LETTER = "(?:(?=\\p{L})[\\p{Script=Hebrew}\\p{Script=Arabic}\\p{Script=Syriac}\\p{Script=Thaana}\\p{Script=Nko}])";
// letters only: an invisible mark of those scripts (the Arabic letter mark U+061C, a Hebrew point) splits nothing
const RTL_BESIDE = new RegExp(`(${RTL_LETTER})(?=(?!${RTL_LETTER})[^\\s])|((?!${RTL_LETTER})[^\\s])(?=${RTL_LETTER})`, "gu");
/** The fourth reading: each word without the signs and digits before its first letter ("$Cl4im", "10Cl4im") or the
 *  sentence marks after its end ("U S D 7!"), the rest read as the letters they imitate, and right-to-left letters
 *  apart from the letters beside them. */
const trimWords = byPiece((s: string) =>
  // split before plain(), which reads an Arabic presentation form (ﺍ) as the Latin letter it imitates
  unhyphen(unbracket(plain(s.replace(RTL_BESIDE, "$1$2 "))))
    .split(/\s+/)
    // a sign left between letters is a word break, as in words()
    // a mark or bar ending a word is punctuation ("C!", "C|"); the other readings still read it as a letter
    .flatMap((w) => fold(w.replace(/[!?.,;:|¦]+$/, "").replace(/^[^\p{L}]+(?=\p{L})/u, "")).toUpperCase().split(/[^A-Z]+/))
    .map((w) => w.replace(/L/g, "I"))
    .filter(Boolean));
/** The word lists every claim and bait check reads. The letter and sign readings read a right-to-left letter apart from
 *  what touches it, as it is drawn ("اUS$DC" shows US$DC beside the alef); the first keeps it joined, for a letter of
 *  those scripts standing in for a Latin one. */
const wordLists = perVerdict((text: string) => {
  // every reading splits at signs, so a lone letter hyphened to a word is joined to it first, for all of them
  const t = unhyphen(text);
  const apart = t.replace(RTL_BESIDE, "$1$2 ");
  const lists = [words(t), letterWords(apart), signWords(apart), trimWords(t)];
  // each sign reading is also read with trailing marks trimmed, as the plain text is ("U S |) C!")
  for (const r of signTexts(text)) lists.push(words(r), trimWords(r));
  return lists;
});
/** The name with the letters drawn with signs read as letters, one way per reading, only those that change it: the
 *  drawings of DIGRAPH_LETTER, their alternatives, the thin reading and each PAIR_LETTER. */
const signTexts = perVerdict((text: string) => {
  const c = composed(unhyphen(text)); // once: a long name grows under NFKC, and every reading below starts from it
  const out: string[] = [];
  const add = (r: string) => r !== c && !out.includes(r) && out.push(r);
  // The drawings are read in the name as written, and again with its accents and marks dropped and its look-alike
  // letters and signs folded first ("US|\u0301)C", "ϲLAI|V|", "US∣)C": a mark on a sign, a look-alike beside a drawing,
  // a look-alike bar), each with the unhyphenated and the whole text as its bars' source.
  const folded = foldLetters(unhyphen(text));
  // in the folded text's bar readings, a look-alike of I or l (the bar "∣", "│", "ǀ" among them) is a bar too
  const foldBars = (t: string) => [...plain(t)].map((ch) => (ch > "\x7f" ? (/^[IL]$/.test(look(ch) ?? "") ? "|" : look(ch) ?? ch) : ch)).join("");
  for (const [base, whole, barred] of [[c, composed(text), null], [folded, foldLetters(text), foldBars]] as const) {
    const shapes = base.replace(DIGRAPH, (d) => DIGRAPH_LETTER[d]!);
    add(shapes);
    // with the dollar sign as the S it draws too, so a drawing beside it is read on its own ("[_]$|)C")
    add(shapes.replace(/\$/g, "S"));
    add(base.replace(DIGRAPH, (d) => DIGRAPH_ALT[d] ?? DIGRAPH_LETTER[d]!));
    // The same drawings with I, l or 1 as the bar ("TetI-Ier", "l_lSDC", "AiI2drop"), only when one is drawn that way;
    // also before lone letters are joined, which would take the hyphens of "-I-ether"
    for (const from of new Set(barred ? [barred(unhyphen(text)), barred(text)] : [base, whole])) {
      const bars = from.replace(/[Il1]/g, "|");
      const barShapes = bars.replace(DIGRAPH, (d) => DIGRAPH_LETTER[d]!);
      if (barShapes !== bars) add(barShapes);
    }
    // The bars and exclamation marks are the separators also drawn like a letter (I): a reading without them, with
    // every other sign as the letter it imitates, so one sign as a letter and another as a separator cannot hide a
    // claim ("U$D|C", "Air|dr0p", "Cl|@im").
    add(base.replace(/[|!¦]/g, ""));
    for (const [re, l] of PAIR_LETTER) add(base.replace(re, l));
  }
  return out;
});
/** The glyph readings of the name as written, and each sign reading with its own glyph readings, all read with the
 *  one-unknown-letter wildcard, so a drawing the tables know beside a drawing or a look-alike letter they do not, in
 *  one name, are read together ("[_]S|)C": |) is D, [_] a letter unknown; "US|)Ͼ": |) is D, Ͼ a letter unknown). */
const glyphTexts = perVerdict((text: string) => {
  const out = [...glyphReadings(text)];
  for (const r of signTexts(text)) for (const g of [r, ...glyphReadings(r)]) if (!out.includes(g)) out.push(g);
  return out;
});
/** Letters drawn with two or three signs ("US|)C", "|_|SDC", "C|_AIM", "Tet|-|er", "Coi|\\|", "Air|>rop"), read as the
 *  letter in a fifth reading, only when a name has one. Longest first, so "|_|" is U before "|_" can be L. */
const DIGRAPH_LETTER: Record<string, string> = {
  "|\\/|": "M", "/\\/\\": "M", "/V\\": "M", "|_|": "U", "(_)": "U", "\\_/": "U", "|V|": "M", "/-\\": "A", "-|-": "T",
  "|-|": "H", "]-[": "H", ")-(": "H", "}{": "H", "[-]": "H", "(-)": "H", ":-:": "H", "/-/": "H",
  "|\\|": "N", "/\\/": "N", "[\\]": "N", "<\\>": "N", "{\\}": "N", "//": "N",
  "/\\": "A", "|)": "D", "[)": "D", "|]": "D", "|}": "D", "|2": "R", "|?": "R", "/2": "R", "|_": "L", "()": "O", "[]": "O",
  "|>": "D", "|*": "D", "|D": "P", "[-": "E", "I)": "D", "l)": "D", "1)": "D", "I>": "D", "l>": "D", "1>": "D", "I]": "D", "l]": "D", "1]": "D", "I}": "D", "l}": "D", "1}": "D", "^^": "M", "|v|": "M",
  "(V)": "M", "[V]": "M", "(\\/)": "M", "[\\/]": "M", "/_\\": "A", "/V": "N",
};
/** Signs drawn like two letters: read as D above, and as P in a reading of their own ("Air|>rop", "Airdro|>"). */
const DIGRAPH_ALT: Record<string, string> = { "|>": "P", "|*": "P" };
const DIGRAPH = new RegExp(
  Object.keys(DIGRAPH_LETTER).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&")).join("|"),
  "g",
);
/** Letters drawn as two or three others ("Clairn", "Airclrop", "USclC", "ClailVl", "ClaIVI"), each read as the one letter
 *  in a reading of its own, only when a name has that pair (one at a time, so "cl" as D cannot spoil "rn" as M). */
const PAIR_LETTER: [RegExp, string][] = [[/rn/gi, "M"], [/[Il1|]V[Il1|]/g, "M"], [/V[Il1|]/g, "M"], [/cl/gi, "D"], [/[cC][I1|]/g, "D"], [/vv/gi, "W"]];
/** Whole words from i on, joined until at least n letters long. Bounded by n, so a long name costs linear time. */
const joinFrom = (w: string[], i: number, n: number) => {
  let s = "";
  for (let k = i; k < w.length && s.length < n; k++) s += w[k];
  return s;
};
/** A word ending in a long brand's first three letters or more, with whole words after it spelling the rest exactly
 *  ("wUSD Coin", "xTether USD", "freeair drop"). Only for brands of seven letters or more (the full names and AIRDROP):
 *  a ticker split this way is an ordinary name ("Bonus DC", "Focus DT"). Bounded by the brand's length, so linear. */
const endsInto = (w: string[], i: number, b: string) => {
  if (b.length < 7) return false;
  const x = w[i]!;
  for (let n = 3; n < b.length && n <= x.length; n++) {
    if (!x.endsWith(b.slice(0, n))) continue;
    const rest = b.slice(n);
    let s = "";
    for (let k = i + 1; k < w.length && s.length < rest.length; k++) s += w[k];
    if (s === rest) return true;
  }
  return false;
};
/** True when a name claims `brand`: inside one word ("USDC_v2"), or spelled exactly by whole words ("Official U S D C",
 *  "USD Coin"). A word that only starts the same way does not count ("USD Treasury" is not USDT). */
const claims = (text: string, brands: string[]) =>
  // Read in the word lists of wordLists (signs and digits as the letters they imitate, or as separators, or dropped, and
  // the letters drawn with several signs), as wildClaim reads unknown letters, and with each glyph as an unknown letter.
  wordLists(text).some((w) => claimsIn(w, brands)) || wildClaim(text, brands) || glyphTexts(text).some((g) => wildClaim(g, brands));
const claimsIn = (w: string[], brands: string[]) => {
  // A word followed by single letters reads as one ("xU S D C", "TheUSD C"); a word of two letters or more does not
  // ("MUSD Token", "Focus DT", "Bonus DC", "USD to the Moon"). Only as many letters as the brand is long can matter, which
  // keeps this linear.
  const glued = (i: number, b: string) => {
    let s = w[i]!;
    let added = 0;
    for (let j = i + 1; j < w.length && w[j]!.length === 1 && added < b.length; j++) {
      s += w[j];
      added += w[j]!.length;
    }
    return s;
  };
  const spelled = (i: number, b: string) => {
    let s = "";
    for (let k = i; k < w.length && s.length < b.length; k++) {
      s += w[k];
      if (s === b) return true;
    }
    return false;
  };
  // every way below reads consecutive words joined, so a brand not inside all of them joined is not there
  const all = joined(w);
  return brands.map(IL).some((b) => all.includes(b) && w.some((x, i) => x.includes(b) || spelled(i, b) || glued(i, b).includes(b) || endsInto(w, i, b)));
};
/** A word list's words joined, kept for the list (each list is read for several brands). */
const joined = (w: string[]) => joinedSeen.get(w) ?? (joinedSeen.set(w, w.join("")), joinedSeen.get(w)!);
const joinedSeen = new WeakMap<string[], string>();
/** A look-alike the table does not know is still a letter standing where a Latin one should be, and so is another
 *  script's look-alike of a different letter (ყ is y). Each word with such a letter is read with it as wild, and claims
 *  the brand if some stretch of it matches the brand with at most a quarter of its letters wild (one of USDC's four),
 *  and the word has a Latin-script letter or mixes scripts ("USყC" is USyC, "ʉʂɖЖ" is USD?). Only within one word, so other scripts' names are not misread across words. A
 *  word wholly in one other script ("Հայաստան", Armenia) is that script's word, and two wildcards are too many
 *  (迷你SD卡 and 서울DC are names, not claims). Skeletons: Latin-script letters as capitals, other scripts'
 *  look-alikes as small letters, unknown letters as "?". */
const skeletonOf = (word: string) => {
  const scripts = new Set<number>();
  let skeleton = "";
  let soft = "";
  for (const c of word) {
    if (c === GLYPH) {
      skeleton += "?";
      soft += "*";
      continue;
    }
    if (c < "\x80") {
      if (/[A-Za-z]/.test(c)) {
        skeleton += c.toUpperCase().replace("L", "I");
        soft += " ";
        continue;
      }
    }
    // a letter, or a numeral drawn like one (the ideographic zero 〇); ASCII digits are the look-alikes they map to
    const isLetter = /\p{L}/u.test(c);
    const letter = isLetter || (c > "\x7f" && /\p{N}/u.test(c));
    const s = scriptOf(c);
    if (letter || s >= 0) scripts.add(s);
    const f = look(c);
    if (f && /^[A-Za-z]$/.test(f)) {
      skeleton += s === 0 ? f.toUpperCase().replace("L", "I") : f.toLowerCase().replace("l", "i");
      // another script's letter may stand for a different one (ყ for D); a digit or sign only for its own (1 is I)
      soft += s !== 0 && isLetter ? "*" : " ";
    } else if (letter) {
      skeleton += "?";
      soft += "*";
    }
  }
  // letters from two or more scripts in one word is itself a disguise (ՍЅԀⲦ), even with no Latin letter
  return { skeleton, soft, scripts, mixed: scripts.size > 1 };
};
type Skeleton = { skeleton: string; soft: string; mixed: boolean };
/** A skeleton with a letter that can stand for another: unknown ("?") or another script's letter. */
const wildable = (w: Skeleton) => w.soft.includes("*");
/** skeletonOf once per word per verdict: the many readings of one long name share most of their words. */
const skeletonSeen = perVerdict(skeletonOf);
const wordSkeletons = perVerdict((text: string) => plain(text).split(/\s+/).map(skeletonSeen));
const stretchSkeletons = perVerdict((text: string) => plain(text).split(/[^\p{L}\p{N}]+|[0-9]+/u).map(skeletonOf));
/** Skeletons of whole words from i on, joined until at least n letters long or `only` stops taking words, over at most
 *  2n + 2 words (signs between spaced letters are empty words), so a long name stays linear. */
/** For each word, the index of the first wildable word at or after it: joinSkeletons(ws, i, n) reads words i to at most
 *  i + 2n + 2, so with none of those wildable its result is not wildable and need not be built. */
const nextWildOf = (ws: ReturnType<typeof skeletonOf>[]) => {
  let next = nextWildSeen.get(ws);
  if (!next) {
    next = new Array<number>(ws.length + 1).fill(Infinity);
    for (let k = ws.length - 1; k >= 0; k--) next[k] = wildable(ws[k]!) ? k : next[k + 1]!;
    nextWildSeen.set(ws, next);
  }
  return next;
};
const nextWildSeen = new WeakMap<object, number[]>();
/** joinSkeletons(ws, i, n) could be wildable. */
const wildWithin = (ws: ReturnType<typeof skeletonOf>[], i: number, n: number) => nextWildOf(ws)[i]! <= i + 2 * n + 2;
const joinSkeletons = (ws: ReturnType<typeof skeletonOf>[], i: number, n: number, only = (_: ReturnType<typeof skeletonOf>) => true) => {
  let skeleton = ws[i]!.skeleton;
  let soft = ws[i]!.soft;
  const scripts = new Set(ws[i]!.scripts);
  for (let k = i + 1; k < ws.length && k - i <= 2 * n + 2 && skeleton.length < n && only(ws[k]!); k++) {
    skeleton += ws[k]!.skeleton;
    soft += ws[k]!.soft;
    for (const x of ws[k]!.scripts) scripts.add(x);
  }
  return { skeleton, soft, mixed: scripts.size > 1 };
};
const wildClaim = (text: string, brands: string[]) => {
  const words = wordSkeletons(text);
  // A full name (USDCOIN, TETHERUSD) is two words ("USD Cσin"), so for those the words are also read joined.
  const joined = { skeleton: words.map((w) => w.skeleton).join(""), soft: words.map((w) => w.soft).join(""), mixed: new Set(words.flatMap((w) => [...w.scripts])).size > 1 };
  const fullNames = brands.map(IL).filter((b) => b.length > 4);
  const short = brands.map(IL);
  return (
    words.some((w, i) =>
      (wildable(w) && matchesWild(w, short)) ||
      short.some((b) => {
        // read across words as claimsIn reads them: whole words spelling the brand exactly ("US ყC", "U Sყ C"), or a
        // word with single letters after it ("USყ C")
        if (wildWithin(words, i, b.length)) {
          const spelled = joinSkeletons(words, i, b.length);
          if (spelled.skeleton.length === b.length && wildable(spelled) && matchesWild(spelled, [b], true)) return true;
        }
        if (!wildWithin(words, i, w.skeleton.length + b.length)) return false;
        const glued = joinSkeletons(words, i, w.skeleton.length + b.length, (x) => x.skeleton.length === 1);
        return glued.skeleton.length > w.skeleton.length && wildable(glued) && matchesWild(glued, [b]);
      }),
    ) || (wildable(joined) && matchesWild(joined, fullNames))
  );
};
/** Scripts that have letters drawn like Latin ones, by index (0 is Latin itself); -1 for any other (a letter of
 *  another script still counts as one more script when telling whether a word mixes scripts). */
const LOOKALIKE_SCRIPTS = ["Latin", "Greek", "Cyrillic", "Armenian", "Coptic", "Cherokee", "Lisu", "Canadian_Aboriginal", "Georgian", "Tifinagh"].map(
  (n) => new RegExp(`\\p{Script=${n}}`, "u"),
);
const scriptOf = (c: string) => scriptSeen.get(c) ?? remember(scriptSeen, c, LOOKALIKE_SCRIPTS.findIndex((r) => r.test(c)));
const scriptSeen = new Map<string, number>();
/** Some stretch of skeleton `w` matches a brand, with at most a quarter of its letters wild (unknown, or another
 *  script's letter that is not the brand's) and either one a Latin-script capital or the word mixing scripts. */
const matchesWild = ({ skeleton: w, soft, mixed }: Skeleton, brands: string[], atStart = false) =>
      brands.some((b) => {
        for (let i = 0; i + b.length <= w.length && (i === 0 || !atStart); i++) {
          let wild = 0;
          let latin = 0;
          let k = 0;
          for (; k < b.length; k++) {
            const c = w[i + k]!;
            // an unknown letter, or another script's look-alike of a different letter (ყ is y, standing for D)
            if ((c === "?" ? c : c.toUpperCase()) !== b[k]) {
              if (soft[i + k] !== "*" || ++wild * 4 > b.length) break;
            } else if (c === b[k]) latin++;
          }
          // at most a quarter wild (one of USDC's four): 迷你SD卡, 서울DC or a word wholly in Greek or Armenian
          // (Φιλιππίνες, Ավստրիա) would need more, and are names, not claims. Look-alikes the tables lack are added
          // to LOOKALIKE instead (Ꝺ, Ͻ, Ʊ), so a name is never read more loosely.
          if (k === b.length && wild * 4 <= b.length && (latin > 0 || mixed)) return true;
        }
        return false;
      });
/** A claim or airdrop call starting at a word, even spelled across words ("Claim", "CLAIM_NOW", "Airdrops", "C L A I M"). */
/** A capital after a small letter starts a word, as people read "FreeClaim" ("Free Claim"); "Reclaim" stays one word. */
const camel = (s: string) => s.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2");
const bait = (text: string) =>
  baitIn(text) || (camel(text) !== text && baitIn(camel(text))) || gluedClaim(text) ||
  glyphTexts(text).some((g) => wordSkeletons(g).some((w) => wildable(w) && (matchesWild(w, [AIRDROP]) || matchesWild(w, [CLAIM_], true))));
/** A letter drawn with several ASCII signs that no table lists ("[_]SDC", "US(|C", "Clai/V\\", "Tet|=|er"): a run of
 *  two or more different signs, with the bar and stroke letters beside them (I l 1 V v), is one letter, read as an
 *  unknown one (wild, as wildClaim reads them, so at most a quarter of a brand). One sign, with or without a bar letter,
 *  is punctuation ("USD+", "USD/SOL", "Mr.Pepe", "USD-1", "USD (v2)"), and so is one sign repeated ("USD++", "USD...");
 *  the drawings of that shape a person reads as a letter are in DIGRAPH_LETTER ("I)", "^^"). A bar before an o is also
 *  read as one letter, in a reading of its own (P as "|o"). */
const SIGN = String.raw`[!-\/:-@\[-\`{-~]`;
// The second starts and ends on a sign, so a real letter beside a drawing stays a letter ("CLAI(V)" is CLAI and one more).
const GLYPH_RUNS = [new RegExp(String.raw`(?:[IlVv1]*${SIGN})+[IlVv1]*`, "g"), new RegExp(String.raw`${SIGN}(?:[IlVv1]*${SIGN})*`, "g"), /[|!]+[oO0]/g];
/** Stands for a glyph: no table knows it, so skeletonOf reads it as an unknown letter. */
const GLYPH = "\u{F0000}";
const glyphReadings = perVerdict((text: string) => {
  // a bracketed word of its own is a word, not a drawing ("USD ($)", "USD (1:1)")
  const t = unbracket(text);
  if (!/[!-/:-@[-`{-~]/.test(t)) return [];
  const out: string[] = [];
  for (const re of GLYPH_RUNS) {
    const g = t.replace(re, (m) => {
      if (re === GLYPH_RUNS[2]) return m.length >= 2 ? GLYPH : m;
      const signs = m.replace(/[IlVv1]/g, "");
      return signs.length >= 2 && new Set(signs).size >= 2 ? GLYPH : m;
    });
    if (g !== t && !out.includes(g)) out.push(g);
  }
  return out;
});
/** A claim glued after other letters in one case ("FREECLAIM", "getclaim"), which camel() cannot split. The English words
 *  with claim inside keep their prefixes ("Reclaim", "Unclaimed", "Disclaimer", "Counterclaim"), and the fourth letter
 *  must be drawn as an I, not an L, so "cialm" inside a word ("SOCIALMEDIA") is no claim. */
const HONEST_CLAIM_PREFIX = /^(?:UN|NON|SELF)?(?:RE|PRO|DE|AC|EX|DIS|COUNTER|QUIT|OVER|MIS|PRE)?$/;
const gluedClaim = (text: string) =>
  fold(text).toUpperCase().split(/[^A-Z]+/).some((w) => {
    for (const m of w.matchAll(/C[LI]AIM/g)) if (m.index! > 0 && !HONEST_CLAIM_PREFIX.test(w.slice(0, m.index))) return true;
    return false;
  });
/** Whole words ending in AIR that a person reads as themselves before DROP ("Chair Drop", "Repair Drop", "Flair Drop",
 *  "Hairdrop"), not as an airdrop. Only these whole words: a ticker glued on ("SOLAIR DROP", "ETHAIRDROP") is an
 *  airdrop. As the word lists spell them, L may read as I (compared with every L as I), and CL as D, so ECLAIR is also
 *  EDAIR. A bare FAIR stays an airdrop reading ("Fair Drop"), as decided before. */
const HONEST_AIR = new Set(
  ["HAIR", "CHAIR", "ARMCHAIR", "WHEELCHAIR", "MOHAIR", "HORSEHAIR", "PAIR", "REPAIR", "DESPAIR", "IMPAIR", "STAIR",
   "LAIR", "FLAIR", "BLAIR", "ECLAIR", "EDAIR", "AFFAIR", "CORSAIR", "DEBONAIR"].map((x) => x.replace(/L/g, "I")),
);
const honestAir = (x: string) => HONEST_AIR.has(x.replace(/L/g, "I"));
const baitIn = (text: string) =>
  wordLists(text).some((w) =>
    // An airdrop anywhere inside one word ("FreeAirdrop") or ending one ("freeair drop"); a claim only at a word's start
    // ("Reclaim" is a word).
    // each way reads consecutive words joined, so a list without either word in all of them joined is passed over
    BAIT_WORDS.some((b) => joined(w).includes(b)) &&
    w.some((x, i) => (x.includes(AIRDROP) && !(x.endsWith("DROP") && honestAir(x.slice(0, -4)))) || (endsInto(w, i, AIRDROP) && !honestAir(x)) || BAIT_WORDS.some((b) => joinFrom(w, i, b.length).startsWith(b))),
  ) ||
  // A look-alike the table does not know ("ΛIRDROP", "ClΛim"), read as in wildClaim, in each stretch between
  // separators and ASCII digits (as letterWords splits it), and in each word with its signs dropped and its digits read
  // as the letters they imitate, joined with the words after it ("ΛIRD-R0P", "ΛIRD ROP", "ClΛ im").
  stretchSkeletons(text).some((w) => wildable(w) && (matchesWild(w, [AIRDROP]) || matchesWild(w, [CLAIM_], true))) ||
  wordSkeletons(text).some((w, i, ws) => {
    if (!wildWithin(ws, i, w.skeleton.length + AIRDROP.length - 1)) return false;
    const j = joinSkeletons(ws, i, w.skeleton.length + AIRDROP.length - 1);
    return wildable(j) && (matchesWild(j, [AIRDROP]) || matchesWild(j, [CLAIM_], true));
  });
/** Top-level domains: every real one, country and generic, in any script (tlds.ts). A dotted name
 *  ending in anything else ("Mr.Pepe", "Dr.Doge") is a name, not an address, and gets no caution.
 *  A top-level domain where the address ends: an ASCII one may run straight into text of another script ("pepe.com免费",
 *  as Chinese, Japanese, Thai and Korean are written without spaces), but not into a Latin letter or a number; one in
 *  another script ends at any letter or number. */
const TLD_END = `(?:(?:${[CC_TLDS, WEB_TLDS, IDN_ASCII_TLDS].join(" ").split(" ").join("|")})(?![\\p{N}\\p{Script=Latin}])|(?:${IDN_TLDS.split(" ").join("|")})(?![\\p{L}\\p{N}]))`;
/** A domain label: letters of any script, digits, symbols such as emoji, and hyphens, starting where no such
 *  character comes before it (so a search tries each label once, keeping long names linear). A title before
 *  a name ("Mr.Dog", "Dr.Cat") is not a label, though .dog and .cat are real domains. The titles are a fixed list of
 *  common ones (people, ranks, places such as Mt. and Ft.): a rarer one still gets the neutral website caution. A title
 *  before a common web domain (ft.com, rt.com) is an address, not a title. Emoji skin tones count as part of a label,
 *  and a label may end in signs a browser accepts in a host name (pepe_.com, pepe+.com). */
const LABEL = "(?<![\\p{L}\\p{N}\\p{So}-])(?!(?:mrs?|ms|mx|dr|st|jr|sr|prof|capt|rev|sgt|gen|col|lt|fr|hon|gov|pres|sen|rep|maj|adm|cmdr|det|sir|mme|mlle|herr|frau|pvt|pfc|cpl|cpt|spc|ens|insp|supt|mstr|esq|rt|ft|mt|bro|sis|mgr|dir|ceo)\\.(?!(?:com|net|org|io|co|xyz|app|gg|fun|info|tv|us|uk|ru|cn|de|fr)(?![\\p{L}\\p{N}])))[\\p{L}\\p{N}\\p{So}\\u{1F3FB}-\\u{1F3FF}-]+[!$&'()*+,;=_~]*";
/** Anything shaped like a web address: a scheme (http:, or any "name://", such as ipfs:// or wss://), www, a path after a domain ("t.co/x", "bit.ly/x"),
 *  t.me, or a bare domain with a web top-level domain ("sol.fun"). */
// A scheme ("abc://"): some letter in the run of scheme characters before "://" starts the run, or follows + . or -,
// and has no letter or digit before it. Tried only where such a run starts, so "a.a.a.a" is read once, not from every dot.
const LINK = new RegExp(`https?:|(?<![a-z0-9+.-])(?=[a-z0-9+.-]*:\\/\\/)(?:(?<![\\p{L}\\p{N}])[a-z]|[a-z0-9+.-]*?[+.-][a-z])|(?<![\\p{L}\\p{N}])www\\.|(?<![\\p{L}\\p{N}])t\\.me(?![\\p{L}\\p{N}])|${LABEL}\\.[a-z]{2,}\\/|${LABEL}\\.${TLD_END}`, "u");
/** Characters outside plain printable ASCII, as written: fullwidth letters and ligatures count too, and so does a
 *  line break. */
const unusual = (text: string) => /[^\x20-\x7E]/.test(text);
/** A web address disguised with digits, or with spaces on both sides of the dot ("sol . c0m"), read after
 *  foldMixed. A dot followed by a space only ends a sentence or an abbreviation ("Pepe Inc. To Moon", "Dr. Me"). */
const DOTTED = new RegExp(`${LABEL}\\.${TLD_END}`, "u");
/** Longer than any real token's name and symbol together: a longer pair is never known, and is told why. */
const MAX_NAME_PLAIN = 256;
/** The longest name or symbol any check reads whole is twice this; a longer one is read at each end only, and is a scam.
 *  So one token is judged in bounded time. In characters (code points), not UTF-16 units. */
const MAX_NAME_CHECK = 128;
/** More characters than the checks read whole. */
const overLong = (s: string | null | undefined) => {
  const raw = s ?? "";
  // a UTF-16 unit count of at most the limit is at most that many characters too; past it, counted only until the
  // limit is passed, so the unread middle costs nothing
  if (raw.length <= 2 * MAX_NAME_CHECK) return false;
  let n = 0;
  for (const _ of raw) if (++n > 2 * MAX_NAME_CHECK) return true;
  return false;
};
/** An over-long name's first and last MAX_NAME_CHECK characters, read without touching its middle (a character is
 *  at most two UTF-16 units, so twice as many units hold them). */
const ends = (raw: string) => [
  [...raw.slice(0, 2 * MAX_NAME_CHECK)].slice(0, MAX_NAME_CHECK).join(""),
  [...raw.slice(-2 * MAX_NAME_CHECK)].slice(-MAX_NAME_CHECK).join(""),
];
/** The part of a name the checks read: all of it, or an over-long one's two ends. */
const readPart = (s: string | null | undefined) => {
  const raw = s ?? "";
  return overLong(raw) ? ends(raw).join(" ") : raw;
};
/** More lines than this in one name make it never known (a real name has one). */
const MAX_SOURCES = 4;

/** A character that expands to more than 4 once compatibility forms are expanded, with no Latin letter or digit in
 *  its expansion: the Arabic ligatures (ﷺ is 18 letters) and a few Japanese and Korean squares. Every one of them
 *  is read as the first letter of its expansion, so a name full of them costs no more to check than any other and
 *  nothing in it is dropped. Checked over all of Unicode: the only expanders past 4 with a Latin letter are ㎮ ㎯
 *  ("rad∕s"), kept whole. */
const shrink = (l: string) =>
  l.replace(/[^\x00-\x7f]/gu, (c) => {
    const n = c.normalize("NFKD");
    return n.length > 4 && !/[A-Za-z0-9]/.test(n) ? [...n][0]! : c;
  });
/** A name cut to its first and last MAX_NAME_CHECK characters, every line in them kept (a longer one is
 *  a scam, as tokenVerdict flags it). */
const clipName = (raw: string) => shrink(readPart(raw));

/** A name as stored, and when it holds a direction mark (overrides, embeddings, isolates), also reversed whole, with each
 *  stretch after \u202e or \u2067 reversed in place ("\u202eCDSU" and "US\u202eCD" both show USDC), and in the order a
 *  screen draws it (drawn). A name with right-to-left letters but no mark is also read as drawn, since those letters
 *  reorder the digits and signs next to them ("FREE ا4RDROP" shows 4ا). Every check reads every reading. */
const readings = perVerdict((s: string): string[] =>
  MARK.test(s)
    ? [...new Set([s, [...s].reverse().join(""), s.replace(/[\u202e\u2067]([^\u202c\u2069\n]*)/g, (_, run: string) => [...run].reverse().join("")), drawn(s)])]
    : [...s].some((c) => bidiClass(c) === "R" || bidiClass(c) === "AL")
      ? [...new Set([s, drawn(s)])]
      : [s]);
const MARK = /[\u202a-\u202e\u2066-\u2069]/;
/** Each code point's bidi class (UAX #9 Table 4, from bidi-classes.ts): the runs' first code points, searched by halving. */
const BIDI_START: number[] = [];
const BIDI_CLASS: string[] = [];
for (const e of BIDI_CLASSES.split(",")) {
  const [hex, c] = e.split(" ");
  BIDI_START.push(parseInt(hex!, 16));
  BIDI_CLASS.push(c!);
}
const bidiClass = (c: string) => {
  const cp = c.codePointAt(0)!;
  let lo = 0;
  for (let hi = BIDI_START.length - 1; lo < hi; ) {
    const mid = (lo + hi + 1) >> 1;
    if (BIDI_START[mid]! <= cp) lo = mid;
    else hi = mid - 1;
  }
  return BIDI_CLASS[lo]!;
};
/** Each opening bracket's closing one, and each closing bracket as it is compared (〈 U+2329 closes with 〉 U+3009, its
 *  canonical equivalent), from brackets.ts. */
const CLOSE_OF = new Map(BRACKETS.match(/../gu)!.map((p) => [...p]).map(([o, c]) => [o!, c!.normalize("NFC")] as [string, string]));
const CLOSING = new Map(BRACKETS.match(/../gu)!.map((p) => [...p]).map(([, c]) => [c!, c!.normalize("NFC")] as [string, string]));
/** Each character and the one a screen draws in its place in right-to-left text (mirrors.ts). */
const MIRROR = new Map(MIRRORS.match(/../gu)!.map((p) => [...p] as [string, string]));
/** Each line in the order the Unicode bidi algorithm draws it in a left-to-right paragraph, from its explicit marks
 *  (X1 to X8: nested overrides, embeddings and isolates, at most 125 deep), each character's bidi class (bidi-classes.ts),
 *  with those of no direction dropped (X9), the W rules (W1 to W7: marks, digits, separators and terminators such as $),
 *  paired brackets (N0), neutrals (N1, N2), I1 and I2, and L2 reordering, each over an isolating run sequence (BD13).
 *  Isolate marks stay as neutrals (X5a, X6a), a first-strong isolate takes its first letter's direction (X5c), neutrals
 *  are resolved across an isolate to its closing mark and take the higher level at a run's ends (BD13, X10), paragraph
 *  separators end every override (P1), trailing spaces and tabs return to the paragraph's level (L1), and mirrored
 *  characters in right-to-left text are drawn as their mirrors (L4).
 *  "\u202eCD\u202dUS" draws USDC, "\u202bM\u200f41\u200fCL\u202c" draws CL41M, and "\u202bC\u200f$5U$D" draws $5U$DC.
 *  Checked against every left-to-right case of Unicode 18's conformance files (BidiCharacterTest.txt, BidiTest.txt): all
 *  match (9 Dec 2026; the cases once missed are in wallet-bidi-conformance.test.ts). Exported for those tests. */
export const drawn = (s: string) =>
  s
    // P1: every paragraph separator ends a paragraph, and with it every override and embedding
    .split(/[\n\r\u001c-\u001e\u0085\u2029]/)
    .map((ln) => {
      // `opener`: where an isolate's opening mark sits in `chars`, so its closing mark can be paired with it
      const stack: { level: number; dir: "L" | "R" | null; isolate: boolean }[] = [{ level: 0, dir: null, isolate: false }];
      // X1: marks past the deepest level (125) are counted, so the closing marks that answer them close nothing else
      let overIsolates = 0;
      let overEmbeddings = 0;
      let validIsolates = 0;
      /** BD9: the isolate opening marks not yet closed, by index in `chars` */
      const openIsolates: number[] = [];
      /** An isolate's opening and closing marks, each at the other's index (-1: unpaired) */
      const pair: number[] = [];
      const chars: string[] = [];
      const base: number[] = [];
      type Type = "L" | "R" | "AL" | "EN" | "AN" | "ES" | "ET" | "CS" | "NSM" | null;
      const types: Type[] = [];
      const cps = [...ln];
      // X5c: a first-strong isolate is right-to-left when the first strong letter inside it (outside isolates nested in
      // it) is, else left-to-right. Each character's class is worked out once (only on a line with such an isolate),
      // so each scan is a pass of comparisons: nested isolates in a name of a few thousand characters stay cheap.
      let cls: number[] | null = null;
      const firstStrongRtl = (from: number) => {
        cls ??= cps.map((c) => {
          const k = bidiClass(c);
          return k === "LRI" || k === "RLI" || k === "FSI" ? 3 : k === "PDI" ? 4 : k === "L" ? 1 : k === "R" || k === "AL" ? 2 : 0;
        });
        for (let k = from, depth = 0; k < cls.length; k++) {
          const t = cls[k]!;
          if (t === 3) depth++;
          else if (t === 4) {
            if (depth === 0) return false;
            depth--;
          } else if (depth === 0 && t !== 0) return t === 2;
        }
        return false;
      };
      for (const [at, c] of cps.entries()) {
        const top = stack[stack.length - 1]!;
        const odd = top.level % 2 === 0 ? top.level + 1 : top.level + 2;
        const even = top.level % 2 === 0 ? top.level + 2 : top.level + 1;
        const open = (level: number, dir: "L" | "R" | null, isolate: boolean) => {
          if (level <= 125 && overIsolates === 0 && overEmbeddings === 0) {
            if (isolate) validIsolates++;
            stack.push({ level, dir, isolate });
          } else if (isolate) overIsolates++;
          else if (overIsolates === 0) overEmbeddings++;
        };
        if (c === "\u202b" || c === "\u202e") open(odd, c === "\u202e" ? "R" : null, false);
        else if (c === "\u202a" || c === "\u202d") open(even, c === "\u202d" ? "L" : null, false);
        else if (c === "\u2066" || c === "\u2067" || c === "\u2068") {
          // X5a: an isolate's opening mark stays, as a neutral at the level outside it (or the override's direction)
          const o = chars.length;
          chars.push(c);
          base.push(top.level);
          types.push(top.dir);
          pair.push(-1);
          openIsolates.push(o);
          if (c === "\u2067" || (c === "\u2068" && firstStrongRtl(at + 1))) open(odd, null, true);
          else open(even, null, true);
        } else if (c === "\u202c") {
          if (overIsolates > 0) {
            // inside an isolate past the deepest level: nothing to close
          } else if (overEmbeddings > 0) overEmbeddings--;
          else if (stack.length > 1 && !top.isolate) stack.pop();
        } else if (c === "\u2069") {
          const o = openIsolates.pop() ?? -1;
          if (overIsolates > 0) overIsolates--;
          else if (validIsolates > 0) {
            overEmbeddings = 0;
            stack.length = stack.findLastIndex((e) => e.isolate);
            validIsolates--;
          }
          // X6a: so does its closing mark, at the level outside it once closed
          const out = stack[stack.length - 1]!;
          if (o >= 0) pair[o] = chars.length;
          pair.push(o);
          chars.push(c);
          base.push(out.level);
          types.push(out.dir);
        } else {
          const k = bidiClass(c);
          // X9: a character of no direction (a zero-width joiner, a soft hyphen) is dropped
          if (k === "BN") continue;
          const type: Type =
            top.dir ??
            (k === "L" || k === "R" || k === "AL" || k === "EN" || k === "AN" || k === "ES" || k === "ET" || k === "CS" || k === "NSM" ? k : null);
          chars.push(c);
          base.push(top.level);
          types.push(type);
          pair.push(-1);
        }
      }
      const own = (level: number): "L" | "R" => (level % 2 === 0 ? "L" : "R");
      // X10: a level run starts (sos) and ends (eos) with the direction of the higher of its level and the level next
      // to it (the paragraph's, 0, at the line's ends)
      const edge = (i: number, next: number) => own(Math.max(base[i]!, next >= 0 && next < chars.length ? base[next]! : 0));
      const side = (t: Type) => (t === "L" ? "L" : "R");
      // Isolating run sequences (BD13): past an isolate's opening mark comes its closing mark, so the text inside an
      // isolate is not part of the text around it. An opening mark left unclosed ends its sequence. The W and N rules
      // read each sequence; each reads every character a bounded number of times, so this stays linear.
      const opening = (i: number) => chars[i] === "\u2066" || chars[i] === "\u2067" || chars[i] === "\u2068";
      const inSeq = new Uint8Array(chars.length);
      for (let first = 0; first < chars.length; first++) {
        if (inSeq[first]) continue;
        const seq: number[] = [];
        for (let i = first; ; ) {
          seq.push(i);
          inSeq[i] = 1;
          // BD13: a level run that ends with an isolate's opening mark goes on at its closing mark; past the deepest
          // level the opening mark does not end a level run (the text inside has its level), so the run just goes on
          const n = opening(i) && (i + 1 >= chars.length || base[i + 1] !== base[i]) ? pair[i]! : i + 1;
          if (n < 0 || n >= chars.length || base[n] !== base[i]) break;
          i = n;
        }
        const sos = edge(first, first - 1);
        // the combining marks as they came, for N0's last step
        const wasMark = seq.map((i) => types[i] === "NSM");
        const at = (k: number) => (k >= 0 && k < seq.length ? types[seq[k]!] : undefined);
        // W1: a combining mark takes the class of the character before it (sos at the start), a neutral after an isolate mark
        for (const [k, i] of seq.entries()) {
          if (types[i] !== "NSM") continue;
          const p = seq[k - 1];
          types[i] = p === undefined ? sos : opening(p) || chars[p] === "\u2069" ? null : types[p]!;
        }
        // W2: a European digit after an Arabic letter is an Arabic number. W3: Arabic letters are right-to-left letters.
        let strong: Type = sos;
        for (const i of seq) {
          const t = types[i];
          if (t === "L" || t === "R" || t === "AL") strong = t;
          else if (t === "EN" && strong === "AL") types[i] = "AN";
        }
        for (const i of seq) if (types[i] === "AL") types[i] = "R";
        // W4: one separator between two numbers of a kind joins them ("1,5", "1+5")
        for (let k = 1; k + 1 < seq.length; k++) {
          const t = at(k);
          if (at(k - 1) === "EN" && at(k + 1) === "EN" && (t === "ES" || t === "CS")) types[seq[k]!] = "EN";
          else if (at(k - 1) === "AN" && at(k + 1) === "AN" && t === "CS") types[seq[k]!] = "AN";
        }
        // W5: terminators ($, %, #) next to a European number are part of it
        for (let k = 0; k < seq.length; ) {
          if (at(k) !== "ET") {
            k++;
            continue;
          }
          let j = k;
          while (at(j) === "ET") j++;
          if (at(k - 1) === "EN" || at(j) === "EN") for (let x = k; x < j; x++) types[seq[x]!] = "EN";
          k = j;
        }
        // W6: other separators and terminators are neutrals. W7: a European number after a Latin letter (or sos) is Latin.
        for (const i of seq) if (types[i] === "ES" || types[i] === "ET" || types[i] === "CS") types[i] = null;
        strong = sos;
        for (const i of seq) {
          const t = types[i];
          if (t === "L" || t === "R") strong = t;
          else if (t === "EN" && strong === "L") types[i] = "L";
        }
        // N0: brackets paired within the sequence (BD16: at most 63 open at once) take the direction of its level when a
        // letter of that direction is inside them; else, when a letter of the other direction is inside, the direction
        // of the first letter before them (or sos), if that is the other one too; else the level's. Numbers count as
        // right-to-left; brackets with no letter inside stay neutral. ("\u202b(DC)US" draws US(DC).)
        const openers: { close: string; at: number }[] = [];
        const pairs: [number, number][] = [];
        for (const [k, i] of seq.entries()) {
          if (types[i] !== null) continue;
          const close = CLOSE_OF.get(chars[i]!);
          if (close !== undefined) {
            if (openers.length === 63) break;
            openers.push({ close, at: k });
          } else if (CLOSING.has(chars[i]!)) {
            const want = CLOSING.get(chars[i]!);
            const t = openers.findLastIndex((o) => o.close === want);
            if (t >= 0) {
              pairs.push([openers[t]!.at, k]);
              openers.length = t;
            }
          }
        }
        pairs.sort((a, b) => a[0] - b[0]);
        const e = own(base[first]!);
        for (const [o, c] of pairs) {
          let inside: "L" | "R" | null = null;
          for (let k = o + 1; k < c && inside !== e; k++) {
            const t = types[seq[k]!];
            if (t !== null) inside = side(t);
          }
          if (inside === null) continue;
          let dir = e;
          if (inside !== e) {
            let prior = sos;
            for (let k = o - 1; k >= 0; k--) {
              const t = types[seq[k]!];
              if (t !== null) {
                prior = side(t);
                break;
              }
            }
            dir = prior;
          }
          // and the combining marks right after each bracket take its direction too
          for (const b of [o, c]) for (let k = b; k === b || (k < seq.length && wasMark[k]); k++) types[seq[k]!] = dir;
        }
      }
      // N1 and N2: a run of neutrals takes the direction of the strong letters on both sides when they agree (at the
      // same embedding level, the run's edge direction at its ends (X10); numbers count as right-to-left), else the
      // direction of its embedding level.
      const before: string[] = [];
      for (let i = 0; i < chars.length; i++) {
        const p = chars[i] === "\u2069" && pair[i]! >= 0 ? pair[i]! : i - 1;
        before[i] = p < 0 || base[p] !== base[i] ? edge(i, p) : types[p] !== null ? side(types[p]) : before[p]!;
      }
      const after: string[] = [];
      for (let i = chars.length - 1; i >= 0; i--) {
        const q = opening(i) ? pair[i]! : i + 1;
        after[i] =
          q < 0 ? own(base[i]!) : q >= chars.length || base[q] !== base[i] ? edge(i, q) : types[q] !== null ? side(types[q]) : after[q]!;
      }
      for (let i = 0; i < chars.length; i++) if (types[i] === null) types[i] = before[i] === after[i] ? (before[i] as "L" | "R") : own(base[i]!);
      // I1 and I2: at an even level right-to-left letters go up one and numbers two; at an odd level Latin letters and
      // numbers go up one.
      const levels = base.map((l, i) => {
        const t = types[i];
        if (l % 2 === 0) return l + (t === "R" ? 1 : t === "EN" || t === "AN" ? 2 : 0);
        return l + (t === "L" || t === "EN" || t === "AN" ? 1 : 0);
      });
      // L1: a segment separator (tab), and the spaces and isolate marks before it or at the line's end, are drawn at
      // the paragraph's level, so trailing spaces never move into a reversed run
      for (let i = chars.length - 1, reset = true; i >= 0; i--) {
        const k = bidiClass(chars[i]!);
        if (k === "S") {
          levels[i] = 0;
          reset = true;
        } else if (reset && (k === "WS" || k === "LRI" || k === "RLI" || k === "FSI" || k === "PDI")) levels[i] = 0;
        else reset = false;
      }
      // L4: a mirrored character in right-to-left text is drawn as its mirror (")" as "(")
      for (let i = 0; i < chars.length; i++) if (levels[i]! % 2 === 1) chars[i] = MIRROR.get(chars[i]!) ?? chars[i]!;
      const max = Math.max(0, ...levels);
      const lowestOdd = Math.min(max + 1, ...levels.filter((l) => l % 2 === 1));
      // L2: from the highest level down to the lowest odd one, reverse every run at that level or higher
      for (let level = max; level >= lowestOdd; level--) {
        for (let i = 0; i < chars.length; ) {
          if (levels[i]! < level) {
            i++;
            continue;
          }
          let j = i;
          while (j < chars.length && levels[j]! >= level) j++;
          // in place, so each level costs one pass over the line
          for (let x = i, y = j - 1; x < y; x++, y--) {
            const c = chars[x]!;
            chars[x] = chars[y]!;
            chars[y] = c;
            const l = levels[x]!;
            levels[x] = levels[y]!;
            levels[y] = l;
          }
          i = j;
        }
      }
      return chars.join("");
    })
    .join("\n");

/** A reading shaped like a website address (module level: the bait headline and the website caution both read it). */
const shaped = (r: string) => {
  // every shape has a dot or a colon, and no look-alike folds into one, so a reading with neither is skipped
  if (!/[.:]/.test(plain(r)) && !/[.:]/.test(composed(r))) return false;
  const scan = (f: (s: string) => string) => f(r).toLowerCase();
  const words = (x: string) => x.replace(/_/g, " ");
  return LINK.test(words(scan(foldLetters))) || LINK.test(words(scan(composed))) || DOTTED.test(scan(foldMixed).replace(/\s+\.\s+/g, ".")) ||
    DOTTED.test(scan(composed).replace(/\s+\.\s+/g, "."));
};

export function tokenVerdict(t: VerdictInput): Verdict {
  // a mint that is not a string (a caller's parse gone wrong) never matches a network with no such mint
  if (typeof t.mint === "string" && t.mint === USDC_MINT[t.network]) {
    const line = t.network === "mainnet"
      ? "Circle’s USDC, the verified mint. Your pockets hold this."
      : "Pawket test dollars, the stand-in for USDC while Pawket is in testing. Your pockets hold this.";
    return { status: "verified", line, reasons: [] };
  }
  if (t.network === "devnet" && t.mint === CIRCLE_DEVNET_USDC_MINT) {
    return { status: "verified", line: "Circle’s devnet USDC, the verified mint. Pawket’s pockets use Pawket test dollars instead, so they don’t hold this.", reasons: [] };
  }
  if (typeof t.mint === "string" && t.mint === TETHER_USDT_MINT[t.network]) {
    return { status: "verified", line: "Tether’s USDT, the verified mint.", reasons: [] };
  }

  for (const m of verdictCaches) m.clear();
  // shortcut: of a name longer than 256 characters (any number of lines), only the first and last
  // MAX_NAME_CHECK characters are judged; such a name is never known (see below)
  const clip = clipName;
  const name = clip(t.claimedName ?? "");
  const symbol = clip(t.claimedSymbol ?? "");
  // counted only up to MAX_SOURCES, and of an over-long field only in the part the verdict reads, so it costs no more
  const lines = (s: string | null | undefined) => {
    const x = overLong(s ?? "") ? clip(s ?? "") : (s ?? "");
    let n = 1;
    for (let i = x.indexOf("\n"); i !== -1 && n <= MAX_SOURCES; i = x.indexOf("\n", i + 1)) n++;
    return n;
  };
  const tooLong = (t.claimedName ?? "").length + 1 + (t.claimedSymbol ?? "").length > MAX_NAME_PLAIN;
  const tooManyLines = lines(t.claimedName) > MAX_SOURCES || lines(t.claimedSymbol) > MAX_SOURCES;
  // The line is the first reason's headline, in the wording approved for the Your wallet page.
  const scam: string[] = [];
  let line = "";
  const flag = (headline: string, reason: string) => {
    if (!line) line = headline;
    scam.push(reason);
  };
  // Name and symbol are checked apart, so a symbol cannot complete a word of the name.
  // Each brand by its ticker and its full name ("USD Coin", "Tether USD"). "Tether" alone is not USDT ("Tether Gold").
  // A right-to-left override is read every way it can show (readings).
  const either = (s: string, b: string[]) => readings(s).some((r) => claims(r, b));
  if (either(name, ["USDC", "USDCOIN"]) || either(symbol, ["USDC", "USDCOIN"])) {
    // on devnet the verified mint is Pawket's test dollars, so another one may still be Circle's (its devnet USDC)
    flag(t.network === "mainnet" ? "Looks like USDC, but it isn’t Circle’s." : "Looks like USDC, but it isn’t the test USDC Pawket uses.", "Same name or symbol as USDC, but a different mint");
  }
  if (either(name, ["USDT", "TETHERUSD"]) || either(symbol, ["USDT", "TETHERUSD"])) {
    flag("Looks like USDT, but it isn’t Tether’s.", "Same name or symbol as USDT, but a different mint");
  }
  if (readings(name).some(bait) || readings(symbol).some(bait)) {
    // the approved link headline only when the name is also shaped like a website ("Claim 500 SOL at sol-rewards.click")
    if ([name, symbol].some((x) => readings(x).some(shaped))) {
      flag("Its name is a link: a common trick to empty wallets.", "The name sends you to a website or tells you to claim something");
    } else {
      flag("Its name tells you to claim something: a common trick to empty wallets.", "The name tells you to claim something or announces an airdrop");
    }
  }
  const hp = t.coingecko.state === "data" ? t.coingecko.isHoneypot : null;
  // some answers carry the flag as text ("true", "yes")
  if (hp === true || (typeof hp === "string" && /^\s*(true|yes)\s*$/i.test(hp))) {
    flag("CoinGecko flags it as a honeypot: you can buy it but not sell it.", "CoinGecko flags it as a honeypot");
  }
  // A name or symbol longer than the checks read keeps its middle unread, where a claim could hide: that alone is a sign.
  if (overLong(t.claimedName) || overLong(t.claimedSymbol)) {
    flag("Its name is too long to check: a common way to hide a scam.", "Its name is too long for us to read all of it, so it could hide a claim");
  }
  if (scam.length > 0) return { status: "scam", line, reasons: scam };

  const cg = t.coingecko;
  const listed = t.network === "mainnet" && t.listing?.state === "match";
  const why: string[] = [];
  if (cg.state === "no-data") {
    why.push(
      cg.why === "not-covered"
        ? "CoinGecko only covers mainnet tokens, so it has nothing on this one"
        : cg.why === "error"
          ? "We couldn’t reach CoinGecko, so this token is unchecked"
          : cg.why === "skipped"
            ? "Too many tokens to check them all, so this one was skipped"
            : cg.why === "slow"
              ? "CoinGecko was slow to answer, so we stopped before checking this one"
          : "CoinGecko has no trading data for this token",
    );
  } else if (cg.liquidityUsd === "unread") {
    why.push("We couldn’t read its trading on CoinGecko, so this token is unchecked");
  } else if (cg.liquidityUsd === null || !Number.isFinite(cg.liquidityUsd) || cg.liquidityUsd < MIN_LIQUIDITY_USD) {
    why.push("Little or no trading: no pool on CoinGecko holds enough to sell into");
  }
  if (cg.state === "data" && !listed) {
    const ls = t.listing?.state;
    why.push(
      ls === "stale" || ls === "error"
        ? "We couldn’t check its CoinGecko listing just now, so this token is unchecked"
        : ls === "mismatch"
          ? "CoinGecko’s listing gives a different address, so this isn’t the listed token"
          : ls === "unlinked"
            ? "CoinGecko’s data on this token names no listed coin"
            : "No CoinGecko listing for this exact token",
    );
  }
  for (const x of t.extensions ?? []) {
    if (HARMLESS_EXTENSIONS.has(x)) continue;
    const r = (Object.hasOwn(EXTENSION_REASON, x) ? EXTENSION_REASON[x] : undefined) ?? "It has extra built-in rules we can’t check";
    if (!why.includes(r)) why.push(r);
  }
  if (active(t.freezeAuthority)) why.push("Its issuer can freeze your tokens at any time");
  if (active(t.mintAuthority)) why.push("Its issuer can create more of it whenever they like");
  if (t.freezeAuthority === undefined || t.mintAuthority === undefined) why.push("We couldn’t read who controls it");
  // as written: shrink() can turn a character into ASCII ("㈞" into "("), so the raw name and symbol are read
  if (unusual(readPart(t.claimedName)) || unusual(readPart(t.claimedSymbol))) why.push("Its name uses unusual characters, a common way to disguise a token");
  // Website-shaped names: a caution for an unlisted token, nothing for one CoinGecko lists under this exact mint.
  // The name is only ever shown as text, never as a link.
  // "_" separates like a space ("free_rewards.xyz"). The whole name is read (up to MAX_NAME_CHECK at each end), so an
  // address after a long run of padding is still seen.
  // name and symbol apart, so an override running to the name's end does not swallow the symbol (an address only
  // ever lies within one of them); never read for a listed token, which never gets the caution
  const websiteShaped = !listed && [name, symbol].some((x) => readings(x).some(shaped));
  if (tooLong) why.push("Its name is unusually long for a token");
  if (tooManyLines) why.push("Its name runs over more lines than a token’s name should");
  if (websiteShaped && !listed) why.push("This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.");
  // "no" or "false" as text is CoinGecko saying it can be sold, as false is
  const sellable = cg.state === "data" && (cg.isHoneypot === false || (typeof cg.isHoneypot === "string" && /^\s*(false|no)\s*$/i.test(cg.isHoneypot)));
  if (cg.state === "data" && !sellable) why.push("CoinGecko couldn’t tell whether it can be sold");

  if (why.length === 0 && listed && cg.state === "data" && renounced(t.mintAuthority) && renounced(t.freezeAuthority)) {
    return { status: "known", line: "A known Solana token, listed on CoinGecko. Pawket doesn’t use it, so it isn’t in your pockets.", reasons: [] };
  }
  return { status: "unknown", line: "Pawket doesn’t recognise this token, so it can’t vouch for it.", reasons: why };
}
