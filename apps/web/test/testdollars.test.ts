// Test dollars, end to end below the HTTP layer: real Postgres (PGlite) running the
// project's migrations, and a real SPL Token program (LiteSVM). See testdollars-env.ts.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NotSentError } from "../src/lib/testdollars/chain";
import { GLOBAL_DAILY_CAP, MAX_PAY_GRANT, SIGNUP_GRANT, readSettings } from "../src/lib/testdollars/config";
import { grantForInvoice, parseAuthority } from "../src/lib/testdollars/grant";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { storeOver } from "../src/lib/testdollars/store";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, pgRpc, grantSignupFor } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => {
  db = await freshDb();
}, 60_000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await clearDb(db);
  rig = new Rig(db);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const grants = async () => (await db.query<Record<string, unknown>>("select * from public.test_dollar_grants order by created_at")).rows;

describe("constants", () => {
  it("are whole base units", () => {
    expect(SIGNUP_GRANT).toBe(BigInt(50_000_000));
    expect(MAX_PAY_GRANT).toBe(BigInt(1_000_000_000));
    expect(typeof GLOBAL_DAILY_CAP).toBe("bigint");
  });
});

describe("sign-up grant", () => {
  it("an account without an email (an anonymous sign-in) gets nothing, so once per email cannot be skipped", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet, null);
    const r = await grantSignupFor(rig.deps(), user);
    expect(r.ok).toBe(false);
    expect(rig.balance(wallet)).toBeNull();
  });

  it("mints exactly 50 to the recorded wallet's token account, creating it, and records the signature", async () => {
    const wallet = newWallet();
    const other = newWallet();
    const user = await addUser(db, wallet);
    const r = await grantSignupFor(rig.deps(), user);
    expect(r).toMatchObject({ ok: true, amount: "50000000" });
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    expect(rig.balance(other)).toBeNull();
    expect(rig.supply()).toBe(BigInt(50_000_000));
    const rows = await grants();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "signup", wallet, status: "confirmed", signature: r.ok && r.signature });
    expect(BigInt(rows[0].amount as string | number)).toBe(BigInt(50_000_000));
  });

  it("works for a smart-wallet (program) address", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  });

  it("a repeat request is refused and mints nothing more", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    const again = await grantSignupFor(rig.deps(), user);
    expect(again).toEqual({ ok: false, status: 409, message: MESSAGES.alreadySignup });
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    expect(rig.supply()).toBe(BigInt(50_000_000));
    expect(rig.sends).toBe(1);
  });

  it("concurrent requests mint exactly once", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const results = await Promise.all(Array.from({ length: 8 }, () => grantSignupFor(rig.deps(), user)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    expect(rig.supply()).toBe(BigInt(50_000_000));
    expect(rig.sends).toBe(1);
    expect(await grants()).toHaveLength(1);
  });

  it("an account with no wallet recorded gets nothing", async () => {
    const user = await addUser(db);
    expect(await grantSignupFor(rig.deps(), user)).toEqual({ ok: false, status: 409, message: MESSAGES.noWallet });
    expect(rig.supply()).toBe(BigInt(0));
    expect(await grants()).toHaveLength(0);
  });

  it("the wallet changing between lookup and reserve is refused", async () => {
    const user = await addUser(db, newWallet());
    const store = rig.deps().store;
    // setup change (r2 marker): claims carry the marker address
    const claim = await store.claimSignup(user, newWallet(), SIGNUP_GRANT, "5".repeat(88), newWallet());
    expect(claim.outcome).toBe("wallet_changed");
  });

  it("an ambiguous send failure keeps the reservation, so no second grant can be made", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    rig.failNextSend = new Error("socket hang up");
    const r = await grantSignupFor(rig.deps(), user);
    expect(r).toMatchObject({ ok: false, status: 502 });
    const retry = await grantSignupFor(rig.deps(), user);
    expect(retry).toMatchObject({ ok: false, status: 409 });
    expect(rig.sends).toBe(1);
    expect(((await grants())[0] as { status: string }).status).toBe("claimed");
  });

  it("a send that was certainly not submitted gives the reservation back, so a retry works", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    rig.failNextSend = new NotSentError("rejected");
    expect(await grantSignupFor(rig.deps(), user)).toMatchObject({ ok: false, status: 503 });
    expect(await grants()).toHaveLength(0);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  });
});

