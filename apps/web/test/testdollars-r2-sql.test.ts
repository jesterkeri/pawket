// Test dollars round 2, the database side (items 4, 5, 6, 7 and 9 of the round-2 design), on a real Postgres (PGlite)
// running every migration, the new one included.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PGlite } from "@electric-sql/pglite";
import { Keypair, PublicKey } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { markerFor, type Chain } from "../src/lib/testdollars/chain";
import { GLOBAL_DAILY_CAP, MAX_PAY_GRANT } from "../src/lib/testdollars/config";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { storeOver } from "../src/lib/testdollars/store";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, pgRpc, grantSignupFor } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

const MIGRATION = readFileSync(fileURLToPath(new URL("../../../supabase/migrations/20261208120000_test_dollars_r2.sql", import.meta.url)), "utf8");
const rows = async () => (await db.query<Record<string, unknown>>("select * from public.test_dollar_grants order by created_at")).rows;
const key = () => Keypair.generate().publicKey.toBase58();

/** Inserts sign-up grants directly: `n` rows, each with its own account, wallet and inbox. */
async function seedSignups(n: number, o: { status: "claimed" | "confirmed"; confirmedHoursAgo?: number; createdHoursAgo?: number; stepMinutes?: number }) {
  for (let i = 0; i < n; i++) {
    const uid = crypto.randomUUID();
    const confirmedAt = o.status === "confirmed" ? `now() - interval '${(o.confirmedHoursAgo ?? 1) * 60 - i * (o.stepMinutes ?? 0)} minutes'` : "null";
    await db.query(
      `insert into public.test_dollar_grants (kind, user_key, email_key, wallet, amount, signature, marker, request_id, last_valid_height, status, created_at, confirmed_at)
       values ('signup', $1::uuid, md5($1::uuid::text), $2, 50000000, $3, $4, gen_random_uuid(), 9007199254740991, $5, now() - interval '${o.createdHoursAgo ?? 2} hours', ${confirmedAt})`,
      [uid, key(), ("g" + i + uid).padEnd(88, "x").slice(0, 88), key(), o.status],
    );
  }
}

/** Inserts pay grants directly. */
async function seedPay(n: number, o: { status: "claimed" | "confirmed"; amount?: number; wallet?: string; createdHoursAgo?: number; confirmedHoursAgo?: number }) {
  for (let i = 0; i < n; i++) {
    await db.query(
      `insert into public.test_dollar_grants (kind, invoice_id, wallet, amount, signature, marker, request_id, last_valid_height, status, created_at, confirmed_at)
       values ('pay', gen_random_uuid(), $1, $2, $3, $4, gen_random_uuid(), 9007199254740991, $5, now() - interval '${o.createdHoursAgo ?? 1} hours', ${o.status === "confirmed" ? `now() - interval '${o.confirmedHoursAgo ?? 1} hours'` : "null"})`,
      [o.wallet ?? key(), o.amount ?? 1, (crypto.randomUUID() + i).padEnd(88, "y").slice(0, 88), key(), o.status],
    );
  }
}

