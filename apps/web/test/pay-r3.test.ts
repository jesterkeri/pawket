// Round 3 of the pay routes: Codex pay-r2's findings. The attempt count is one decision (real migrations in PGlite),
// and an invoice lookup the database cannot answer is "unavailable" on both routes.
import { Keypair } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import { loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, handleInfo, type Kind, type PayDeps } from "../src/lib/pay/handlers";
import { limitsFor, testDb, testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
const UNAVAILABLE = "Payments are temporarily unavailable. Please try again in a few minutes.";
const hits = async (key: string) => (await testDb.query<{ hits: number }>("select hits from public.pay_limit_counters where key = $1", [key])).rows[0]?.hits ?? 0;

describe("Codex pay-r2 P2: the attempt count is one decision", () => {
  it("a request the full global limit refuses leaves its client's count untouched", async () => {
    const store = limitsFor(testDb);
    for (let i = 0; i < 3; i++) expect((await store.attempt(`client:${i}`, 10, 3, 600)).ok).toBe(true);
    expect(await hits("attempts")).toBe(3);
    expect(await store.attempt("client:late", 10, 3, 600)).toMatchObject({ ok: false });
    expect(await hits("client:late")).toBe(0);
    expect(await hits("attempts")).toBe(3);
  });

  it("a request its client's limit refuses leaves the global count untouched", async () => {
    const store = limitsFor(testDb);
    expect((await store.attempt("client:a", 1, 100, 600)).ok).toBe(true);
    expect(await store.attempt("client:a", 1, 100, 600)).toMatchObject({ ok: false });
    expect(await hits("client:a")).toBe(1);
    expect(await hits("attempts")).toBe(1);
  });

  it("the live function takes its lock before it reads or writes a count, so two requests cannot interleave", async () => {
    // PGlite is one connection, so a true race between two connections cannot run here; the lock is what makes the
    // check and the two counts one decision on Postgres, and it must come first.
    const { rows } = await testDb.query<{ d: string }>("select pg_get_functiondef('public.pay_take_attempt(text,integer,integer,integer)'::regprocedure) d");
    const body = rows[0]!.d;
    const lock = body.indexOf("pg_advisory_xact_lock");
    expect(lock).toBeGreaterThan(0);
    for (const step of ["delete from public.pay_limit_counters", "from public.pay_limit_counters c", "public.pay_hit("]) {
      expect(body.indexOf(step)).toBeGreaterThan(lock);
    }
  });
});

describe("Codex pay-r2 P2: an invoice lookup the database cannot answer is 'unavailable' on both routes", () => {
  const noChain = () => {
    throw new Error("the chain must not be read when the database did not answer");
  };
  const deps = (lookup: PayDeps["lookup"]): PayDeps => ({ lookup, config: () => loadPayConfig(env), reader: noChain, limits: testLimits() });
  const failing: [string, PayDeps["lookup"]][] = [
    ["answers with an error", async () => ({ ok: false, reason: "Pawket couldn't load that. (database detail)" })],
    ["throws", async () => { throw new Error("connection reset"); }],
  ];
  const post = () => new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account: Keypair.generate().publicKey.toBase58() }) });

  for (const kind of ["pay", "action"] as Kind[]) {
    it.each(failing)(`${kind}: the page-view route, when the lookup %s`, async (_, lookup) => {
      const r = await handleInfo(kind, UUID, "https://pawket.test", deps(lookup), "203.0.113.9");
      expect(r.status).toBe(503);
      expect(((await r.json()) as { message?: string }).message).toBe(UNAVAILABLE);
    });
    it.each(failing)(`${kind}: the transaction route, when the lookup %s`, async (_, lookup) => {
      const r = await handleBuild(kind, UUID, post(), deps(lookup));
      expect(r.status).toBe(503);
      const body = (await r.json()) as { message?: string; transaction?: string };
      expect(body.message).toBe(UNAVAILABLE);
      expect(body.transaction).toBeUndefined();
    });
  }
});
