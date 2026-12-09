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

  it("both limit functions take one shared lock before they read, clear or write a row, so calls cannot interleave or deadlock", async () => {
    // PGlite is one connection, so a true race between two connections cannot run here; the lock is what makes each
    // call one decision on Postgres, and it must come first (pay-r3 adversary: clearing ended windows before the lock
    // could deadlock two calls at a window's end).
    const def = async (sig: string) =>
      (await testDb.query<{ d: string }>(`select pg_get_functiondef('public.${sig}'::regprocedure) d`)).rows[0]!.d;
    const LOCK = "pg_advisory_xact_lock(hashtext('pay-limits'))";
    const bodies = {
      attempt: await def("pay_take_attempt(text,integer,integer,integer)"),
      sponsor: await def("pay_take_sponsor(integer,integer,text[],integer[])"),
    };
    for (const body of Object.values(bodies)) {
      expect(body.match(/pg_advisory_xact_lock/g)).toHaveLength(1);
      const lock = body.indexOf(LOCK);
      expect(lock).toBeGreaterThan(0);
      const first = Math.min(...["public.pay_limit_counters", "public.pay_hit("].map((t) => body.indexOf(t)).filter((i) => i >= 0));
      expect(first).toBeGreaterThan(lock);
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

describe("Codex pay-r2 P2: the only requests not counted are /actions.json and the OPTIONS preflights, which are fixed replies", () => {
  it("they write no count, read no database and return the same reply every time", async () => {
    const { GET: rules, OPTIONS: rulesPreflight } = await import("../src/app/actions.json/route");
    const { OPTIONS: payPreflight } = await import("../src/app/api/pay/[id]/route");
    const { OPTIONS: actionPreflight } = await import("../src/app/api/actions/pay/[id]/route");
    const first = await rules().text();
    for (let i = 0; i < 3; i++) {
      expect(await rules().text()).toBe(first);
      for (const pre of [rulesPreflight, payPreflight, actionPreflight]) {
        const r = pre();
        expect(r.status).toBe(204);
        expect(await r.text()).toBe("");
      }
    }
    expect(JSON.parse(first)).toEqual({ rules: [{ pathPattern: "/pay/*", apiPath: "/api/actions/pay/*" }, { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }] });
    expect((await testDb.query<{ n: number }>("select count(*)::int n from public.pay_limit_counters")).rows[0]!.n).toBe(0);
  });

  it("a malformed GET or POST to either pay route is counted", async () => {
    const d: PayDeps = { lookup: async () => { throw new Error("must not be reached"); }, config: () => loadPayConfig(env), reader: () => { throw new Error("must not be reached"); }, limits: testLimits() };
    await handleInfo("pay", "not-a-uuid", "https://pawket.test", d, "203.0.113.20");
    await handleBuild("action", UUID, new Request(`https://pawket.test/api/actions/pay/${UUID}`, { method: "POST", body: "{not json", headers: { "x-real-ip": "203.0.113.21" } }), d);
    expect(await hits("attempts")).toBe(2);
  });
});
