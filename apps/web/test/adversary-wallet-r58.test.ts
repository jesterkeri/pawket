// Adversary wallet round 58.
//
// A. Ordinary names in Greek, Armenian, Bulgarian and Macedonian are called scams.
// Rule (apps/web/src/lib/live/AGENTS.md): "Ordinary real Solana token names, in any language, are not flagged as scams."
// The names below are real words, taken from the Unicode CLDR data that ships with Node 22 (ICU 78.2, CLDR 48.0) through
// Intl.DisplayNames, not made up:
//   new Intl.DisplayNames(["el"], { type: "region" }).of("PH")       Philippines, in Greek
//   new Intl.DisplayNames(["el"], { type: "currency" }).of("PHP")    Philippine peso, in Greek
//   new Intl.DisplayNames(["hy"], { type: "region" }).of("AT")       Austria, in Armenian
//   new Intl.NumberFormat("hy", { style: "unit", unit: "degree", unitDisplay: "long" }): the unit part, "degree", in Armenian
//   new Intl.DisplayNames(["bg"], { type: "currency" }).of("MUR")    Mauritian rupee, in Bulgarian
//   new Intl.DisplayNames(["mk"], { type: "language" }).of("ars")    Najdi Arabic, in Macedonian
// Cause: since the half-wild rule (commit 3b7b990) a word written wholly in Cyrillic, Greek or Armenian is read as USDC,
// USDT or "claim" when two of its letters are drawn like Latin letters and the rest are any other letters of that alphabet,
// with no Latin letter in the word at all. The same names pass against verdict.ts as it was before that commit.
//
// B. A reason that is untrue for the token.
// Rule: "Reasons are plain English, true for the token". wallet.ts keeps only the NAMES of a mint's Token-2022 extensions
// (MintFacts.extensions), so a pausableConfig whose pause authority was set to none (SetAuthority with AuthorityType::Pause
// and no new authority) is told to the holder as "Its issuer can pause it", though nobody can.
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import { describe, expect, it } from "vitest";
import { tokenVerdict } from "../src/lib/live/verdict";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
const verdict = (name: string | null, symbol: string | null = null) =>
  tokenVerdict({ mint: MINT, network: "mainnet", claimedName: name, claimedSymbol: symbol, mintAuthority: null, freezeAuthority: null, coingecko: { state: "no-data", why: "not-covered" } });

describe("ordinary real names in other alphabets are not scams", () => {
  it("control: a Greek and an Armenian word that are not read as claims stay unknown", () => {
    expect(verdict("Αυστρία").status).toBe("unknown");
    expect(verdict("Մավրիկիոս").status).toBe("unknown");
  });
  it.each([
    ["Greek: Philippines", "Φιλιππίνες"],
    ["Greek: Philippine peso", "Πέσο Φιλιππίνων"],
    ["Armenian: Austria", "Ավստրիա"],
    ["Armenian: degree", "աստիճան"],
    ["Bulgarian: Mauritian rupee", "Маврицийска рупия"],
    ["Macedonian: Najdi Arabic", "неџдиски арапски"],
  ])("%s is not a scam (name)", (_label, name) => {
    expect(verdict(name).status).not.toBe("scam");
  });
  it("a real Armenian word as the symbol is not a scam", () => {
    expect(verdict("Austria", "Ավստրիա").status).not.toBe("scam");
  });
});

const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const PAUSE_REASON = "Its issuer can pause it, so you might not be able to send or sell it";
const send = <T,>(v: T) => ({ send: async () => v });
const reply = (body: unknown, status = 200) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
const nodeWith = (extensions: unknown[]): SolanaRpc =>
  ({
    getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
      send({ value: f.programId.startsWith("Tokenz") ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
    getMultipleAccounts: (keys: unknown[], o: { encoding: string }) =>
      send({ value: keys.map(() => (o.encoding === "jsonParsed" ? { data: { parsed: { info: { mintAuthority: null, freezeAuthority: null, extensions } } } } : null)) }),
    getBalance: () => send({ value: BigInt(0) }),
  }) as unknown as SolanaRpc;
const cg = () => {
  const f: FetchLike = async (url) => (url.includes("/simple/price") ? reply({ error: "down" }, 500) : reply({}, 404));
  return createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
};
const reasonsFor = async (extensions: unknown[]) => {
  const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc: nodeWith(extensions), cg: cg() });
  if (!r.ok) throw new Error(r.error.message);
  return r.data.tokens.find((t) => t.id === MINT)!.reasons ?? [];
};

describe("an extension reason is true for the token", () => {
  it("control: a pause authority that is set is told as 'its issuer can pause it'", async () => {
    expect(await reasonsFor([{ extension: "pausableConfig", state: { authority: OWNER, paused: false } }])).toContain(PAUSE_REASON);
  });
  it("a pausableConfig whose pause authority is none does not say its issuer can pause it", async () => {
    expect(await reasonsFor([{ extension: "pausableConfig", state: { authority: null, paused: false } }])).not.toContain(PAUSE_REASON);
  });
});
