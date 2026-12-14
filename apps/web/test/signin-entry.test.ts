// Where a sign-in goes (Codex demo r2): /auth/continue sends the person to the page for their account's real state, and
// the proxy sends a signed-out person away from signed-in pages. Supabase is faked at its edges.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({
  wallet: { ok: true, data: null } as { ok: true; data: string | null } | { ok: false; reason: string },
  profile: { ok: true, data: null } as { ok: true; data: object | null } | { ok: false; reason: string },
  user: null as { id: string } | null,
  error: null as { name: string; status?: number } | null,
  throws: false,
}));
vi.mock("@/lib/data/wallet", () => ({ getWalletAddress: async () => data.wallet }));
vi.mock("@/lib/data/profile", () => ({ getProfile: async () => data.profile }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => {
        if (data.throws) throw new Error("down");
        return { data: { user: data.user }, error: data.error };
      },
    },
  }),
}));

import { GET as continueGET } from "../src/app/auth/continue/route";
import { UNREACHABLE } from "../src/lib/data/shared";
import { isPublicPath, proxy } from "../src/proxy";

const ADDR = "4Nd1mYw8K5Qp7c3bJ2vXhR9sT6uE1aF8gL0zWqP2kMnC";
beforeEach(() => {
  Object.assign(data, { wallet: { ok: true, data: null }, profile: { ok: true, data: null }, user: null, error: null, throws: false });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test");
});
afterEach(() => vi.unstubAllEnvs());

describe("/auth/continue", () => {
  const go = async () => {
    const to = new URL((await continueGET(new Request("https://pawket-beta.vercel.app/auth/continue"))).headers.get("location")!);
    return to.pathname + to.search;
  };

  it("a set-up account goes Home", async () => {
    data.wallet = { ok: true, data: ADDR };
    data.profile = { ok: true, data: { country: "NG" } };
    expect(await go()).toBe("/home");
  });
  it("an account with no wallet, or a wallet but no settings, goes to setup", async () => {
    expect(await go()).toBe("/setup");
    data.wallet = { ok: true, data: ADDR };
    expect(await go()).toBe("/setup");
  });
  it("signed out goes to sign-in; an unreachable service says so there", async () => {
    data.wallet = { ok: false, reason: "You're signed out. Sign in again to continue." };
    expect(await go()).toBe("/signin");
    data.wallet = { ok: false, reason: UNREACHABLE };
    expect(await go()).toBe("/signin?error=unreachable");
  });
  it("stays on this site, whatever the request's host headers say", async () => {
    data.wallet = { ok: true, data: ADDR };
    data.profile = { ok: true, data: {} };
    const r = await continueGET(new Request("https://pawket-beta.vercel.app/auth/continue", { headers: { "x-forwarded-host": "evil.test" } }));
    expect(r.headers.get("location")).toBe("https://pawket-beta.vercel.app/home");
  });
});

describe("the signed-out guard", () => {
  const visit = (path: string) => proxy(new NextRequest(`https://pawket-beta.vercel.app${path}`));
  const signedOutError = { name: "AuthSessionMissingError", status: 400 };

  it("sends a signed-out person from a signed-in page to /signin", async () => {
    data.error = signedOutError;
    for (const p of ["/home", "/setup", "/me", "/invoices/new", "/wallet"]) {
      const r = await visit(p);
      expect(r.status).toBe(307);
      expect(new URL(r.headers.get("location")!).pathname).toBe("/signin");
    }
  });
  it("leaves public pages open", async () => {
    data.error = signedOutError;
    for (const p of ["/", "/signin", "/signup", "/auth/callback", "/auth/continue", "/pay/abc", "/actions.json"]) {
      expect((await visit(p)).headers.get("location")).toBeNull();
    }
  });
  it("never treats an unreachable or busy auth service as signed out", async () => {
    for (const error of [{ name: "AuthRetryableFetchError" }, { name: "AuthApiError", status: 503 }, { name: "AuthApiError", status: 429 }]) {
      data.error = error;
      expect((await visit("/home")).headers.get("location")).toBeNull();
    }
    data.error = null;
    data.throws = true;
    expect((await visit("/home")).headers.get("location")).toBeNull();
  });
  it("lets a signed-in person through", async () => {
    data.user = { id: "u1" };
    expect((await visit("/home")).headers.get("location")).toBeNull();
  });
  it("public paths are exactly these", () => {
    expect(isPublicPath("/paywall")).toBe(false);
    expect(isPublicPath("/authors")).toBe(false);
    expect(isPublicPath("/api")).toBe(true);
    expect(isPublicPath("/pay/x")).toBe(true);
  });
});
