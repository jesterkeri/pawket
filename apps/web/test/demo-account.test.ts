// Demo accounts for hackathon judges: the database limits (real migrations in PGlite), the server logic, the route and
// the sign-in card.
import type { PGlite } from "@electric-sql/pglite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { POST } from "../src/app/api/demo-account/route";
import { SavedDemoForm, SignInCard } from "../src/app/signin/SignInCard";
import {
  DEMO_CLIENT_MAX, DEMO_CLIENT_WINDOW_S, DEMO_DAY_MAX, DEMO_EMAIL_DOMAIN, DEMO_MESSAGES, createDemoAccount, newCredentials, slotOf, type DemoStore, type Slot,
  NotRecorded,
} from "../src/lib/demo/account";
import { freshDb } from "./pay-limits-env";

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
beforeEach(async () => { await db.exec("truncate public.demo_accounts restart identity"); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

/** demo_take_slot as service_role, the way the server calls it. */
async function take(client: string, clientMax = DEMO_CLIENT_MAX, windowS = DEMO_CLIENT_WINDOW_S, dayMax = DEMO_DAY_MAX): Promise<Slot> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    const { rows } = await tx.query("select * from public.demo_take_slot($1, $2, $3, $4)", [client, clientMax, windowS, dayMax]);
    return slotOf(rows[0]);
  });
}
const count = async () => (await db.query<{ n: number }>("select count(*)::int n from public.demo_accounts")).rows[0]!.n;

describe("the database limits", () => {
  it("a client gets DEMO_CLIENT_MAX accounts per window, then a refusal with the wait, and others still get theirs", async () => {
    for (let i = 0; i < DEMO_CLIENT_MAX; i++) expect((await take("203.0.113.5")).outcome).toBe("ok");
    const r = await take("203.0.113.5");
    expect(r).toMatchObject({ outcome: "client" });
    expect(r.outcome === "client" && r.retryAfter).toBeGreaterThan(DEMO_CLIENT_WINDOW_S - 60);
    expect((await take("198.51.100.7")).outcome).toBe("ok");
    expect(await count()).toBe(DEMO_CLIENT_MAX + 1);
  });

  it("the day cap holds across clients, refuses before writing, and says when a slot frees up", async () => {
    for (let i = 0; i < 4; i++) expect((await take(`c${i}`, 10, 3600, 4)).outcome).toBe("ok");
    await db.query("update public.demo_accounts set created_at = now() - interval '23 hours' where id = 1");
    const r = await take("c9", 10, 3600, 4);
    expect(r).toMatchObject({ outcome: "day" });
    // the oldest slot ages out in about an hour
    expect(r.outcome === "day" && r.retryAfter).toBeGreaterThan(3500);
    expect(r.outcome === "day" && r.retryAfter).toBeLessThanOrEqual(3600);
    expect(await count()).toBe(4);
  });

  it("slots older than the window or the day no longer count", async () => {
    for (let i = 0; i < DEMO_CLIENT_MAX; i++) await take("203.0.113.5");
    await db.query("update public.demo_accounts set created_at = now() - interval '25 hours'");
    expect((await take("203.0.113.5", DEMO_CLIENT_MAX, DEMO_CLIENT_WINDOW_S, DEMO_CLIENT_MAX)).outcome).toBe("ok");
  });

  it("the day cap is below the 300 a day sign-up test dollar cap", () => {
    expect(DEMO_DAY_MAX).toBeLessThan(300);
  });

  it("a slot records one user, once", async () => {
    const t = await take("203.0.113.5");
    if (t.outcome !== "ok") throw new Error("no slot");
    const [u1, u2] = (await db.query<{ id: string }>("insert into auth.users (email) values ('a@x.test'), ('b@x.test') returning id")).rows.map((r) => r.id);
    const set = (u: string) =>
      db.transaction(async (tx) => {
        await tx.exec("set local role service_role");
        return (await tx.query<{ r: boolean | null }>("select public.demo_set_user($1, $2) r", [t.slot, u])).rows[0]!.r;
      });
    expect(await set(u1!)).toBe(true);
    // round 3: asked again for the same user it answers the same, so a request whose reply was lost can find out
    expect(await set(u1!)).toBe(true);
    expect(await set(u2!)).toBeNull();
    expect((await db.query<{ user_id: string }>("select user_id from public.demo_accounts")).rows[0]!.user_id).toBe(u1);
  });

  it("the browser's roles cannot call the functions or read the table", async () => {
    for (const role of ["anon", "authenticated"]) {
      await expect(db.transaction(async (tx) => {
        await tx.exec(`set local role ${role}`);
        await tx.query("select * from public.demo_take_slot('x', 3, 3600, 100)");
      })).rejects.toThrow(/permission denied/);
      await expect(db.transaction(async (tx) => {
        await tx.exec(`set local role ${role}`);
        await tx.query("select * from public.demo_accounts");
      })).rejects.toThrow(/permission denied/);
    }
  });

  it("an answer that is not a slot or a refusal is an error, never a slot", () => {
    for (const bad of [undefined, null, {}, { outcome: "ok" }, { outcome: "ok", slot: "1e3" }, { outcome: "day", retry_after: 0 }, { outcome: "nope", slot: 1 }]) {
      expect(() => slotOf(bad)).toThrow();
    }
    expect(slotOf({ outcome: "ok", slot: "42" })).toEqual({ outcome: "ok", slot: 42 });
  });
});

