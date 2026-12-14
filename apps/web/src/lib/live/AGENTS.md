# Wallet check

`tokenVerdict` gives each token in a Solana wallet a status (verified, known, unknown or scam) and plain-language
reasons; `checkWallet` in `wallet.ts` reads the chain and CoinGecko and calls it. These rules cover `verdict.ts`,
`wallet.ts` and the generated `tlds.ts`, `confusables.ts`, `latin-lookalikes.ts`, `mirrors.ts`, `brackets.ts` and `bidi-classes.ts`.

## Code Review Rules

- "known" requires all of: an exact chain and mint match to a trusted CoinGecko listing, renounced mint and freeze
  authorities, no Token-2022 extension that gives the issuer power over holders, no honeypot flag, and enough
  liquidity. Names, symbols, logos and token metadata never establish the
  match; a missing, stale or unavailable listing is unknown. "Known" means passed these checks, not safe or endorsed.
  Any disguised token shown as known is P0.
- Scam: a name or symbol that claims to be USDC or USDT (by ticker or full name, through look-alike letters from any
  script, accents, invisible characters, fullwidth forms, separators, spacing or right-to-left tricks), or that tells
  the holder to claim something or announces an airdrop, whatever the listing says. Claim and airdrop bait is read in
  English only (the words "claim" and "airdrop", however disguised): the same bait in another language is a known limit
  (Joshua, 12 Dec), so such a token is not flagged by its name, and every other check still applies to it. A disguise that keeps such a
  token from being a scam is P0. Look-alike letters are those Unicode's confusables table lists plus Pawket's own
  additions (LOOKALIKE in verdict.ts, which a missed look-alike is added to); besides those, at most a quarter of a
  brand's letters may be unknown (one of USDC's four), so names in other writing systems are not read as claims. Two or
  more look-alikes neither table lists is a known limit. A name or symbol too long for the checks to read whole (over 256 characters; real token names are far shorter, and the standard metadata caps a name at 32) is a
  scam too, since its unread middle could hide a claim.
- Ordinary real Solana token names, in any language, are not flagged as scams.
- A name shaped like a web address (a real top-level domain, a scheme, www, t.me, a path) gets exactly one neutral
  caution, "This token’s name looks like a website. Verify the token and avoid visiting links you don’t trust.",
  never a scam flag, never on a listed token, and never on a plain name ("Mr.Pepe", "Pepe 1.50", "Dr. Me"). The
  name is never made a link.
- Reasons are plain English, true for the token, never echo hostile text unsafely, and never carry a secret (an RPC
  error can hold the node's key).
- `tokenVerdict` and `checkWallet` never throw on hostile data, and a warm verdict takes under 100 ms per token, whatever
  its name and symbol hold (each is read whole up to 256 characters, and only at its ends beyond that).
- Every source of a name and symbol is read: Token-2022's own metadata, the account its metadata pointer names (only
  when that account describes this mint; otherwise the token is unchecked, never known; its entry is looked for in
  the account's first 4 KB and read whole from where it starts), Metaplex and CoinGecko. Each
  source is judged on its own, so no two can make a claim, or a too-long name, together; the token takes the worst.
- CoinGecko is asked about at most 25 tokens per check (its rate limit). Any later token is unknown, "skipped", never
  known, so a stranger who sends a wallet many tokens can push a real one to unknown: a known limit, safe-side only.
- A card shows one name and symbol (a scam card, the first source that makes it a scam, cut to 60 characters) and every
  reason of its worst sources. When a token's sources disagree, or a claim sits past the 60th character, a reason can
  name what another source says, not the name printed: a known limit, wording only (the status is still right).
- Known limits that leave a token unknown, never known (to fix after 15 Dec): a later metadata entry for the same mint
  is read only as far as the first 4 KB of the pointed account (a list that runs past 4 KB leaves the token unchecked); CoinGecko's listing name and symbol are read only when
  its token info names a coin (mainnet only).
- Known limit (to fix after 15 Dec, Codex wallet round 6): a Token-2022 Scaled UI Amount holding whose display amount the
  node rounds to zero is left out of the list (whether a token is held is read from that display amount).
- Known limits (to fix after 15 Dec, Codex wallet round 5): a field over 256 characters is judged on its first 2 KB, so
  a claim only at its far end gives no reason of its own (the token is still a scam, by its length); "Tokens checked"
  counts the rows shown, so it drops by one after a reload once a token is hidden.
- Known limits (to fix after 15 Dec, Codex wallet round 7): a Token-2022 mint the node sends as raw bytes (it could not
  parse it) gives no name, symbol or metadata pointer of its own, so a scam claim carried only there leaves the token
  unknown, never known; and a pointed or Metaplex entry whose name is over the read budget gives no symbol, so a claim
  only in that symbol gives no reason of its own (the token is still a scam, by the name's length).
- Known limit (to fix after 15 Dec): a Token-2022 scaled or interest-bearing balance the node sends as raw bytes is
  shown as base units over decimals, without the extension's multiplier (rare; the verdict is unaffected).
- The node must be on the network the verdicts are for (its genesis hash), or no verdicts are given. A missing price
  only leaves values out: every holding and its verdict still show.
- A code comment the code contradicts is a finding.
- Out of scope: the Wallet page UI, CoinGecko's own data quality, and the RPC provider.