describe("database rules", () => {
  it("the table itself refuses a second sign-up row, a wrong sign-up amount and a pay row over the cap", async () => {
    const user = await addUser(db, newWallet());
    const insert = (kind: string, userKey: string | null, invoice: string | null, amount: number, sig: string) =>
      db.query(
        // setup: every grant has a marker since round 3
        "insert into public.test_dollar_grants (kind, user_id, user_key, invoice_id, wallet, amount, signature, marker, request_id, last_valid_height) values ($1, $2, $2, $3, $4, $5, $6, $7, gen_random_uuid(), 1)",
        [kind, userKey, invoice, newWallet(), amount, sig.repeat(70).slice(0, 70), newWallet()],
      );
    await insert("signup", user, null, 50_000_000, "a");
    await expect(insert("signup", user, null, 50_000_000, "b")).rejects.toThrow(/duplicate key/);
    const user2 = await addUser(db, newWallet());
    await expect(insert("signup", user2, null, 50_000_001, "c")).rejects.toThrow(/check/);
    const inv = await addInvoice(db);
    await expect(insert("pay", null, inv, 1_000_000_001, "d")).rejects.toThrow(/check/);
  });

  it("the browser's roles can neither read the table nor call any grant function", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(db.query("select * from public.test_dollar_grants")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.test_dollar_released")).rejects.toThrow(/permission denied/);
      await expect(db.query("select public.test_dollar_inbox('a@b.c')")).rejects.toThrow(/permission denied/);
      // setup change (r2 marker): the claim functions take a marker argument
      await expect(db.query("select * from public.claim_signup_grant(gen_random_uuid(), 'x', 50000000, 'y', 'm', gen_random_uuid())")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.claim_pay_grant(gen_random_uuid(), 'x', 1, 'y', 'm', 1, 1, gen_random_uuid())")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.confirm_grant(gen_random_uuid())")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.release_grant(gen_random_uuid())")).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }
    await expect(pgRpc(db, "anon")("test_dollar_wallet", { p_user_id: "00000000-0000-0000-0000-000000000000" })).rejects.toThrow(/permission denied/);
  });
});

