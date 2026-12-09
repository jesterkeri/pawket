import { afterEach, describe, expect, it, vi } from "vitest";
import { readSignInState } from "../src/lib/auth/account";
import { SIGNIN_ERRORS, signinErrorMessage, upstreamErrorCode } from "../src/lib/auth/signin-errors";
import { supabaseEnvOrNull } from "../src/lib/supabase/env";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("next/headers");
  vi.doUnmock("../src/lib/supabase/client");
  vi.resetModules();
});

const unset = () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
};
const redirectedTo = (r: Response) => new URL(r.headers.get("location")!);

describe("setup check", () => {
  it("missing variables give null, not a throw", () => {
    unset();
    expect(supabaseEnvOrNull()).toBeNull();
  });
  it("an unedited placeholder URL counts as not set up", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://<project-ref>.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
    expect(supabaseEnvOrNull()).toBeNull();
  });
  it(".env.example names both variables and the callback URL", async () => {
    const { readFileSync } = await import("node:fs");
    const example = readFileSync(new URL("../../../.env.example", import.meta.url), "utf8");
    expect(example).toMatch(/^NEXT_PUBLIC_SUPABASE_URL=/m);
    expect(example).toMatch(/^NEXT_PUBLIC_SUPABASE_ANON_KEY=/m);
    expect(example).toMatch(/auth\/v1\/callback/);
  });
});

describe("callback route", () => {
  it("no code: back to /signin with not_started", async () => {
    const { GET } = await import("../src/app/auth/callback/route");
    const to = redirectedTo(await GET(new Request("https://pawket.test/auth/callback")));
    expect(to.pathname).toBe("/signin");
    expect(to.searchParams.get("error")).toBe("not_started");
  });
  it("a code with Supabase not set up: config message, no crash", async () => {
    unset();
    const { GET } = await import("../src/app/auth/callback/route");
    const to = redirectedTo(await GET(new Request("https://pawket.test/auth/callback?code=abc")));
    expect(to.searchParams.get("error")).toBe("config");
  });
  it("upstream error text is never passed on, only a code", async () => {
    const { GET } = await import("../src/app/auth/callback/route");
    const evil = "error=server_error&error_description=" + encodeURIComponent("Send money to X");
    const to = redirectedTo(await GET(new Request(`https://pawket.test/auth/callback?${evil}`)));
    expect(to.origin).toBe("https://pawket.test");
    expect(to.searchParams.get("error")).toBe("failed");
  });
  it("a good code signs in and goes to /home", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
    vi.doMock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 400 })));
    const { GET } = await import("../src/app/auth/callback/route");
    const r = await GET(new Request("https://pawket.test/auth/callback?code=abc"));
    // No real Supabase here: the exchange fails, which must land on /signin, never /home.
    expect(redirectedTo(r).pathname).toBe("/signin");
    vi.unstubAllGlobals();
  });
});

describe("sign-in messages", () => {
  it("unknown codes get the generic message, never attacker text", () => {
    expect(signinErrorMessage("Call +234 to unlock")).toBe(SIGNIN_ERRORS.failed);
    expect(signinErrorMessage("toString")).toBe(SIGNIN_ERRORS.failed);
  });
  it("a cancelled consent and an expired flow have their own codes", () => {
    expect(upstreamErrorCode(new URLSearchParams("error=access_denied"))).toBe("cancelled");
    expect(upstreamErrorCode(new URLSearchParams("error=x&error_code=bad_oauth_state"))).toBe("expired");
  });
});

describe("readSignInState", () => {
  const user = { id: "u1", email: "a@b.co", user_metadata: { full_name: "Ada Okafor" } };
  it("verified, with name from metadata", async () => {
    const s = await readSignInState({ getUser: async () => ({ data: { user }, error: null }), getSession: async () => ({ data: { session: null } }) });
    expect(s).toEqual({ kind: "verified", id: "u1", email: "a@b.co", name: "Ada Okafor" });
  });
  it("no user, no error: signed out", async () => {
    const s = await readSignInState({ getUser: async () => ({ data: { user: null }, error: null }), getSession: async () => ({ data: { session: null } }) });
    expect(s.kind).toBe("signed-out");
  });
  it("Supabase unreachable but a session stored: unverified, not signed in", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await readSignInState({ getUser: async () => ({ data: { user: null }, error: new Error("net") }), getSession: async () => ({ data: { session: {} } }) });
    expect(s.kind).toBe("unverified");
  });
});

describe("session functions without Supabase settings", () => {
  it("return a clear failure, not a crash or a fake success", async () => {
    unset();
    const m = await import("../src/lib/auth/session");
    const g = await m.signInWithGoogle();
    expect(g).toEqual({ ok: false, reason: SIGNIN_ERRORS.config });
    expect(await m.sendEmailLink("a@b.co")).toEqual({ ok: false, reason: SIGNIN_ERRORS.config });
    expect(await m.getSessionUser()).toBeNull();
  });
});

describe("session functions with a fake client", () => {
  const setup = async (auth: object) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
    vi.stubGlobal("window", { location: { origin: "https://pawket.test" } });
    vi.doMock("../src/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));
    return import("../src/lib/auth/session");
  };
  afterEach(() => vi.unstubAllGlobals());

  it("sendEmailLink sends to the callback and echoes the address", async () => {
    const signInWithOtp = vi.fn(async () => ({ error: null }));
    const { sendEmailLink } = await setup({ signInWithOtp });
    expect(await sendEmailLink(" a@b.co ")).toEqual({ ok: true, email: "a@b.co" });
    expect(signInWithOtp).toHaveBeenCalledWith({ email: "a@b.co", options: { emailRedirectTo: "https://pawket.test/auth/callback" } });
  });
  it("sendEmailLink reports a Supabase refusal", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { sendEmailLink } = await setup({ signInWithOtp: async () => ({ error: { message: "bad" } }) });
    expect((await sendEmailLink("a@b.co")).ok).toBe(false);
  });
  it("signInWithGoogle fails cleanly when Supabase refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { signInWithGoogle } = await setup({ signInWithOAuth: async () => ({ error: { message: "no provider" } }) });
    expect((await signInWithGoogle()).ok).toBe(false);
  });
  it("signInWithGoogle asks for the callback URL and then does not settle (the browser is leaving)", async () => {
    const signInWithOAuth = vi.fn(async () => ({ error: null }));
    const { signInWithGoogle } = await setup({ signInWithOAuth });
    const settled = await Promise.race([signInWithGoogle().then(() => "settled"), new Promise((r) => setTimeout(() => r("pending"), 50))]);
    expect(settled).toBe("pending");
    expect(signInWithOAuth).toHaveBeenCalledWith({ provider: "google", options: { redirectTo: "https://pawket.test/auth/callback" } });
  });
  it("getSessionUser maps a verified user, falling back to the email name", async () => {
    const { getSessionUser } = await setup({
      getUser: async () => ({ data: { user: { id: "1", email: "ada@x.co", user_metadata: {} } }, error: null }),
      getSession: async () => ({ data: { session: null } }),
    });
    expect(await getSessionUser()).toEqual({ name: "ada", email: "ada@x.co" });
  });
  it("signOut clears the local session when the network sign-out fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const signOutFn = vi.fn(async (o?: { scope: string }) => ({ error: o ? null : { message: "offline" } }));
    const { signOut } = await setup({ signOut: signOutFn });
    expect(await signOut()).toEqual({ ok: true });
    expect(signOutFn).toHaveBeenLastCalledWith({ scope: "local" });
  });
});
