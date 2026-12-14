// Adversary round 2 against the privacy page (apps/web/src/app/privacy/page.tsx). The spec: the page says only what is
// true of the app's code and leaves out nothing material that Pawket stores about a person or sends to another party.
// Real migrations in PGlite, the real page rendered to text, the real source read from disk: no mocks of the code under attack.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PGlite } from "@electric-sql/pglite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import PrivacyPage from "../src/app/privacy/page";
import { freshDb } from "./pay-limits-env";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const src = (rel: string) => read(`../src/${rel}`);
const repo = (rel: string) => read(`../../../${rel}`);

/** The page as a reader sees it: tags gone, entities decoded, whitespace collapsed. */
const text = renderToStaticMarkup(createElement(PrivacyPage))
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");
const section = (from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to));
const keeps = section("What Pawket keeps", "What Pawket never has");
const publicPart = section("What is public", "Who else sees what");
const sees = section("Who else sees what", "Deleting your data");

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
}, 60_000);

describe("a sentence is untrue for the code", () => {
  // Page, "Your connection": "Pawket counts requests by the network address they come from, the wallet and the invoice,
  // and deletes each count when its window ends, within minutes." Code: the only delete of expired windows is the first
  // statement of pay_take_attempt / pay_take_sponsor, so it runs only when the NEXT pay request arrives. A count made
  // by the last payer of the day (address, payer wallet, invoice in its key) stays for as long as no one else pays.
  it("an expired count (its address, wallet and invoice) is still stored when no later pay request has come", async () => {
    await db.exec("truncate public.pay_limit_counters");
    const key = "payer:203.0.113.5:7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z";
    await db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      const { rows } = await tx.query<{ outcome: string }>("select * from public.pay_take_attempt($1, 5, 100, 1)", ["client:203.0.113.5"]);
      expect(rows[0]!.outcome).toBe("ok");
      const s = await tx.query<{ outcome: string }>("select * from public.pay_take_sponsor(100, 1, $1::text[], $2::integer[])", [[key], [5]]);
      expect(s.rows[0]!.outcome).toBe("ok");
    });
    // the windows were 1 second long; let them end. Nothing else touches the database (no cron, no trigger).
    await new Promise((r) => setTimeout(r, 1500));
    const { rows } = await db.query<{ key: string }>("select key from public.pay_limit_counters where window_end <= now()");
    const connection = keeps.slice(keeps.indexOf("Your connection"), keeps.indexOf("Your browser"));
    // only a defect while the database keeps the row: a fix that deletes it at window end (a schedule) makes this pass
    if (rows.some((r) => r.key === key)) {
      expect(connection, "the page says each count is deleted when its window ends, within minutes").not.toMatch(/deletes? each count when its window ends|within minutes/i);
    }
  });
});

describe("personal data stored or sent is not covered, or its privacy is misdescribed", () => {
  // Page: "Anyone with an invoice's pay link can see that invoice, with your display name, city and wallet address"
  // (read as: the link is the secret) and "What is public: your wallet address, your pockets and every payment".
  // Code: the invoice id IS the pay link's secret, and open_invoice writes it on chain (Invoice.id, InvoiceOpened.id), beside
  // the amount and status, under the owner's profile. public_invoice(id) is granted to anon, so anyone reading devnet can
  // take each id from the chain and read the invoice: client name, line items, note, and the issuer's name, city, wallet.
  it("tells the reader that an invoice's id, the key to its pay link, is written on the public chain", async () => {
    expect(repo("programs/pockets/src/state.rs")).toMatch(/pub struct Invoice \{[^}]*pub id: \[u8; 16\]/s);
    expect(repo("programs/pockets/src/lib.rs")).toContain("pub struct InvoiceOpened");
    expect(src("lib/services/invoices/client.ts")).toContain("openInvoice({ payer: owner, owner, id, amount })");
    expect(repo("supabase/migrations/20261207100100_pawket_rls_and_public_invoice.sql")).toContain("grant execute on function public.public_invoice(uuid) to anon");
    // an anonymous reader holding only an id from the chain gets the private-looking content
    const owner = "9d2f6a2e-4b5c-4e0a-8f58-2f3a1c7d9b10";
    await db.exec(`insert into auth.users (id, email) values ('${owner}', 'owner@example.com')`);
    await db.exec(`insert into public.profiles (user_id, country, currency, display_name, city) values ('${owner}', 'NG', 'NGN', 'Ada Obi', 'Lagos')`);
    await db.exec(`insert into public.invoices (user_id, client_name, client_email, line_items, currency, total, due_date, note, status, issued_at)
      values ('${owner}', 'Secret Client Ltd', 'c@example.com', '[{"d":"legal advice"}]'::jsonb, 'USD', 5, current_date, 'private note', 'waiting', now())`);
    const { rows: inv } = await db.query<{ id: string }>("select id from public.invoices where user_id = $1", [owner]);
    const { rows } = await db.transaction(async (tx) => {
      await tx.exec("set local role anon");
      return tx.query<{ client_name: string; note: string; from_name: string }>("select * from public.public_invoice($1)", [inv[0]!.id]);
    });
    expect(rows[0]).toMatchObject({ client_name: "Secret Client Ltd", note: "private note", from_name: "Ada Obi" });
    // so the page must not leave "public" to wallet, pockets and payments: the invoice id and amount are public too
    expect(publicPart, "the chain publishes every opened invoice's id, which is the pay link's key").toMatch(/invoice/i);
  });

  // Page, "Who else sees what": "CoinGecko ... gets the token addresses, not who you are." Code: lib/services/read/load.ts asks
  // historicalRate(currency, hour) for the hour of each of the user's received payments (deps.ts -> cg.historicalPrice), so
  // CoinGecko also gets the user's local currency and when they were paid.
  it("says CoinGecko also gets the user's currency and the times of their payments", () => {
    expect(src("lib/services/read/load.ts")).toMatch(/d\.historicalRate\(currency, hr \* HOUR \* 1000\)/);
    expect(src("lib/services/read/deps.ts")).toContain('cg.historicalPrice("usd-coin", currency.toLowerCase(), atMs)');
    const cg = sees.slice(sees.indexOf("CoinGecko"));
    expect(cg, "CoinGecko is asked the price at the time of each payment, in the user's currency").toMatch(/currenc|when|time|date|hour/i);
  });
});
