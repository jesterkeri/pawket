// Test dollars round 3: Codex's testdollars-r2 findings (P1: rows from before round 2; P1: one slow stale row starving
// the rest of the sweep). On a real Postgres (PGlite) running the migrations.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { Keypair } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { markerFor, type Chain } from "../src/lib/testdollars/chain";

import { grantSignup } from "../src/lib/testdollars/grant";
import { Rig, addUser, clearDb, freshDb, newWallet, walletAccountOf } from "./testdollars-env";

const DIR = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));
const R3 = "20261209100000_test_dollars_r3.sql";
const key = () => Keypair.generate().publicKey.toBase58();
const sig = () => (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").padEnd(88, "q").slice(0, 88);

/** Postgres with Supabase's auth schema stubbed and every migration up to, not including, `before`. */
async function dbBefore(before: string): Promise<PGlite> {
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
    if (f >= before) break;
    await db.exec(readFileSync(DIR + f, "utf8"));
  }
  return db;
}

describe("Codex testdollars-r2 P1 (rows from before round 2): every grant has a marker, and a row without one stops the upgrade", () => {
  it("over a table with a row reserved before round 2, the round-3 migration refuses and changes nothing", async () => {
    const db = await dbBefore(R3);
    try {
      const u = (await db.query<{ id: string }>("insert into auth.users (email) values ('a@example.com') returning id")).rows[0]!.id;
      const w = key();
      // the schema before the wallet link (this database stops before it)
      await db.query("insert into public.wallets (user_id, address) values ($1, $2)", [u, w]);
      // a pre-round-2 row: no marker, confirmed, its confirmation time copied from its reservation time
      await db.query(
        `insert into public.test_dollar_grants (kind, user_id, user_key, email_key, wallet, amount, signature, request_id, last_valid_height, status, created_at, confirmed_at)
         values ('signup', $1, $1, md5('a@example.com'), $2, 50000000, $3, gen_random_uuid(), 100, 'confirmed', now() - interval '2 days', now() - interval '2 days')`,
        [u, w, sig()],
      );
      await expect(db.exec(readFileSync(DIR + R3, "utf8"))).rejects.toThrow(/1 row\(s\) reserved before round 2/);
      const col = await db.query<{ is_nullable: string }>(
        "select is_nullable from information_schema.columns where table_name = 'test_dollar_grants' and column_name = 'marker'",
      );
      expect(col.rows[0]!.is_nullable).toBe("YES"); // nothing changed
      expect((await db.query<{ n: number }>("select count(*)::int n from public.test_dollar_grants")).rows[0]!.n).toBe(1);
    } finally {
      await db.close();
    }
  }, 60_000);

  it("over an empty table it applies, and from then on a grant without a marker is refused", async () => {
    const db = await dbBefore("99999999999999");
    try {
      const u = (await db.query<{ id: string }>("insert into auth.users (email) values ('b@example.com') returning id")).rows[0]!.id;
      await expect(
        db.query(
          `insert into public.test_dollar_grants (kind, user_id, user_key, email_key, wallet, amount, signature, request_id, last_valid_height, status)
           values ('signup', $1, $1, md5('b@example.com'), $2, 50000000, $3, gen_random_uuid(), 100, 'claimed')`,
          [u, key(), sig()],
        ),
      ).rejects.toThrow(/marker/);
    } finally {
      await db.close();
    }
  }, 60_000);
});

describe("Codex testdollars-r2 P1 (sweep fairness): a slow stale row does not keep the others from being settled", () => {
  let db: PGlite;
  let rig: Rig;
  beforeAll(async () => { db = await freshDb(); }, 60_000);
  afterAll(async () => { await db.close(); });
  beforeEach(async () => { await clearDb(db); rig = new Rig(db); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  async function stale() {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
    const c = await rig.deps().store.claimSignup(user, wallet, BigInt(50_000_000), sig(), marker.address.toBase58(), crypto.randomUUID(), 1);
    expect(c.outcome).toBe("ok");
    return marker.address.toBase58();
  }
  const markers = async () => (await db.query<{ marker: string }>("select marker from public.test_dollar_grants")).rows.map((r) => r.marker);

  it("the rows behind a row whose proof never answers are given back in the same sweep", async () => {
    const slow = await stale();
    const others = [await stale(), await stale(), await stale()];
    // all stale; the slow one checked longest ago, so it is handed out first
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes', checked_at = now() - interval '6 minutes'");
    await db.query("update public.test_dollar_grants set checked_at = now() - interval '7 minutes' where marker = $1", [slow]);
    rig.height = 5000; // every row's last valid height (1) is long past
    let answer!: () => void;
    const hang = new Promise<void>((r) => (answer = r));
    const chain: Chain = {
      ...rig.chain,
      markerAt: async (m, slot) => {
        if (m.toBase58() === slow) await hang;
        return rig.chain.markerAt(m, slot);
      },
    };
    // the database does not promise the order it hands rows out in, so the slow one is put first here
    const deps = rig.deps();
    const store = {
      ...deps.store,
      staleGrants: async () => (await deps.store.staleGrants()).sort((a, b) => Number(b.marker === slow) - Number(a.marker === slow)),
    };
    // the wallet account passed straight in (no extra wallet read), so the request's store calls are what they were
    const w = newWallet();
    const request = grantSignup({ ...deps, chain, store }, await addUser(db, w));
    // the three others are given back while the slow one is still waiting for the network
    let left: string[] = [];
    for (let i = 0; i < 60; i++) {
      left = await markers();
      if (others.every((m) => !left.includes(m))) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(others.filter((m) => left.includes(m))).toEqual([]);
    expect(left).toContain(slow);
    answer();
    await request;
  }, 30_000);
});
