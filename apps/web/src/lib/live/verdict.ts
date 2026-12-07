import type { TokenStatus } from "@/lib/mock";

// The verdict rules for one token, as a pure function. No network, no clock.
// Never trusts a token's own name or symbol: only the mint decides what is verified.

/** The USDC Pawket's pockets hold: Circle's on mainnet; on devnet, Pawket's own test dollars
 *  (the stand-in the pockets program pins there), not Circle's devnet USDC. */
export const USDC_MINT = {
  devnet: "7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z",
  mainnet: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
} as const;
export type Network = keyof typeof USDC_MINT;

/** Tether's USDT mint. Pawket accepts USDT for payments; it keeps a freeze authority,
 *  so it is verified by its mint, like USDC. No official devnet USDT exists. */
export const TETHER_USDT_MINT: Partial<Record<Network, string>> = {
  mainnet: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
};

/** Least top-pool liquidity, in US dollars, for a token to count as traded. */
export const MIN_LIQUIDITY_USD = 10_000;

export type CoinGeckoView =
  | { state: "no-data"; why: "not-covered" | "not-found" | "error" }
  | {
      state: "data";
      coinId: string | null;
      isHoneypot: boolean | string | null;
      gtVerified: boolean | null;
      /** Biggest pool, null when CoinGecko lists none */
      liquidityUsd: number | null;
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
};

export type Verdict = { status: TokenStatus; line: string; reasons: string[] };

const active = (a: string | null | undefined) => typeof a === "string" && a !== "no";
const renounced = (a: string | null | undefined) => a === null || a === "no";
/** Letters that look like Latin ones in token names (Cyrillic, Greek, currency signs). */
const LOOKALIKE: Record<string, string> = {
  "С": "C", "с": "C", "Ϲ": "C", "ϲ": "C", "Ꮯ": "C", "Ⅽ": "C", "ⅽ": "C",
  "Ѕ": "S", "ѕ": "S", "$": "S",
  "Т": "T", "т": "T", "Τ": "T", "τ": "T", "₮": "T",
  "Ս": "U", "υ": "U", "∪": "U",
  "Ꭰ": "D", "Ⅾ": "D", "ⅾ": "D", "ԁ": "D",
};
/** Compatibility forms folded (fullwidth, ligatures), accents and invisible characters removed. */
const plain = (s: string) => s.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "");
/** A word reduced to its Latin capitals, so separators and look-alike letters cannot hide a claim. */
const skeleton = (s: string) =>
  [...plain(s)].map((c) => LOOKALIKE[c] ?? c).join("").toUpperCase().replace(/[^A-Z]/g, "");
/** True when a name or symbol claims `brand`: inside any one word ("USDC_v2"), or spelled out from the start ("U S D C", "USD Coin"). */
const claims = (text: string | null, brands: string[]) => {
  if (!text) return false;
  const words = plain(text).split(/\s+/).map(skeleton);
  const whole = words.join("");
  return brands.some((b) => words.some((w) => w.includes(b)) || whole.startsWith(b));
};
const LINKISH = /https?:|www\.|\bt\.me\b|\.(com|net|org|io|xyz|click|link|top|site|app|me)\b|\bclaim\b|\bairdrop\b/i;

export function tokenVerdict(t: VerdictInput): Verdict {
  if (t.mint === USDC_MINT[t.network]) {
    const line = t.network === "mainnet"
      ? "Circle’s USDC, the verified mint. Your pockets hold this."
      : "Pawket test dollars, the stand-in for USDC while Pawket is in testing. Your pockets hold this.";
    return { status: "verified", line, reasons: [] };
  }
  if (t.mint === TETHER_USDT_MINT[t.network]) {
    return { status: "verified", line: "Tether’s USDT, the verified mint.", reasons: [] };
  }

  const text = `${t.claimedName ?? ""} ${t.claimedSymbol ?? ""}`;
  // The line is the first reason's headline, in the wording approved for the Your wallet page.
  const scam: string[] = [];
  let line = "";
  const flag = (headline: string, reason: string) => {
    if (!line) line = headline;
    scam.push(reason);
  };
  if (claims(t.claimedName, ["USDC"]) || claims(t.claimedSymbol, ["USDC"])) {
    flag("Looks like USDC, but it isn’t Circle’s.", "Same name or symbol as USDC, but a different mint");
  }
  if (claims(t.claimedName, ["USDT", "TETHER"]) || claims(t.claimedSymbol, ["USDT", "TETHER"])) {
    flag("Looks like USDT, but it isn’t Tether’s.", "Same name or symbol as USDT, but a different mint");
  }
  if (LINKISH.test(plain(text))) {
    flag("Its name is a link: a common trick to empty wallets.", "The name sends you to a website or tells you to claim something");
  }
  if (t.coingecko.state === "data" && t.coingecko.isHoneypot === true) {
    flag("CoinGecko flags it as a honeypot: you can buy it but not sell it.", "CoinGecko flags it as a honeypot");
  }
  if (scam.length > 0) return { status: "scam", line, reasons: scam };

  const cg = t.coingecko;
  const why: string[] = [];
  if (cg.state === "no-data") {
    why.push(
      cg.why === "not-covered"
        ? "CoinGecko only covers mainnet tokens, so it has nothing on this one"
        : cg.why === "error"
          ? "We couldn’t reach CoinGecko, so this token is unchecked"
          : "No CoinGecko listing",
    );
  } else if (cg.liquidityUsd === null || cg.liquidityUsd < MIN_LIQUIDITY_USD) {
    why.push("Little or no trading: no pool on CoinGecko holds enough to sell into");
  }
  if (active(t.freezeAuthority)) why.push("Its issuer can freeze your tokens at any time");
  if (active(t.mintAuthority)) why.push("Its issuer can create more of it whenever they like");
  if (t.freezeAuthority === undefined || t.mintAuthority === undefined) why.push("We couldn’t read who controls it");
  if (cg.state === "data" && cg.isHoneypot !== false) why.push("CoinGecko couldn’t tell whether it can be sold");

  if (why.length === 0 && cg.state === "data" && renounced(t.mintAuthority) && renounced(t.freezeAuthority)) {
    const listed = cg.coinId !== null || cg.gtVerified === true;
    return {
      status: "known",
      line: listed
        ? "A known Solana token, listed on CoinGecko. Pawket doesn’t use it, so it isn’t in your pockets."
        : "Traded on Solana, and no one can freeze it or print more. Pawket doesn’t use it.",
      reasons: [],
    };
  }
  return { status: "unknown", line: "Pawket doesn’t recognise this token, so it can’t vouch for it.", reasons: why };
}