/** A store over the real slot function and a fake admin API. */
function storeWith(over: Partial<DemoStore> = {}) {
  const calls: string[] = [];
  const store: DemoStore = {
    takeSlot: async (c) => { calls.push("slot"); return take(c); },
    createUser: async () => { calls.push("user"); return "7d4c1a52-6a2a-4c9e-9a51-6f0f6b9f2d11"; },
    setUser: async () => { calls.push("set"); },
    deleteUser: async () => { calls.push("delete"); },
    reap: async () => 0,
    ...over,
  };
  return { store, calls };
}

describe("A committed slot update with a lost reply and a failed deletion is reconciled without deleting issued accounts", () => {
  it("a lost reply is asked again: the slot records the user, so the credentials are issued and nothing is deleted", async () => {
    let recorded = false;
    const { store, calls } = storeWith({
      setUser: async () => {
        calls.push("set");
        if (!recorded) {
          recorded = true; // the record committed, but its reply never came
          throw new Error("fetch failed");
        }
      },
      deleteUser: async () => {
        calls.push("delete");
        throw new Error("auth down");
      },
    });
    const r = await createDemoAccount(store, "203.0.113.5");
    expect(r.ok).toBe(true);
    expect(calls).toEqual(["slot", "user", "set", "set"]);
  });
  it("a certain refusal is not asked again: the user is removed and no credentials are given", async () => {
    const { store, calls } = storeWith({
      setUser: async () => {
        calls.push("set");
        throw new NotRecorded("demo_set_user recorded nothing");
      },
    });
    const r = await createDemoAccount(store, "203.0.113.5");
    expect(r.ok).toBe(false);
    expect(calls).toEqual(["slot", "user", "set", "delete"]);
  });
});