describe("item 4: the sweep rotates through stale reservations, checked_at order, one bad row never blocks the others", () => {
  /** A reservation that is stale, whose transaction was never sent. `lastValid` decides whether the chain can prove it dead. */
  async function stale(lastValid: number) {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
    const c = await rig.deps().store.claimSignup(user, wallet, BigInt(50_000_000), crypto.randomUUID().replace(/-/g, "").padEnd(88, "z"), marker.address.toBase58(), crypto.randomUUID(), lastValid);
    expect(c.outcome).toBe("ok");
    return { user, marker: marker.address.toBase58() };
  }
  const age = (where = "true") => db.query(`update public.test_dollar_grants set created_at = now() - interval '6 minutes', checked_at = now() - interval '6 minutes' where ${where}`);

  it("hands out the 5 checked longest ago and stamps them, so the next call returns others; a row without a marker is never handed out", async () => {
    for (let i = 0; i < 12; i++) await stale(1e12);
    await age();
    await db.query("update public.test_dollar_grants set checked_at = now() - interval '6 minutes' + (random() * interval '1 minute')");
    const store = rig.deps().store;
    const seen = new Set<string>();
    // the first two calls hand out 10 different rows; the third takes the 2 never looked at, then starts the round again
    for (let call = 0; call < 3; call++) {
      const batch = await store.staleGrants();
      expect(batch.length).toBe(5);
      if (call < 2) for (const g of batch) expect(seen.has(g.grantId)).toBe(false);
      for (const g of batch) seen.add(g.grantId);
    }
    expect(seen.size).toBe(12);
    expect((await db.query("select count(*)::int n from public.test_dollar_grants where checked_at > now() - interval '1 minute'")).rows[0]).toEqual({ n: 12 });
    // CHANGED (round 3, Codex testdollars-r2 P1): a row without a marker can no longer exist, so the database refuses one
    await expect(db.query("update public.test_dollar_grants set marker = null")).rejects.toThrow(/marker/);
  });

  it("a recoverable reservation behind more than 20 unresolved ones is still settled (Codex finding 4)", async () => {
    for (let i = 0; i < 22; i++) await stale(1e12); // the chain can never prove these dead: height stays below
    const recoverable = await stale(1); // height will be past this one
    await age();
    await db.query("update public.test_dollar_grants set checked_at = created_at - (random() * interval '1 minute') where user_id is not null and marker <> $1", [recoverable.marker]);
    // the recoverable one is the most recently checked, as the newest row behind the oldest 20
    await db.query("update public.test_dollar_grants set checked_at = now() where marker = $1", [recoverable.marker]);
    rig.height = 5000;
    let freed = false;
    for (let request = 0; request < 8 && !freed; request++) {
      await grantSignupFor(rig.deps(), await addUser(db, newWallet())); // every request sweeps one batch
      freed = (await rows()).every((r) => r.marker !== recoverable.marker);
    }
    expect(freed).toBe(true);
    // the 22 unresolved ones are all still reserved
    expect((await rows()).filter((r) => r.status === "claimed" && Number(r.last_valid_height) > 1).length).toBe(22);
  });

  it("each row is handled on its own: a row whose proof throws, or whose release fails, does not stop the others", async () => {
    const bad = await stale(1);
    const failingRelease = await stale(1);
    const good = await stale(1);
    await age();
    rig.height = 5000;
    const real = pgRpc(db);
    const owner = new PublicKey(newWallet());
    void owner;
    const chain: Chain = {
      ...rig.chain,
      markerAt: async (m, slot) => {
        if (m.toBase58() === bad.marker) throw new Error("node hiccup for this row");
        return rig.chain.markerAt(m, slot);
      },
    };
    let releaseCalls = 0;
    const store = storeOver(async (fn, args) => {
      if (fn === "release_grant") {
        releaseCalls++;
        const r = (await db.query<{ request_id: string; marker: string }>("select request_id, marker from public.test_dollar_grants where request_id = $1", [args.p_request])).rows[0];
        if (r?.marker === failingRelease.marker) throw new Error("database blip");
      }
      return real(fn, args);
    });
    await grantSignupFor({ ...rig.deps(), chain, store }, await addUser(db, newWallet()));
    const left = (await rows()).map((r) => r.marker);
    expect(left).toContain(bad.marker); // could not be proven: kept
    expect(left).toContain(failingRelease.marker); // release failed: kept for the next sweep
    expect(left).not.toContain(good.marker); // settled although the others failed, whatever their order
    expect(releaseCalls).toBeGreaterThanOrEqual(2);
  });
});

