// Adversary round 1 against test dollars r2 (c601482). Each test states the rule it holds the code to.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { Keypair } from "@solana/web3.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { storeOver } from "../src/lib/testdollars/store";
import { pgRpc } from "./testdollars-env";

const DIR = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));
const key = () => Keypair.generate().publicKey.toBase58();
const sig = () => (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").padEnd(88, "q").slice(0, 88);

async function dbWith(upTo: string): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
  `);
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".sql")).sort()) {
    if (f > upTo) break;
    await db.exec(readFileSync(DIR + f, "utf8"));
  }
  return db;
}

describe("the new migration applied on top of the live one, with rows already in the table", () => {
  let db: PGlite;
  beforeAll(async () => { db = await dbWith("20261207110000_test_dollar_grants.sql"); }, 60_000);
  afterAll(async () => { await db.close(); });

  it("applies cleanly over live rows, and the old rows behave", async () => {
    const u1 = (await db.query<{ id: string }>("insert into auth.users (email) values ('a@example.com') returning id")).rows[0].id;
    const u2 = (await db.query<{ id: string }>("insert into auth.users (email) values ('b@example.com') returning id")).rows[0].id;
    const w1 = key(), w2 = key();
    await db.query("insert into public.wallets (user_id, address) values ($1,$2),($3,$4)", [u1, w1, u2, w2]);
    // one confirmed, one still claimed (live rows, no marker column yet)
    await db.query(`insert into public.test_dollar_grants (kind, user_id, user_key, email_key, wallet, amount, signature, request_id, last_valid_height, status, created_at)
      values ('signup', $1, $1, md5('a@example.com'), $2, 50000000, $3, gen_random_uuid(), 100, 'confirmed', now() - interval '3 days')`, [u1, w1, sig()]);
    await db.query(`insert into public.test_dollar_grants (kind, user_id, user_key, email_key, wallet, amount, signature, request_id, last_valid_height, status, created_at)
      values ('signup', $1, $1, md5('b@example.com'), $2, 50000000, $3, gen_random_uuid(), 100, 'claimed', now() - interval '3 days')`, [u2, w2, sig()]);
    await db.exec(readFileSync(DIR + "20261208120000_test_dollars_r2.sql", "utf8"));
    const store = storeOver(pgRpc(db));
    const rows = (await db.query<{ status: string; confirmed_at: unknown; marker: unknown }>("select status, confirmed_at, marker from public.test_dollar_grants order by status")).rows;
    expect(rows.map((r) => [r.status, r.confirmed_at !== null, r.marker])).toEqual([["claimed", false, null], ["confirmed", true, null]]);
    expect((await store.staleGrants())).toEqual([]);
    const c = await store.claimSignup(u1, w1, BigInt(50_000_000), sig(), key(), crypto.randomUUID(), 5);
    expect(c.outcome).toBe("already_granted");
  });
});

describe("comments and notes the code must not contradict", () => {
  let db: PGlite;
  beforeAll(async () => { db = await dbWith("99999999999999_all.sql"); }, 60_000);
  afterAll(async () => { await db.close(); });

  // Spec (brief): "Any code comment or migration comment the code contradicts." The r2 migration says of the signature
  // index: "What the index still guards is recording one transaction twice, which no legitimate path does, so a
  // violation is a real error." claim_pay_grant does raise it (a plain insert), but claim_signup_grant's insert says
  // `on conflict do nothing`, so recording a second sign-up row with an already recorded signature is not an error:
  // it answers 'pending' ("Your earlier test dollars aren't confirmed yet"), which is untrue (nothing is pending).
  it("recording one transaction signature twice is an error for a sign-up grant too, not a quiet 'pending'", async () => {
    const wA = key(), wB = key();
    const a = (await db.query<{ id: string }>("insert into auth.users (email) values ('first@example.com') returning id")).rows[0].id;
    const b = (await db.query<{ id: string }>("insert into auth.users (email) values ('second@example.com') returning id")).rows[0].id;
    await db.query("insert into public.wallets (user_id, address) values ($1,$2),($3,$4)", [a, wA, b, wB]);
    const store = storeOver(pgRpc(db));
    const s = sig();
    expect((await store.claimSignup(a, wA, BigInt(50_000_000), s, key(), crypto.randomUUID(), 5)).outcome).toBe("ok");
    // a different account, wallet, inbox and marker, the same signature: a genuine duplicate recording
    await expect(store.claimSignup(b, wB, BigInt(50_000_000), s, key(), crypto.randomUUID(), 5)).rejects.toThrow();
  });

  // Spec (brief): same rule. grant.ts documents SWEEP_MAX_MS as "The most reservations one request settles (the
  // database hands out this many at most, see stale_grants())": the constant is a time in milliseconds, not a count.
  it("the comment above SWEEP_MAX_MS describes a time, not a count of reservations", () => {
    const src = readFileSync(fileURLToPath(new URL("../src/lib/testdollars/grant.ts", import.meta.url)), "utf8");
    const m = /(\/\*\*[^\n]*\*\/)\nconst SWEEP_MAX_MS = (\d[\d_]*);/.exec(src);
    expect(m).not.toBeNull();
    expect(m![1]).not.toMatch(/most reservations/i);
  });
});
