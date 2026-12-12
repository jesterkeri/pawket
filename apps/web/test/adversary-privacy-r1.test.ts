// Adversary round 1 against the privacy page (apps/web/src/app/privacy/page.tsx). The spec: the page says only what is
// true of the app's code and leaves out nothing material that Pawket stores about a person or sends to another party.
// Real migrations in PGlite, the real page rendered to text, the real source read from disk: no mocks of the code under attack.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PGlite } from "@electric-sql/pglite";
import { Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { PROGRAM_ID, instructionDiscriminator } from "@pawket/pockets-client";
import PrivacyPage from "../src/app/privacy/page";
import { signAsSponsor } from "../src/lib/pay/sponsor";
import { freshDb } from "./pay-limits-env";

const src = (rel: string) => readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), "utf8");

/** The page as a reader sees it: tags gone, entities decoded, whitespace collapsed. */
const text = renderToStaticMarkup(createElement(PrivacyPage))
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");
const keeps = text.slice(text.indexOf("What Pawket keeps"), text.indexOf("What Pawket never has"));
const sentenceWith = (needle: string) => text.split(/(?<=\.)\s/).find((s) => s.includes(needle)) ?? "";

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
}, 60_000);

const WALLET = Keypair.generate().publicKey.toBase58();
const sig = (c: string) => c.repeat(88);
const marker = () => Keypair.generate().publicKey.toBase58();

describe("a sentence is untrue for the code", () => {
  // Page, "Your connection, briefly": "Pawket counts requests by the network address they come from and keeps that
  // count for a short time." Code: demo_accounts keeps the raw client address (client_key) and the made-up email of
  // every demo account; nothing in the migrations or the server ever deletes or blanks a row (the 24 hour window only
  // stops counting it).
  it("a demo sign-up's network address is not kept for more than a short time without the page saying so", async () => {
    await db.exec("truncate public.demo_accounts restart identity");
    await db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      await tx.query("select * from public.demo_take_slot($1, 3, 3600, 100, $2)", ["198.51.100.77", "demo-old@demo.pawket.app"]);
    });
    await db.exec("update public.demo_accounts set created_at = now() - interval '400 days'");
    // a year of later traffic through the real function, which is the only code that touches the table
    await db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      await tx.query("select * from public.demo_take_slot($1, 3, 3600, 100, $2)", ["203.0.113.9", "demo-new@demo.pawket.app"]);
      await tx.query("select public.demo_reap(3600)");
    });
    const { rows } = await db.query<{ client_key: string }>("select client_key from public.demo_accounts where client_key = '198.51.100.77'");
    const connection = keeps.slice(keeps.indexOf("Your connection"), keeps.indexOf("Choices in your browser"));
    if (rows.length > 0) {
      // the address outlived every limit window by 400 days, so "a short time" is untrue unless the page says otherwise
      expect(connection, "the row for a 400 day old demo sign-up still holds the raw address").toMatch(/indefinite|until (you|we)|for as long as|permanent|not (deleted|removed)/i);
    }
  });

  // Page, "Test dollars given once": "Pawket keeps a one-way fingerprint of your email address and the wallet they were
  // sent to, even after your account is deleted." Code: test_dollar_grants.wallet is the wallet in plain text, and
  // user_key is the account's id, kept after deletion (user_id alone is nulled).
  it("what a sign-up grant keeps after the account is deleted is what the page says it keeps", async () => {
    const user = "5b0f6d6a-9d3a-4a39-9c3e-0d5d0a8f1c11";
    await db.exec(`insert into auth.users (id, email) values ('${user}', 'someone@gmail.com')`);
    await db.exec(`insert into public.wallets (user_id, address, account) values ('${user}', '${WALLET}', '${WALLET}')`);
    await db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      const { rows } = await tx.query<{ outcome: string }>(
        "select * from public.claim_signup_grant($1, $2, 50000000, $3, $4, gen_random_uuid(), 9007199254740991)",
        [user, WALLET, sig("a"), marker()],
      );
      expect(rows[0]!.outcome).toBe("ok");
    });
    await db.exec(`delete from auth.users where id = '${user}'`);
    const { rows } = await db.query<{ wallet: string; user_key: string | null; email_key: string | null }>(
      "select wallet, user_key, email_key from public.test_dollar_grants where kind = 'signup'",
    );
    const row = rows[0]!;
    const li = keeps.slice(keeps.indexOf("Test dollars given once"), keeps.indexOf("Your connection"));
    // the wallet is stored as is, not as a fingerprint
    if (row.wallet === WALLET) expect(li, "wallet column holds the plain address after the account is deleted").not.toMatch(/fingerprint of your email address and the wallet/i);
    // the account id survives the account's deletion
    if (row.user_key === user) expect(li, "user_key still holds the deleted account's id").toMatch(/account id|account's id|user id/i);
  });

  // Page, "Who else sees what": "LazorKit ... pays network fees for your transactions." Code: a payment from a pay
  // link is built by Pawket's server and signed by Pawket's own sponsor key as fee payer (pay/sponsor.ts signAsSponsor).
  it("the page says who pays the fee of a payment made from a pay link", () => {
    const sponsor = Keypair.generate();
    const payer = Keypair.generate().publicKey;
    const tx = new Transaction();
    tx.feePayer = sponsor.publicKey;
    tx.recentBlockhash = PublicKey.default.toBase58();
    tx.add(new TransactionInstruction({
      programId: PROGRAM_ID,
      keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
      data: Buffer.concat([Buffer.from(instructionDiscriminator("pay_invoice")), Buffer.alloc(8)]),
    }));
    const signed = Transaction.from(Buffer.from(signAsSponsor(tx, sponsor, payer), "base64"));
    expect(signed.feePayer!.toBase58()).toBe(sponsor.publicKey.toBase58());
    expect(signed.signatures[0]!.signature, "Pawket's own sponsor key signed as fee payer").not.toBeNull();
    // so the page may not leave the fee to LazorKit alone
    expect(text, "the fee of a pay-link payment is paid by Pawket's sponsor key, not LazorKit").toMatch(/Pawket (itself )?(pays|covers|sponsors)|Pawket's (own )?(sponsor|fee)/i);
  });
});

