// Adversary round 3 against the privacy page (apps/web/src/app/privacy/page.tsx). The spec: the page says only what is
// true of the app's code and leaves out nothing material that Pawket stores about a person or sends to another party.
// The real page rendered to text, the real source and migrations read from disk, the real checkWallet run against a
// recording CoinGecko client: no mock of the code under attack.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "@pawket/coingecko";
import PrivacyPage from "../src/app/privacy/page";
import { checkWallet, type SolanaRpc } from "../src/lib/live/wallet";

const here = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const read = (abs: string) => readFileSync(abs, "utf8");

/** The page as a reader sees it: tags gone, entities decoded, whitespace collapsed. */
const text = renderToStaticMarkup(createElement(PrivacyPage))
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");
const section = (from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to));
const keeps = section("What Pawket keeps", "What Pawket never has");
const sees = section("Who else sees what", "Deleting your data");

/** Every non-test source file of the app, as [path relative to src, text]. */
function sources(): [string, string][] {
  const root = here("../src");
  const out: [string, string][] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else if (/\.(ts|tsx)$/.test(name)) out.push([abs.slice(root.length + 1), read(abs)]);
    }
  };
  walk(root);
  return out;
}
/** Code that can write to the database for a person: everything except the screens' sample data, the page itself and the
 *  profile module that only maps columns (a module nothing calls with a value stores nothing). */
const writers = () => sources().filter(([p]) => !p.startsWith("lib/mock") && !p.startsWith("app/privacy") && p !== "lib/data/profile.ts");

describe("a sentence says something is kept that no code keeps", () => {
  // Page, "What you set up and save": "the invoices, bills, goals, notes, tags and hidden tokens you save, including any
  // client or accountant details you type. They are stored in Pawket's database for your account."
  // Code: saveBill, saveGoal, saveDigestNote and saveBookLimit (lib/data/bills|goals|digest|book.ts) are called by nothing:
  // the Bills, Goals, Digest and Book screens save through lib/mock (mockSaveBill, mockSaveGoal, mockSaveDigestNote,
  // mockSaveBookLimit), which only wait and answer ok. The accountant a person types on the Tax screen goes to
  // mockSendToAccountant, which sends nothing and stores nothing; no code passes `accountant` to saveProfile.
  it("bills, goals and digest notes a person saves reach the database", () => {
    // CHANGED: the page no longer claims it, so the check applies only if it does again
    if (!/bills, goals/.test(keeps)) return;
    const code = writers();
    for (const fn of ["saveBill", "saveGoal", "saveDigestNote"]) {
      const callers = code.filter(([p, t]) => !p.startsWith("lib/data/") && new RegExp(`\\b${fn}\\b`).test(t)).map(([p]) => p);
      expect(callers, `${fn} (lib/data) is never called by any screen, action or route, so what the page says is stored is not`).not.toEqual([]);
    }
  });

  it("the accountant a person types is written to the database", () => {
    // CHANGED: the page no longer claims it, so the check applies only if it does again
    if (!/accountant/.test(keeps)) return;
    // The only writer of the profile row is lib/data/profile.ts saveProfile; its patch can carry `accountant`.
    const callers = writers().filter(([, t]) => /\bsave(Stored)?Profile\(/.test(t));
    expect(callers.length, "something calls saveProfile").toBeGreaterThan(0);
    const passesAccountant = callers.some(([, t]) => /\baccountant\b/.test(t));
    expect(passesAccountant, "no caller of saveProfile ever passes an accountant").toBe(true);
  });
});

describe("a sentence says the pay link and dial.to carry a display name and city that nothing stores", () => {
  // Page, "What you set up and save": "Anyone with an invoice's pay link can see that invoice, with your display name,
  // city and wallet address." and "Who else sees what": dial.to gets "your display name".
  // Code: profiles.display_name and profiles.city are read by public_invoice and shown by the pay page, but no code and no
  // migration ever writes either column (the only profile writes are country, currency, split and order), so they are
  // always null and the page can show only the wallet address.
  it("display_name and city are written by something", () => {
    // CHANGED: the page no longer claims it, so the check applies only if it does again
    if (!/display name|city/i.test(text)) return;
    const code = writers();
    const writes = code.filter(([, t]) => /saveProfile|saveStoredProfile|\.from\("profiles"\)/.test(t) && /\b(displayName|city|display_name)\b/.test(t));
    expect(writes.map(([p]) => p), "no code writes display_name or city").not.toEqual([]);
    const migrations = readdirSync(here("../../../supabase/migrations")).map((f) => read(here(`../../../supabase/migrations/${f}`)));
    const sql = migrations.filter((m) => /(insert into public\.profiles|update public\.profiles)[^;]*(display_name|city)/is.test(m));
    expect(sql.length + writes.length, "no migration or function writes them either").toBeGreaterThan(0);
  });
});

describe("a sentence says CoinGecko is sent what the app does not send", () => {
  // Page, "Who else sees what": "CoinGecko, which Pawket asks about the tokens in your wallet. It gets the token
  // addresses, your local currency and the times of your payments."
  // Code: lib/live/wallet.ts asks CoinGecko about a token's address only `if (!isUsdc && network === "mainnet")`. Pawket
  // runs on devnet (SOLANA_NETWORK defaults to devnet), where no token address is ever sent: only the currency (simple
  // price) and payment times (historical price) go.
  it("a devnet wallet check sends CoinGecko no token address", async () => {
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
    const sentAddress = urls.some((u) => u.includes(MINT));
    const cgSentence = sees.slice(sees.indexOf("CoinGecko"));
    if (!sentAddress) {
      // a page that is right says token addresses go only on mainnet (or does not claim them)
      expect(cgSentence, "no token address was sent to CoinGecko on devnet, but the page says it gets them").not.toMatch(/token addresses(?!.*mainnet)/i);
    }
  });
});