describe("making a demo account", () => {
  it("takes a slot first, then makes the user, and answers a fresh address and password", async () => {
    const { store, calls } = storeWith();
    const r = await createDemoAccount(store, "203.0.113.5");
    expect(calls).toEqual(["slot", "user", "set"]);
    if (!r.ok) throw new Error(r.message);
    expect(r.email).toMatch(new RegExp(`^judge-[0-9a-f]{12}@${DEMO_EMAIL_DOMAIN.replace(/\./g, "\\.")}$`));
    // changed (demo round 3): a fixed tail with a symbol, a digit and both cases, for any password-strength setting
    expect(r.password).toMatch(/^[A-Za-z0-9_-]{24}-7Kq$/);
    const again = await createDemoAccount(store, "203.0.113.6");
    expect(again.ok && again.email).not.toBe(r.email);
  });

  it("a refused slot makes no user and says why, with the wait", async () => {
    const { store, calls } = storeWith();
    for (let i = 0; i < DEMO_CLIENT_MAX; i++) await createDemoAccount(store, "203.0.113.5");
    calls.length = 0;
    const r = await createDemoAccount(store, "203.0.113.5");
    expect(r).toMatchObject({ ok: false, status: 429, message: DEMO_MESSAGES.client });
    expect(!r.ok && r.retryAfter).toBeGreaterThan(0);
    expect(calls).toEqual(["slot"]);
  });

  it("no address means the one shared unknown client, never no limit", async () => {
    const { store } = storeWith();
    for (let i = 0; i < DEMO_CLIENT_MAX; i++) expect((await createDemoAccount(store, null)).ok).toBe(true);
    expect(await createDemoAccount(store, null)).toMatchObject({ ok: false, status: 429 });
  });

  it("a failure is 'unavailable', keeps the slot taken, and logs neither the address nor the password", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let seen = "";
    const { store } = storeWith({ createUser: async (email, password) => { seen = email + password; throw new Error(`refused ${email} ${password}`); } });
    expect(await createDemoAccount(store, "203.0.113.5")).toEqual({ ok: false, status: 503, message: DEMO_MESSAGES.unavailable });
    expect(await count()).toBe(1);
    const logged = JSON.stringify(log.mock.calls);
    expect(seen).not.toBe("");
    expect(logged).not.toContain("judge-");
    for (const part of [seen.slice(-24)]) expect(logged).not.toContain(part);
    const down = storeWith({ takeSlot: async () => { throw new Error("db down"); } });
    expect(await createDemoAccount(down.store, "203.0.113.5")).toEqual({ ok: false, status: 503, message: DEMO_MESSAGES.unavailable });
  });

  // CHANGED (Codex demo r1): the old test asserted credentials were answered here, against the rule that a database
  // failure shows none.
  it("a slot that cannot record its user answers unavailable, shows no credentials and removes the user", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { store, calls } = storeWith({ setUser: async () => { calls.push("set"); throw new Error("db down"); } });
    expect(await createDemoAccount(store, "203.0.113.5")).toEqual({ ok: false, status: 503, message: DEMO_MESSAGES.unavailable });
    // CHANGED (Codex sign-in r1): an unanswered failure is asked again (three tries) before the user is removed
    expect(calls).toEqual(["slot", "user", "set", "set", "set", "delete"]);
  });

  it("an unrecorded user that cannot be removed still shows no credentials, and logs no secret", async () => {
    const logged: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { logged.push(a.map(String).join(" ")); });
    const { store } = storeWith({
      setUser: async () => { throw new Error("db down"); },
      deleteUser: async () => { throw new Error("admin down"); },
    });
    const r = await createDemoAccount(store, "203.0.113.5", (n) => Buffer.alloc(n, 0xcd));
    expect(r).toEqual({ ok: false, status: 503, message: DEMO_MESSAGES.unavailable });
    expect(logged.join("\n")).not.toContain("cdcdcd");
    expect(logged.join("\n")).not.toMatch(/zc3N/);
  });

  it("credentials come from the random source: 48 bits name the address, 144 make the password", () => {
    const sizes: number[] = [];
    const c = newCredentials((n) => { sizes.push(n); return Buffer.alloc(n, 0xab); });
    expect(sizes).toEqual([6, 18]);
    expect(c.email).toBe(`judge-abababababab@${DEMO_EMAIL_DOMAIN}`);
    expect(c.password).toHaveLength(28);
  });
});