describe("personal data stored or sent is not covered", () => {
  // The page lists the browser's own storage as "pet, theme and how amounts are shown". Code: the Supabase session lives
  // in cookies (supabase/server.ts and proxy.ts set them), and the weather switch keeps pawket-weather in localStorage.
  it("covers the sign-in cookie", () => {
    expect(src("lib/supabase/server.ts")).toContain("store.set(name, value, options)");
    expect(src("proxy.ts")).toContain("response.cookies.set");
    expect(text, "Pawket sets a sign-in session cookie in every signed-in browser").toMatch(/cookie|stay signed in|session/i);
  });

  it("covers every browser storage key the app writes", () => {
    expect(src("components/ui/money.tsx")).toContain('"pawket-show"');
    expect(src("components/brand/pet.ts")).toContain('"pawket-pet"');
    expect(src("app/me/MeView.tsx")).toContain('localStorage.setItem("pawket-weather", "off")');
    expect(src("app/me/MeView.tsx")).toContain('localStorage.setItem("pawket-theme"');
    expect(keeps, "the Show the weather switch writes pawket-weather to localStorage").toMatch(/weather/i);
  });

  // "Test dollars given once ... your email address and the wallet": a payer on a pay page has no account, yet
  // claim_pay_grant records the wallet they name against the invoice, for good, and the page speaks only of "you".
  it("covers a pay-page payer's wallet recorded with the test dollars they were given", async () => {
    const owner = "7c1d7b36-6d1e-4d3f-8a37-5f0c2f6c9a21";
    await db.exec(`insert into auth.users (id, email) values ('${owner}', 'owner@gmail.com')`);
    await db.exec(`insert into public.invoices (user_id, client_name, client_email, line_items, currency, total, due_date, status, issued_at)
      values ('${owner}', 'Client', 'c@example.com', '[]'::jsonb, 'USD', 5, current_date, 'waiting', now())`);
    const { rows: inv } = await db.query<{ id: string }>("select id from public.invoices where user_id = $1", [owner]);
    const payerWallet = Keypair.generate().publicKey.toBase58();
    await db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      const { rows } = await tx.query<{ outcome: string }>(
        "select * from public.claim_pay_grant($1, $2, 5000000, $3, $4, 1000000000, 100000000000, gen_random_uuid(), 9007199254740991)",
        [inv[0]!.id, payerWallet, sig("b"), marker()],
      );
      expect(rows[0]!.outcome).toBe("ok");
    });
    const { rows } = await db.query<{ wallet: string; invoice_id: string; user_key: string | null }>(
      "select wallet, invoice_id, user_key from public.test_dollar_grants where kind = 'pay'",
    );
    expect(rows[0]).toMatchObject({ wallet: payerWallet, invoice_id: inv[0]!.id, user_key: null });
    expect(keeps, "a payer's wallet and the invoice they paid are kept after they pay").toMatch(/payer|pay page|whoever pays|who pays|pays an invoice|paid an invoice/i);
  });

  // "Anyone with an invoice's pay link can see that invoice." Code: public_invoice also returns the issuer's display
  // name, city and wallet to anon, and the pay page prints name and city.
  it("says the pay link also shows the issuer's name and city", async () => {
    const issuer = "0e5b9c5e-3b0e-4c53-9a5e-7d2f9c1d4b66";
    await db.exec(`insert into auth.users (id, email) values ('${issuer}', 'issuer@gmail.com')`);
    await db.exec(`insert into public.profiles (user_id, country, currency, display_name, city) values ('${issuer}', 'NG', 'NGN', 'Ada Obi', 'Lagos')`);
    await db.exec(`insert into public.invoices (user_id, client_name, client_email, line_items, currency, total, due_date, status, issued_at)
      values ('${issuer}', 'Client', 'c@example.com', '[]'::jsonb, 'USD', 5, current_date, 'waiting', now())`);
    const { rows: inv } = await db.query<{ id: string }>("select id from public.invoices where user_id = $1", [issuer]);
    const { rows } = await db.transaction(async (tx) => {
      await tx.exec("set local role anon");
      return tx.query<{ from_name: string; from_city: string; client_email?: string }>("select * from public.public_invoice($1)", [inv[0]!.id]);
    });
    expect(rows[0]).toMatchObject({ from_name: "Ada Obi", from_city: "Lagos" });
    expect(rows[0]).not.toHaveProperty("client_email");
    expect(src("app/pay/[id]/PayView.tsx")).toContain("{d.from.name}, {d.from.city}");
    // CHANGED (adversary privacy r3): nothing writes display_name or city, so a visitor sees the wallet, not a name
    // and city; the page names what is really shown, and r3's test refuses the name and city claim while unwritten.
    expect(sentenceWith("pay link"), "the page says what a signed-out visitor sees").toMatch(/wallet/i);
  });
});
