// Test rig for the pay routes' limits: a real Postgres (PGlite, in process, offline) with the project's own
// migrations applied, called the way PostgREST calls the functions, as service_role. Not a test file itself.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach } from "vitest";
import { limitsOver, type Counter, type LimitStore, type Rpc } from "../src/lib/pay/limits";

const MIGRATIONS = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));

/** Postgres with Supabase's auth schema and roles stubbed, then every migration in order. */
export async function freshDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_app_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
  `);
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(MIGRATIONS + f, "utf8"));
  }
  return db;
}

const CALLS: Record<string, string> = {
  pay_take_attempt: "select * from public.pay_take_attempt(p_client_key => $1, p_client_max => $2, p_global_max => $3, p_window_s => $4)",
  pay_take_sponsor: "select * from public.pay_take_sponsor(p_budget_max => $1, p_window_s => $2, p_keys => $3::text[], p_maxes => $4::integer[])",
  // a scalar function: PostgREST answers its bare value, as SCALAR below returns it
  pay_hit: "select public.pay_hit(p_key => $1, p_max => $2, p_window_s => $3) as value",
};
const SCALAR = new Set(["pay_hit"]);

/** One call as service_role. PGlite is one connection, so calls are serialised; the functions are atomic regardless. */
export function pgRpc(db: PGlite, role = "service_role"): Rpc {
  return async (fn, args) => {
    const sql = CALLS[fn];
    if (!sql) throw new Error(`unknown function ${fn}`);
    // One transaction with the role set locally, so concurrent calls never see each other's role.
    return db.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`);
      const { rows } = await tx.query<Record<string, unknown>>(sql, Object.values(args));
      return SCALAR.has(fn) ? (rows[0]?.value ?? null) : rows;
    });
  };
}

/** A store over `db`, as the routes use it. */
export const limitsFor = (db: PGlite): LimitStore & Counter => limitsOver(pgRpc(db));

export const clearLimits = (db: PGlite) => db.exec("truncate public.pay_limit_counters");

// One database per test file, emptied before every test. Importing this file from a test file gives that file
// `testDb` and `testLimits()`; the limits any "deps" in the file builds are shared in this one database.
export const testDb = await freshDb();
beforeEach(() => clearLimits(testDb));
export const testLimits = (): LimitStore => limitsFor(testDb);
