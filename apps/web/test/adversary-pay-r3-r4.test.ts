// Adversary pay round 3 and 4 against the pay routes (unit ca57f32). Nothing here edits production code.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { limitsOver } from "../src/lib/pay/limits";
import { pgRpc } from "./pay-limits-env";

const MIGRATIONS = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));
const sql = (f: string) => readFileSync(MIGRATIONS + f, "utf8");

async function dbWith(...files: string[]): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
  `);
  for (const f of files) await db.exec(sql(f));
  return db;
}

describe("the r2 migration applied over the live (r1) state", () => {
  it("keeps the counts, the grants and the row security of the live database", async () => {
    const db = await dbWith("20261207100000_pawket_tables.sql", "20261207100100_pawket_rls_and_public_invoice.sql", "20261208090000_pay_limits.sql");
    const live = limitsOver(pgRpc(db));
    for (let i = 0; i < 3; i++) expect((await live.attempt("client:a", 5, 10, 600)).ok).toBe(true);
    expect((await live.sponsor(10, 600, [["payer:a", 2]])).ok).toBe(true);
    await db.exec(sql("20261209110000_pay_limits_r2.sql"));
    const after = limitsOver(pgRpc(db));
    // counts carried over: 3 + 1 more = 4 of 5, then 5, then refused
    expect((await after.attempt("client:a", 5, 10, 600)).ok).toBe(true);
    expect((await after.attempt("client:a", 5, 10, 600)).ok).toBe(true);
    expect((await after.attempt("client:a", 5, 10, 600)).ok).toBe(false);
    expect((await after.sponsor(10, 600, [["payer:a", 2]])).ok).toBe(true);
    expect((await after.sponsor(10, 600, [["payer:a", 2]])).ok).toBe(false);
    for (const role of ["anon", "authenticated"]) {
      await expect(pgRpc(db, role)("pay_take_attempt", { a: "client:q", b: 5, c: 5, d: 600 })).rejects.toThrow(/permission denied/);
      await expect(pgRpc(db, role)("pay_take_sponsor", { a: 5, b: 600, c: [], d: [] })).rejects.toThrow(/permission denied/);
    }
    const acl = await db.query<{ proname: string; proacl: string | null }>(
      "select proname, proacl::text from pg_proc where proname in ('pay_hit','pay_take_attempt','pay_take_sponsor') order by 1",
    );
    for (const row of acl.rows) expect(row.proacl, row.proname).toBe("{postgres=X/postgres,service_role=X/postgres}");
  });
});

// A model of the rules in src/lib/pay/AGENTS.md ("one atomic attempt count ... a request the global limit refuses never spends its
// client's allowance"; "counts it against the shared sponsor budget ... all or nothing"), driven against the real migrations.
describe("the limit functions agree with the rules over a random run", () => {
  it("attempts and sponsor handouts match a plain model, with the r2 migration applied over r1", async () => {
    const db = await dbWith("20261207100000_pawket_tables.sql", "20261207100100_pawket_rls_and_public_invoice.sql", "20261208090000_pay_limits.sql", "20261209110000_pay_limits_r2.sql");
    const store = limitsOver(pgRpc(db));
    let seed = 12345;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const counts = new Map<string, number>();
    const get = (k: string) => counts.get(k) ?? 0;
    for (let i = 0; i < 400; i++) {
      if (rnd(3) > 0) {
        const c = `client:${rnd(4)}`;
        const cm = 1 + rnd(4);
        const gm = 3 + rnd(6);
        const expectOk = get("attempts") < gm && get(c) < cm;
        const r = await store.attempt(c, cm, gm, 600);
        expect(r.ok, `attempt ${i} ${c} ${cm} ${gm}`).toBe(expectOk);
        if (expectOk) {
          counts.set(c, get(c) + 1);
          counts.set("attempts", get("attempts") + 1);
        }
      } else {
        const bm = 2 + rnd(5);
        const keys: [string, number][] = [`payer:${rnd(3)}`, `invoice:${rnd(2)}`].map((k) => [k, 1 + rnd(3)]);
        const expectOk = get("sponsor") < bm && keys.every(([k, m]) => get(k) < m);
        const r = await store.sponsor(bm, 600, keys);
        expect(r.ok, `sponsor ${i}`).toBe(expectOk);
        if (expectOk) {
          counts.set("sponsor", get("sponsor") + 1);
          for (const [k] of keys) counts.set(k, get(k) + 1);
        }
      }
      const rows = await db.query<{ key: string; hits: number }>("select key, hits from public.pay_limit_counters");
      for (const row of rows.rows) expect(row.hits, `row ${row.key} after op ${i}`).toBe(get(row.key));
    }
  });
});