describe("the route", () => {
  const req = (headers: Record<string, string> = {}) => new Request("https://pawket.test/api/demo-account", { method: "POST", headers });

  it("refuses a request from another site, and never caches", async () => {
    const r = await POST(req({ origin: "https://elsewhere.test" }));
    expect(r.status).toBe(403);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("without the server's key it answers 'unavailable' and makes nothing", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const r = await POST(req({ origin: "https://pawket.test" }));
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ message: DEMO_MESSAGES.unavailable });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});

describe("the sign-in card", () => {
  const html = () => renderToStaticMarkup(createElement(SignInCard));
  it("offers Google and a demo account, says demo accounts are for judges, and has no email sign-up", () => {
    const h = html();
    expect(h).toContain("Continue with Google");
    expect(h).toContain("Try a demo account");
    expect(h).toContain("Demo accounts are for hackathon judges.");
    expect(h).not.toMatch(/Continue with email|sign-in link/i);
    expect(h).toContain("I already have a demo account");
  });

  it("a returning judge can type the saved email and password into a real sign-in form", () => {
    const h = renderToStaticMarkup(createElement(SavedDemoForm, {
      value: { email: "", password: "" }, busy: false, error: null, onChange: () => {}, onSubmit: () => {}, onBack: () => {},
    }));
    expect(h).toMatch(/<input[^>]*type="email"[^>]*autoComplete="username"/);
    expect(h).toMatch(/<input[^>]*type="password"[^>]*autoComplete="current-password"/);
    expect(h).not.toMatch(/readOnly|hidden=""/);
    expect(h).toContain(">Sign in<");
  });
});

describe("only the sign-in page itself can ask (Codex demo r1)", () => {
  const ask = (url: string, headers: Record<string, string>) => POST(new Request(url, { method: "POST", headers }));
  beforeEach(() => { vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", ""); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("the browser's Sec-Fetch-Site decides: same-origin passes, same-site and cross-site are refused, whatever the Origin", async () => {
    const page = "https://pawket-beta.vercel.app/api/demo-account";
    expect((await ask(page, { "sec-fetch-site": "same-origin", origin: "https://pawket-beta.vercel.app" })).status).toBe(503);
    expect((await ask(page, { "sec-fetch-site": "same-site", origin: "https://pawket-beta.vercel.app" })).status).toBe(403);
    expect((await ask(page, { "sec-fetch-site": "cross-site", origin: "https://pawket-beta.vercel.app" })).status).toBe(403);
    expect((await ask(page, { "sec-fetch-site": "none" })).status).toBe(403);
  });

  it("without it, the whole Origin must match: another scheme or a trusted-looking forwarded host is refused", async () => {
    const page = "https://pawket-beta.vercel.app/api/demo-account";
    expect((await ask(page, { origin: "https://pawket-beta.vercel.app" })).status).toBe(503);
    expect((await ask(page, { origin: "http://pawket-beta.vercel.app" })).status).toBe(403);
    expect((await ask(page, { origin: "https://pawket-beta.vercel.app:8443" })).status).toBe(403);
    expect((await ask(page, { origin: "https://elsewhere.test", host: "elsewhere.test", "x-forwarded-host": "elsewhere.test" })).status).toBe(403);
  });
});

describe("the session proxy", () => {
  it("does not run on the demo route, so nothing reaches Supabase before the limits", async () => {
    const { config } = await import("../src/proxy");
    const runs = (path: string) => config.matcher.some((m) => new RegExp(`^${m}$`).test(path));
    expect(runs("/api/demo-account")).toBe(false);
    expect(runs("/signin")).toBe(true);
    expect(runs("/api/demo-accounts")).toBe(true);
  });
});

describe("Codex demo r2", () => {
  const ask = (headers: Record<string, string>) => POST(new Request("https://pawket-beta.vercel.app/api/demo-account", { method: "POST", headers }));

  it("a request with neither Sec-Fetch-Site nor Origin is refused before any slot is taken", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const r = await ask({});
    expect(r.status).toBe(403);
    expect(await count()).toBe(0);
  });

  it("the slot keeps the address its user is made with, and the request also clears abandoned users", async () => {
    let slotEmail = "";
    let reaped = 0;
    const { store } = storeWith({
      takeSlot: async (c, email) => { slotEmail = email; return take(c); },
      reap: async () => { reaped++; return 0; },
    });
    const r = await createDemoAccount(store, "203.0.113.5");
    if (!r.ok) throw new Error(r.message);
    expect(slotEmail).toBe(r.email);
    expect(reaped).toBe(1);
  });

  it("a failing reap only logs: the account is still made", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { store } = storeWith({ reap: async () => { throw new Error("db down"); } });
    expect((await createDemoAccount(store, "203.0.113.5")).ok).toBe(true);
  });

  async function slotFor(email: string) {
    return db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      const { rows } = await tx.query("select * from public.demo_take_slot($1, $2, $3, $4, $5)", ["198.51.100.9", 10, 3600, 100, email]);
      return slotOf(rows[0]);
    });
  }
  const reap = (after = 120) =>
    db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      return (await tx.query<{ n: number }>("select public.demo_reap($1) n", [after])).rows[0]!.n;
    });
  const userAt = async (email: string, demo: boolean) =>
    (await db.query<{ id: string }>("insert into auth.users (email, raw_app_meta_data) values ($1, $2) returning id", [email, JSON.stringify({ demo })])).rows[0]!.id;
  const users = async () => (await db.query<{ email: string }>("select email from auth.users order by email")).rows.map((r) => r.email);

  it("an abandoned demo user is removed once its slot is old enough; the slot stays taken; recorded, young and non-demo users stay", async () => {
    await db.exec("delete from auth.users");
    const abandoned = await slotFor("judge-aaaaaaaaaaaa@demo.pawket.app");
    await userAt("judge-aaaaaaaaaaaa@demo.pawket.app", true);
    const recorded = await slotFor("judge-bbbbbbbbbbbb@demo.pawket.app");
    const b = await userAt("judge-bbbbbbbbbbbb@demo.pawket.app", true);
    await slotFor("someone@example.com");
    await userAt("someone@example.com", false);
    if (abandoned.outcome !== "ok" || recorded.outcome !== "ok") throw new Error("no slot");
    await db.query("update public.demo_accounts set user_id = $1 where id = $2", [b, recorded.slot]);
    await db.query("update public.demo_accounts set created_at = created_at - interval '10 minutes'");
    const young = await slotFor("judge-cccccccccccc@demo.pawket.app");
    await userAt("judge-cccccccccccc@demo.pawket.app", true);
    expect(young.outcome).toBe("ok");

    expect(await reap()).toBe(1);
    expect(await users()).toEqual(["judge-bbbbbbbbbbbb@demo.pawket.app", "judge-cccccccccccc@demo.pawket.app", "someone@example.com"]);
    expect(await count()).toBe(4); // every slot stays taken
    expect(await reap()).toBe(0); // and again changes nothing
  });

  it("reap refuses a wait short enough to catch a request still making its user", async () => {
    await expect(reap(30)).rejects.toThrow(/bad arguments/);
  });

  it("the browser's roles cannot reap", async () => {
    for (const role of ["anon", "authenticated"]) {
      await expect(db.transaction(async (tx) => {
        await tx.exec(`set local role ${role}`);
        await tx.query("select public.demo_reap(120)");
      })).rejects.toThrow(/permission denied/);
    }
  });

  it("a slot is dated when it is admitted, after the lock, not when its transaction began", async () => {
    const at = await db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      const began = (await tx.query<{ t: string }>("select now()::text t")).rows[0]!.t;
      await tx.query("select pg_sleep(1.2)");
      await tx.query("select * from public.demo_take_slot('203.0.113.7', 3, 3600, 100)");
      await tx.exec("reset role");
      return { began, created: (await tx.query<{ ok: boolean }>("select created_at > now() + interval '1 second' ok from public.demo_accounts")).rows[0]!.ok };
    });
    expect(at.created).toBe(true);
  });
});