describe("item 5: limits", () => {
  it("unconfirmed pay grants count toward every pay limit however old they are (this wallet, the day's amount, the day's count)", async () => {
    // an unconfirmed grant 30 hours old, for this wallet
    const wallet = newWallet();
    await seedPay(1, { status: "claimed", wallet, createdHoursAgo: 30 });
    const inv = await addInvoice(db, { total: "1" });
    expect(await grantForInvoice(rig.deps(), inv, wallet)).toEqual({ ok: false, status: 409, message: MESSAGES.pending });
    // 20 unconfirmed grants of 1000, 30 hours old: the amount cap is held by them
    await db.query("truncate public.test_dollar_grants");
    await seedPay(20, { status: "claimed", amount: 1_000_000_000, createdHoursAgo: 30 });
    expect(await grantForInvoice(rig.deps(), inv, newWallet())).toEqual({ ok: false, status: 409, message: MESSAGES.capPending });
    // 500 unconfirmed tiny grants, 30 hours old: the count cap is held by them
    await db.query("truncate public.test_dollar_grants");
    await seedPay(500, { status: "claimed", amount: 1, createdHoursAgo: 30 });
    expect(await grantForInvoice(rig.deps(), inv, newWallet())).toEqual({ ok: false, status: 409, message: MESSAGES.capPending });
    expect(rig.sends).toBe(0);
    expect(rig.supply()).toBe(BigInt(0));
  });

  it("confirmed pay grants count by when they were confirmed, not when they were reserved", async () => {
    const wallet = newWallet();
    await seedPay(1, { status: "confirmed", wallet, createdHoursAgo: 30, confirmedHoursAgo: 1 }); // reserved long ago, confirmed just now
    expect(await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1" }), wallet)).toMatchObject({ ok: false, message: MESSAGES.walletLimit });
    await db.query("truncate public.test_dollar_grants");
    await seedPay(1, { status: "confirmed", wallet, createdHoursAgo: 1, confirmedHoursAgo: 30 }); // reserved recently, confirmed long ago
    expect(await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1" }), wallet)).toMatchObject({ ok: true });
    // the global amount: confirmed 30 hours ago does not count, confirmed 1 hour ago does
    await db.query("truncate public.test_dollar_grants");
    await seedPay(20, { status: "confirmed", amount: 1_000_000_000, createdHoursAgo: 40, confirmedHoursAgo: 30 });
    expect(await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1" }), newWallet())).toMatchObject({ ok: true });
    await db.query("truncate public.test_dollar_grants");
    await seedPay(20, { status: "confirmed", amount: 1_000_000_000, createdHoursAgo: 40, confirmedHoursAgo: 1 });
    expect(await grantForInvoice(rig.deps(), await addInvoice(db, { total: "1" }), newWallet())).toMatchObject({ ok: false, message: MESSAGES.globalCap });
    expect(GLOBAL_DAILY_CAP).toBe(BigInt(20_000_000_000));
    expect(MAX_PAY_GRANT).toBe(BigInt(1_000_000_000));
  });

  it("the table refuses a confirmed row with no confirmation time", async () => {
    await expect(
      db.query(
        // a marker since round 3, when every grant must have one, so only the missing confirmation time is wrong
        "insert into public.test_dollar_grants (kind, invoice_id, wallet, amount, signature, marker, request_id, last_valid_height, status) values ('pay', gen_random_uuid(), $1, 1, $2, $3, gen_random_uuid(), 1, 'confirmed')",
        [key(), "q".repeat(70), key()],
      ),
    ).rejects.toThrow(/check/);
  });

  describe("sign-up grants share a cap of 300 per rolling 24 hours", () => {
    const signup = async () => grantSignupFor(rig.deps(), await addUser(db, newWallet()));

    it("299 in the window leaves room, 300 does not, and the answer says how long when every one of them is confirmed", async () => {
      await seedSignups(299, { status: "confirmed", confirmedHoursAgo: 20 });
      expect((await signup()).ok).toBe(true); // the 300th
      expect(await signup()).toEqual({ ok: false, status: 409, message: "We've reached today's limit for new test dollar accounts. Try again in about 4 hours." });
      expect(rig.supply()).toBe(BigInt(50_000_000));
    });

    it("the wait is rounded up, at least 1 hour, and follows the oldest confirmation that must pass", async () => {
      // 300 confirmed: the oldest 23.5 hours ago (30 minutes left), then spaced 1 minute apart
      await seedSignups(300, { status: "confirmed", confirmedHoursAgo: 23.5, stepMinutes: 0 });
      await db.query("update public.test_dollar_grants set confirmed_at = now() - interval '23 hours 30 minutes'");
      expect(await signup()).toMatchObject({ ok: false, message: expect.stringMatching(/Try again in about 1 hour\.$/) });
      await db.query("update public.test_dollar_grants set confirmed_at = now() - interval '21 hours 30 minutes'");
      expect(await signup()).toMatchObject({ ok: false, message: expect.stringMatching(/Try again in about 3 hours\.$/) });
      // 301 in the window: two must pass, so the second-oldest decides
      await seedSignups(1, { status: "confirmed", confirmedHoursAgo: 1 });
      await db.query("update public.test_dollar_grants set confirmed_at = now() - interval '10 hours' where confirmed_at is not null and confirmed_at > now() - interval '5 hours'");
      expect(await signup()).toMatchObject({ ok: false, message: expect.stringMatching(/Try again in about 3 hours\.$/) });
    });

    it("an unconfirmed sign-up grant counts however old it is, and makes the wait uncertain: 'Try again later.'", async () => {
      await seedSignups(299, { status: "confirmed", confirmedHoursAgo: 20 });
      await seedSignups(1, { status: "claimed", createdHoursAgo: 30 });
      expect(await signup()).toEqual({ ok: false, status: 409, message: "We've reached today's limit for new test dollar accounts. Try again later." });
      expect(MESSAGES.signupCap(null)).toMatch(/Try again later\.$/);
    });

    it("confirmed grants older than 24 hours do not count; the count is by confirmation time, not creation", async () => {
      await seedSignups(300, { status: "confirmed", confirmedHoursAgo: 25, createdHoursAgo: 1 });
      expect((await signup()).ok).toBe(true);
      await db.query("truncate public.test_dollar_grants");
      await seedSignups(300, { status: "confirmed", confirmedHoursAgo: 1, createdHoursAgo: 40 });
      expect((await signup()).ok).toBe(false);
    });

    it("someone who already has a grant hears that, not the cap; pay grants do not count toward it", async () => {
      const wallet = newWallet();
      const user = await addUser(db, wallet);
      expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
      await seedSignups(299, { status: "confirmed", confirmedHoursAgo: 1 });
      expect(await grantSignupFor(rig.deps(), user)).toEqual({ ok: false, status: 409, message: MESSAGES.alreadySignup });
      await seedPay(50, { status: "confirmed", confirmedHoursAgo: 1 });
      expect(await signup()).toMatchObject({ ok: false, message: expect.stringContaining("Try again") }); // 300 sign-ups now
    });

    it("the wording rounds up and is plain", () => {
      expect(MESSAGES.signupCap(1)).toMatch(/about 1 hour\.$/);
      expect(MESSAGES.signupCap(3600)).toMatch(/about 1 hour\.$/);
      expect(MESSAGES.signupCap(3601)).toMatch(/about 2 hours\.$/);
      expect(MESSAGES.signupCap(0)).toMatch(/about 1 hour\.$/);
      expect(MESSAGES.signupCap(86_400)).toMatch(/about 24 hours\.$/);
      expect(MESSAGES.signupCap(NaN)).toMatch(/Try again later\.$/);
    });
  });
});

describe("item 6: the wallet row and the invoice row are locked during the reservation", () => {
  it("the claim functions and stale_grants are VOLATILE", async () => {
    const { rows: r } = await db.query<{ proname: string; provolatile: string }>(
      "select proname, provolatile from pg_proc where pronamespace = 'public'::regnamespace and proname in ('claim_signup_grant', 'claim_pay_grant', 'stale_grants', 'confirm_grant')",
    );
    expect(r.length).toBe(4);
    for (const f of r) expect(f.provolatile, f.proname).toBe("v");
  });

  it("claim_signup_grant takes a share lock on the account's wallet row, held until the transaction ends", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const marker = key();
    await db.transaction(async (tx) => {
      const xmax = async () => (await tx.query<{ x: string }>("select xmax::text as x from public.wallets where user_id = $1", [user])).rows[0].x;
      expect(await xmax()).toBe("0");
      const r = await tx.query<{ outcome: string }>("select * from public.claim_signup_grant($1, $2, 50000000, $3, $4, gen_random_uuid())", [user, wallet, "s".repeat(88), marker]);
      expect(r.rows[0].outcome).toBe("ok");
      expect(await xmax()).not.toBe("0"); // a row lock is recorded on the wallet row
      const locks = await tx.query<{ mode: string }>("select l.mode from pg_locks l join pg_class c on c.oid = l.relation where c.relname = 'wallets' and l.pid = pg_backend_pid()");
      expect(locks.rows.map((x) => x.mode)).toContain("RowShareLock");
    });
  });

  it("claim_pay_grant takes a share lock on the invoice row, held until the transaction ends", async () => {
    const inv = await addInvoice(db, { total: "10" });
    await db.transaction(async (tx) => {
      const xmax = async () => (await tx.query<{ x: string }>("select xmax::text as x from public.invoices where id = $1", [inv])).rows[0].x;
      expect(await xmax()).toBe("0");
      const r = await tx.query<{ outcome: string }>(
        "select * from public.claim_pay_grant($1, $2, 10000000, $3, $4, 1000000000, 20000000000, gen_random_uuid())",
        [inv, key(), "p".repeat(88), key()],
      );
      expect(r.rows[0].outcome).toBe("ok");
      expect(await xmax()).not.toBe("0");
      const locks = await tx.query<{ mode: string }>("select l.mode from pg_locks l join pg_class c on c.oid = l.relation where c.relname = 'invoices' and l.pid = pg_backend_pid()");
      expect(locks.rows.map((x) => x.mode)).toContain("RowShareLock");
    });
  });

  it("concurrent requests for one account, and for one invoice, still reserve and mint exactly once", async () => {
    // the SVM keeps only its newest blockhash, and two sends at once would expire each other's; a live network does not
    rig.svm.withBlockhashCheck(false);
    const user = await addUser(db, newWallet());
    const inv = await addInvoice(db, { total: "5" });
    const [a, b] = await Promise.all([
      Promise.all(Array.from({ length: 6 }, () => grantSignupFor(rig.deps(), user))),
      Promise.all(Array.from({ length: 6 }, () => grantForInvoice(rig.deps(), inv, newWallet()))),
    ]);
    expect(a.filter((r) => r.ok)).toHaveLength(1);
    expect(b.filter((r) => r.ok)).toHaveLength(1);
    expect(rig.supply()).toBe(BigInt(55_000_000));
  });
});

describe("item 9: what the migration says it keeps and accepts", () => {
  it("release records are kept indefinitely: documented on the table, and nothing deletes them", async () => {
    const { rows: c } = await db.query<{ d: string }>("select obj_description('public.test_dollar_released'::regclass, 'pg_class') as d");
    expect(c[0].d).toMatch(/indefinitely/);
    expect(MIGRATION).not.toMatch(/delete\s+from\s+public\.test_dollar_released/i);
    expect(MIGRATION).not.toMatch(/truncate/i);
  });

  it("the invoice-link holder taking the invoice's one grant for any wallet is documented as an accepted devnet-only residual", () => {
    expect(MIGRATION).toMatch(/Accepted residual \(devnet, valueless dollars\)/);
    expect(MIGRATION).toMatch(/for any wallet they name/);
  });

  it("the old migration was not edited (it is live): the new one carries every change", () => {
    const old = readFileSync(fileURLToPath(new URL("../../../supabase/migrations/20261207110000_test_dollar_grants.sql", import.meta.url)), "utf8");
    expect(old).not.toMatch(/p_marker|confirmed_at|checked_at/);
  });
});
