// Adversary round 1 against the judge path (branch build/judge-path, a361693): the README's "What a judge can do today",
// .github/submission/fields.md and the privacy page. The spec: every sentence shown to a person, and every sentence of
// README.md and fields.md, is plain English and true for the situation in which it is shown; no README or fields.md claim
// about the product is contradicted by the code. The real documents read from disk, the real checkWallet run against a
// recording CoinGecko client and a stand-in node, the real page rendered: nothing under attack is mocked.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import PrivacyPage from "../src/app/privacy/page";
import { SIGNUP_DEPOSIT_LAMPORTS } from "../src/lib/testdollars/config";
import { checkWallet, type SolanaRpc } from "./wallet-genesis";

const here = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const read = (rel: string) => readFileSync(here(rel), "utf8");
const readme = read("../../../README.md").replace(/\s+/g, " ");
const fields = read("../../../.github/submission/fields.md").replace(/\s+/g, " ");

describe("README step 7 says each token is checked with CoinGecko on a network where none is", () => {
  // README, "What a judge can do today", step 7 (the walk is "on devnet"): "Your wallet lists every token in it, each
  // checked with CoinGecko: is it the real mint, is it listed, does anyone trade it, is it a known scam pattern."
  // Code: lib/live/wallet.ts asks CoinGecko about a token's mint only `if (!isUsdc && network === "mainnet")`. Pawket runs
  // on devnet, so a judge's wallet check never asks whether a token is listed or traded: the card says "CoinGecko only
  // covers mainnet tokens, so it has nothing on this one". (fields.md's own API-feedback note says the same.)
  it("a devnet wallet check sends CoinGecko no token address, so 'each checked with CoinGecko' is false there", async () => {
    const step7 = /7\. \*\*Check your wallet\.\*\*[^]*?(?= Bills, Goals|$)/.exec(readme)?.[0] ?? "";
    expect(step7, "step 7 was not found in the README").toContain("Your wallet lists every token");
    const OWNER = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
    const MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
    const send = <T,>(v: T) => ({ send: async () => v });
    const rpc = {
      getTokenAccountsByOwner: (_o: unknown, f: { programId: string }) =>
        send({ value: f.programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" ? [{ account: { data: { parsed: { info: { mint: MINT, tokenAmount: { uiAmountString: "5" } } } } } }] : [] }),
      getMultipleAccounts: (keys: unknown[]) => send({ value: keys.map(() => null) }),
      getBalance: () => send({ value: BigInt(0) }),
    } as unknown as SolanaRpc;
    const urls: string[] = [];
    const reply = (body: unknown) => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
    const prices = { "usd-coin": { ngn: 1364.74, usd: 0.9997 }, tether: { ngn: 1364.37, usd: 0.9995 }, solana: { ngn: 84914, usd: 62.2 } };
    const f: FetchLike = async (url) => {
      urls.push(url);
      return url.includes("/simple/price") ? reply(prices) : reply({ data: [] });
    };
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, now: () => 1_800_000_000_000 });
    const r = await checkWallet(OWNER, { currency: "NGN", network: "devnet", rpc, cg });
    expect(r.ok).toBe(true);
    expect(urls.length, "CoinGecko was asked for rates").toBeGreaterThan(0);
    const asked = urls.some((u) => u.includes(MINT));
    // a README that is right says the listing and trading checks are mainnet only (or does not promise them on devnet)
    if (!asked) expect(step7, "no token was checked with CoinGecko on devnet, but step 7 says each one is").toMatch(/mainnet|devnet/i);
  });
});

describe("fields.md says the wallet needs no SOL, and the sign-up gift sends it SOL for its deposits", () => {
  // fields.md, "How does your project use Solana?": "gets a LazorKit passkey smart wallet: no seed phrase and no SOL."
  // Code: lib/testdollars/config.ts SIGNUP_DEPOSIT_LAMPORTS (0.02 SOL) is sent with the 50 test dollars because "the new
  // wallet pays the small account deposits for its pockets and invoices, which the wallet's relayer does not". The
  // wallet holds and spends SOL (the README itself was changed to "no SOL to buy"; this sentence was not).
  it("the wallet sentence does not say 'no SOL' while the code gives and spends the wallet's SOL", () => {
    expect(SIGNUP_DEPOSIT_LAMPORTS, "the sign-up gift sends the wallet SOL").toBeGreaterThan(0);
    const sentence = /[^.]*LazorKit passkey smart wallet[^.]*\./.exec(fields)?.[0] ?? "";
    expect(sentence, "the wallet sentence was not found").toContain("passkey smart wallet");
    expect(sentence, "fields.md still tells the form's readers the wallet needs no SOL").not.toMatch(/no SOL(?! to buy)/);
  });
});

describe("the privacy page says it was last updated before the sentence it now carries was true", () => {
  // Page: "Last updated 12 December 2026" and, in "Who else sees what": "Pawket itself pays the network fees of your
  // wallet's transactions". Code: lib/relay/check.ts: LazorKit's own relayer "began refusing every request without an API
  // key (15 Dec), so Pawket's passkey wallets now send through this one": before 15 Dec, LazorKit's service paid those
  // fees. A reader is told the page was current on the 12th, and the sentence was not true then.
  it("'Last updated' is not before the 15 December change the page now describes", () => {
    const text = renderToStaticMarkup(createElement(PrivacyPage)).replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ");
    expect(text).toContain("Pawket itself pays the network fees of your wallet's transactions");
    const stated = /Last updated (\d{1,2}) (\w+) (\d{4})/.exec(text);
    expect(stated, "the page names no update date").not.toBeNull();
    const updated = new Date(`${stated![1]} ${stated![2]} ${stated![3]} 12:00 UTC`).getTime();
    const check = read("../src/lib/relay/check.ts").replace(/\s*\n\s*\/\/\s*/g, " ");
    const since = /began refusing every request without an API key \((\d{1,2}) (\w+)\)/.exec(check);
    expect(since, "the relay's start date is no longer in check.ts").not.toBeNull();
    const began = new Date(`${since![1]} ${since![2]} ${stated![3]} 12:00 UTC`).getTime();
    expect(updated, `page says last updated ${stated![0]}, but Pawket began paying wallet fees on ${since![1]} ${since![2]}`).toBeGreaterThanOrEqual(began);
  });
});