describe("pay-page grant", () => {
  const ok = (r: unknown) => expect(r).toMatchObject({ ok: true });

  it("mints exactly the invoice amount to the client's wallet", async () => {
    const wallet = newWallet();
    const inv = await addInvoice(db, { total: "125.50" });
    const r = await grantForInvoice(rig.deps(), inv, wallet);
    expect(r).toMatchObject({ ok: true, amount: "125500000" });
    expect(rig.balance(wallet)).toBe(BigInt(125_500_000));
    expect(rig.supply()).toBe(BigInt(125_500_000));
    expect(await grants()).toMatchObject([{ kind: "pay", wallet, invoice_id: inv, status: "confirmed" }]);
  });

  it("needs no Pawket account and accepts an upper-case invoice id", async () => {
    const inv = await addInvoice(db, { total: "1" });
    ok(await grantForInvoice(rig.deps(), inv.toUpperCase(), newWallet()));
  });

  it.each([
    ["draft", { status: "draft" }, MESSAGES.invoiceNotOpen],
    ["cancelled", { status: "cancelled" }, MESSAGES.invoiceNotOpen],
    ["not in US dollars", { currency: "NGN" }, MESSAGES.invoiceNotDollars],
    ["zero", { total: "0" }, MESSAGES.invoiceAmount],
    ["finer than a millionth", { total: "1.0000005" }, MESSAGES.invoiceAmount],
    ["over the cap", { total: "1000.01" }, MESSAGES.overCap],
  ])("refuses an invoice that is %s", async (_n, o, message) => {
    const inv = await addInvoice(db, o);
    const wallet = newWallet();
    expect(await grantForInvoice(rig.deps(), inv, wallet)).toEqual({ ok: false, status: 409, message });
    expect(rig.balance(wallet)).toBeNull();
    expect(rig.sends).toBe(0);
    expect(await grants()).toHaveLength(0);
  });

  it("refuses an invoice that does not exist and malformed input", async () => {
    const wallet = newWallet();
    expect(await grantForInvoice(rig.deps(), "00000000-0000-4000-8000-000000000000", wallet)).toMatchObject({ ok: false, message: MESSAGES.invoiceNotOpen });
    expect(await grantForInvoice(rig.deps(), "not-a-uuid", wallet)).toMatchObject({ ok: false, status: 400 });
    expect(await grantForInvoice(rig.deps(), "1; drop table invoices", wallet)).toMatchObject({ ok: false, status: 400 });
    const inv = await addInvoice(db);
    for (const bad of ["", "abc", "0".repeat(40), 42, null, undefined, { a: 1 }, " " + wallet]) {
      expect(await grantForInvoice(rig.deps(), inv, bad)).toMatchObject({ ok: false, status: 400 });
    }
    expect(rig.sends).toBe(0);
  });

  it("exactly the cap is allowed", async () => {
    const wallet = newWallet();
    const inv = await addInvoice(db, { total: "1000" });
    expect(await grantForInvoice(rig.deps(), inv, wallet)).toMatchObject({ ok: true, amount: "1000000000" });
    expect(rig.balance(wallet)).toBe(BigInt(1_000_000_000));
  });

  it("an invoice is granted once, whoever asks and however often", async () => {
    const inv = await addInvoice(db, { total: "40" });
    const a = newWallet();
    ok(await grantForInvoice(rig.deps(), inv, a));
    expect(await grantForInvoice(rig.deps(), inv, a)).toMatchObject({ ok: false, message: MESSAGES.alreadyInvoice });
    expect(await grantForInvoice(rig.deps(), inv, newWallet())).toMatchObject({ ok: false, message: MESSAGES.alreadyInvoice });
    expect(rig.supply()).toBe(BigInt(40_000_000));
  });

  it("concurrent requests for one invoice mint once", async () => {
    const inv = await addInvoice(db, { total: "40" });
    const results = await Promise.all(Array.from({ length: 8 }, () => grantForInvoice(rig.deps(), inv, newWallet())));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(rig.supply()).toBe(BigInt(40_000_000));
    expect(rig.sends).toBe(1);
  });

  it("a wallet gets one grant per day, then again after a day", async () => {
    const wallet = newWallet();
    const [i1, i2, i3] = [await addInvoice(db), await addInvoice(db), await addInvoice(db)];
    ok(await grantForInvoice(rig.deps(), i1, wallet));
    expect(await grantForInvoice(rig.deps(), i2, wallet)).toMatchObject({ ok: false, message: MESSAGES.walletLimit });
    // setup change (r2 marker): confirmed grants count by confirmed_at, so the age is set on it
    await db.query("update public.test_dollar_grants set created_at = now() - interval '23 hours', confirmed_at = now() - interval '23 hours'");
    expect(await grantForInvoice(rig.deps(), i2, wallet)).toMatchObject({ ok: false, message: MESSAGES.walletLimit });
    await db.query("update public.test_dollar_grants set created_at = now() - interval '25 hours', confirmed_at = now() - interval '25 hours'");
    ok(await grantForInvoice(rig.deps(), i2, wallet));
    expect(await grantForInvoice(rig.deps(), i3, wallet)).toMatchObject({ ok: false, message: MESSAGES.walletLimit });
    expect(rig.balance(wallet)).toBe(BigInt(200_000_000));
  });

  it("concurrent requests from one wallet for several invoices mint once", async () => {
    const wallet = newWallet();
    const ids = await Promise.all(Array.from({ length: 5 }, () => addInvoice(db)));
    const results = await Promise.all(ids.map((id) => grantForInvoice(rig.deps(), id, wallet)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(rig.balance(wallet)).toBe(BigInt(100_000_000));
  });

  it("stops at the global daily cap, and resumes when the day rolls over", async () => {
    // 20 grants of 1000 use the whole 20,000 cap
    for (let i = 0; i < 20; i++) ok(await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1000" }), newWallet()));
    expect(rig.supply()).toBe(GLOBAL_DAILY_CAP);
    const wallet = newWallet();
    const inv = await addInvoice(db, { total: "1" });
    expect(await grantForInvoice(rig.deps(), inv, wallet)).toMatchObject({ ok: false, message: MESSAGES.globalCap });
    expect(rig.balance(wallet)).toBeNull();
    // setup change (r2 marker): confirmed grants count by confirmed_at
    await db.query("update public.test_dollar_grants set created_at = now() - interval '25 hours', confirmed_at = now() - interval '25 hours'");
    ok(await grantForInvoice(rig.deps(), inv, wallet));
  });

  it("sign-up grants do not count against the pay-page cap or the wallet limit", async () => {
    const wallet = newWallet();
    ok(await grantSignupFor(rig.deps(), await addUser(db, wallet)));
    ok(await grantForInvoice(rig.deps(), await addInvoice(db), wallet));
  });

  it("a send that was certainly not submitted frees the invoice and the wallet", async () => {
    const inv = await addInvoice(db);
    const wallet = newWallet();
    rig.failNextSend = new NotSentError("rejected");
    expect(await grantForInvoice(rig.deps(), inv, wallet)).toMatchObject({ ok: false, status: 503 });
    ok(await grantForInvoice(rig.deps(), inv, wallet));
  });

  it("an ambiguous failure keeps the invoice and the wallet used", async () => {
    const inv = await addInvoice(db);
    const wallet = newWallet();
    rig.failNextSend = new Error("timeout");
    expect(await grantForInvoice(rig.deps(), inv, wallet)).toMatchObject({ ok: false, status: 502 });
    expect(await grantForInvoice(rig.deps(), inv, wallet)).toMatchObject({ ok: false, status: 409 });
  });

  it("an invoice that changes between quote and reserve is refused", async () => {
    const inv = await addInvoice(db, { total: "10" });
    const store = rig.deps().store;
    const q = await store.payAmount(inv, MAX_PAY_GRANT);
    await db.query("update public.invoices set total = 900 where id = $1", [inv]);
    // setup change (r2 marker): claims carry the marker address
    const c = await store.claimPay(inv, newWallet(), q.amount!, "6".repeat(88), newWallet(), MAX_PAY_GRANT, GLOBAL_DAILY_CAP);
    expect(c.outcome).toBe("invoice_changed");
  });
});

describe("devnet guards", () => {
  it("neither grant mints when the RPC's genesis hash is not devnet's", async () => {
    rig.genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d"; // mainnet-beta
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const inv = await addInvoice(db);
    expect(await grantSignupFor(rig.deps(), user)).toEqual({ ok: false, status: 503, message: MESSAGES.unavailable });
    expect(await grantForInvoice(rig.deps(), inv, wallet)).toEqual({ ok: false, status: 503, message: MESSAGES.unavailable });
    expect(rig.sends).toBe(0);
    expect(rig.supply()).toBe(BigInt(0));
    expect(await grants()).toHaveLength(0);
  });

  it("an RPC that cannot be asked counts as not devnet", async () => {
    rig.chain.genesisHash = async () => {
      throw new Error("down");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await grantSignupFor(rig.deps(), await addUser(db, newWallet()))).toMatchObject({ ok: false, status: 503 });
    expect(rig.sends).toBe(0);
  });

  it("settings refuse anything but the cluster devnet", () => {
    const secret = "[1,2,3]";
    const base = { TEST_DOLLAR_MINT_AUTHORITY_SECRET: secret };
    expect(readSettings({ ...base, PAWKET_SOLANA_CLUSTER: "devnet" })).toMatchObject({ rpcUrl: "https://api.devnet.solana.com" });
    for (const c of [undefined, "", "mainnet-beta", "mainnet", "testnet", "Devnet", "devnet-and-mainnet"]) {
      expect(readSettings({ ...base, PAWKET_SOLANA_CLUSTER: c })).toBeNull();
    }
    expect(readSettings({ PAWKET_SOLANA_CLUSTER: "devnet" })).toBeNull();
    expect(readSettings({ PAWKET_SOLANA_CLUSTER: "devnet", TEST_DOLLAR_MINT_AUTHORITY_SECRET: "  " })).toBeNull();
  });
});

describe("the authority key", () => {
  it("parses only a 64-byte JSON array", () => {
    const kp = rig.authority;
    expect(parseAuthority(JSON.stringify(Array.from(kp.secretKey)))?.publicKey.toBase58()).toBe(kp.publicKey.toBase58());
    for (const bad of ["", "nope", "[]", "[1,2]", JSON.stringify(Array(64).fill(300)), JSON.stringify(Array(64).fill(1.5)), "{}"]) {
      expect(parseAuthority(bad)).toBeNull();
    }
  });

  it("never appears in a response, a log line or an error, even when the network's own error repeats it", async () => {
    const secret = JSON.stringify(Array.from(rig.authority.secretKey));
    const pieces = [secret, rig.authority.secretKey.join(","), Buffer.from(rig.authority.secretKey).toString("base64")];
    const logged: string[] = [];
    for (const m of ["log", "error", "warn", "info", "debug"] as const) {
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a.map((x) => (x instanceof Error ? `${x.name}${x.message}${x.stack}` : String(x))).join(" ")));
    }
    const leaky = () => new Error(`failed with ${secret} and ${pieces[1]} at https://rpc.example/?api-key=SECRETAPIKEY`);
    const outputs: unknown[] = [];

    rig.failNextSend = leaky();
    outputs.push(await grantSignupFor(rig.deps(), await addUser(db, newWallet())));
    rig.failNextSend = new NotSentError(secret);
    outputs.push(await grantSignupFor(rig.deps(), await addUser(db, newWallet())));
    rig.chain.genesisHash = async () => {
      throw leaky();
    };
    outputs.push(await grantSignupFor(rig.deps(), await addUser(db, newWallet())));
    outputs.push(await grantForInvoice(rig.deps(), await addInvoice(db), newWallet()));
    const brokenDb = rig.deps(async () => {
      throw leaky();
    });
    rig.chain.genesisHash = async () => rig.genesis;
    outputs.push(await grantSignupFor(brokenDb, await addUser(db, newWallet())));
    outputs.push(await grantForInvoice(brokenDb, await addInvoice(db), newWallet()));

    const everything = JSON.stringify(outputs) + logged.join("\n");
    for (const p of pieces) expect(everything).not.toContain(p);
    expect(everything).not.toContain("SECRETAPIKEY");
    expect(logged.length).toBeGreaterThan(0); // failures are logged, by kind only
  });

  it("is only read by server code: no client file and no component reaches test-dollar code, and no public name carries a secret", () => {
    const root = join(__dirname, "../src");
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
    const files = walk(root).filter((f) => /\.(ts|tsx)$/.test(f));
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      const usesIt = /testdollars|TEST_DOLLAR_MINT_AUTHORITY_SECRET|SUPABASE_SERVICE_ROLE_KEY/.test(text);
      if (!usesIt) continue;
      expect(/^\s*["']use client["']/m.test(text), f).toBe(false);
      expect(f.includes("/components/"), f).toBe(false);
      // staging change: the pay routes' shared limits (lib/pay/limits.ts) also need the service role key; the mint
      // authority secret and test-dollar code stay inside the test-dollar files.
      // staging change: the demo accounts (lib/demo/account.ts) make confirmed users with it too, on the server only.
      const serviceOnly = (f.endsWith("/lib/pay/limits.ts") || f.endsWith("/lib/demo/account.ts")) && !/testdollars|TEST_DOLLAR_MINT_AUTHORITY_SECRET/.test(text);
      // CHANGED (wallet link): the link is server code that names the sign-up grant's wallet, beside it
      expect(serviceOnly || f.includes("/lib/testdollars/") || f.includes("/app/api/test-dollars/") || f.includes("/lib/walletlink/") || f.includes("/app/api/wallet/"), f).toBe(true);
    }
    const env = readFileSync(join(__dirname, "../../../.env.example"), "utf8");
    expect(env).toMatch(/^TEST_DOLLAR_MINT_AUTHORITY_SECRET=$/m);
    expect(env).toMatch(/^SUPABASE_SERVICE_ROLE_KEY=$/m);
    expect(env).not.toMatch(/NEXT_PUBLIC_\w*(SECRET|SERVICE|AUTHORITY)/);
    expect(files.some((f) => /NEXT_PUBLIC_\w*(SECRET|AUTHORITY)/.test(readFileSync(f, "utf8")))).toBe(false);
  });
});

describe("messages", () => {
  it("are plain English with no em dashes and no crypto jargon", () => {
    // setup change (r2 marker): one message is a function of the wait, so it is checked in each of its forms
    const all = Object.values(MESSAGES).flatMap((m) => (typeof m === "function" ? [m(null), m(1), m(3600), m(3601), m(86_400)] : [m]));
    for (const m of all) {
      expect(m).not.toMatch(/—|–/);
      expect(m).not.toMatch(/\b(mint|devnet|spl|token account|lamports?|signature|rpc|solana|blockhash)\b/i);
    }
  });
});

describe("the sweep settles old reservations from the chain", () => {
  it("a mint that landed but was never marked confirmed is confirmed, never given back", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const real = pgRpc(db);
    const noConfirm = storeOver(async (fn, args) => {
      if (fn === "confirm_grant") throw new Error("connection reset");
      return real(fn, args);
    });
    expect((await grantSignupFor({ ...rig.deps(), store: noConfirm }, user)).ok).toBe(true);
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    const again = await grantSignupFor(rig.deps(), user);
    expect(again.ok).toBe(false);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    const { rows } = await db.query<{ status: string }>("select status from public.test_dollar_grants");
    expect(rows.map((r) => r.status)).toEqual(["confirmed"]);
  });

  it("leaves a reservation alone while the network cannot say what happened to it", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    rig.failNextSend = new Error("timeout"); // ambiguous: kept
    await grantSignupFor(rig.deps(), user);
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    // setup change (r2 marker): a node that cannot say is one whose finalized read fails
    const unclear = { ...rig.deps(), chain: { ...rig.chain, finalizedHeight: async () => { throw new Error("node down"); } } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await grantSignupFor(unclear, user)).ok).toBe(false);
    const { rows } = await db.query("select 1 from public.test_dollar_grants where status = 'claimed'");
    expect(rows).toHaveLength(1);
  });
});

describe("pay-page grants a day, by count", () => {
  it("stops at 500 grants a day however small they are", async () => {
    const inv = await addInvoice(db, { total: "0.000001" });
    // setup change (test dollars r18 fix): the 500 are sent (confirmed) grants; unconfirmed ones now answer cap_pending
    await db.query(
      `insert into public.test_dollar_grants (kind, invoice_id, wallet, amount, signature, marker, request_id, last_valid_height, status, confirmed_at)
       select 'pay', gen_random_uuid(), 'w' || lpad(i::text, 40, '0'), 1, 's' || lpad(i::text, 70, '0'), 'm' || lpad(i::text, 40, '0'), gen_random_uuid(), 1, 'confirmed', now()
       from generate_series(1, 500) i`,
    );
    const r = await grantForInvoice(rig.deps(), inv, newWallet());
    expect(r).toMatchObject({ ok: false, message: MESSAGES.globalCap });
  });
});
