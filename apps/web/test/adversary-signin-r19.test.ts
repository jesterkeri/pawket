// Adversary round 19 on the sign-in journey. Spec: src/lib/demo/AGENTS.md ("Every answer is plain English that is true
// for the person's situation. Comments describe the code as it is."), src/lib/testdollars/AGENTS.md ("never 'signed
// out' when signed in"), and src/lib/data/shared.ts, where session() tells an auth service that could not be reached
// (UNREACHABLE) from a signed-out person (SIGNED_OUT) because they are different situations.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = {
  // what the auth service answers to getUser, in order; the last answer repeats
  answers: [] as { user: { id: string; email: string; app_metadata: object; user_metadata: object } | null; error: unknown }[],
  calls: 0,
  walletMade: 0,
};
const ADA = { id: "u1", email: "ada@gmail.com", app_metadata: {}, user_metadata: {} };
/** Supabase's own shape for an auth service that did not answer (auth-js AuthRetryableFetchError: status 0 or a gateway status). */
const DOWN = Object.assign(new Error("fetch failed"), { name: "AuthRetryableFetchError", status: 502 });

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: {
      getUser: async () => {
        const a = fake.answers[Math.min(fake.calls++, fake.answers.length - 1)]!;
        return { data: { user: a.user }, error: a.error };
      },
    },
  }),
}));
vi.mock("../src/lib/wallet", () => ({
  createWallet: async () => {
    fake.walletMade++;
    return { ok: false, reason: "should not be reached" };
  },
  connectWallet: async () => ({ ok: false, reason: "x" }),
  disconnectWallet: async () => {},
  signAndSend: async () => ({ ok: false, reason: "x" }),
  signMessage: async () => ({ ok: false, reason: "x" }),
}));
vi.mock("../src/lib/auth/session", () => ({ signOut: async () => ({ ok: true }) }));

const hooks = vi.hoisted(() => ({ effects: [] as (() => unknown)[] }));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  return { ...real, useEffect: (fn: () => unknown) => void hooks.effects.push(fn) };
});
vi.mock("../src/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) } }),
}));

beforeEach(() => {
  fake.answers = [];
  fake.calls = 0;
  fake.walletMade = 0;
  hooks.effects = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("an auth service that did not answer is not a signed-out person", () => {
  it("control: a really signed-out account is told it is signed out", async () => {
    fake.answers = [{ user: null, error: { name: "AuthSessionMissingError", status: 400, message: "Auth session missing!" } }];
    const { createWallet } = await import("../src/lib/services/account");
    const r = await createWallet({ country: "NG", currency: "NGN", fundingOrder: ["bills", "tax", "goals", "buffer"] });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/signed out/i);
  });

  it("setup does not tell a signed-in person 'You’re signed out' when the auth service could not be reached", async () => {
    fake.answers = [{ user: null, error: DOWN }];
    const { createWallet } = await import("../src/lib/services/account");
    const r = await createWallet({ country: "NG", currency: "NGN", fundingOrder: ["bills", "tax", "goals", "buffer"] });
    expect(r.ok).toBe(false);
    // the person is signed in; the service is down. Telling them to sign in again is untrue, and sends them to /signin
    expect(!r.ok && r.reason, "the only true thing to say is that Pawket could not reach its service").not.toMatch(/signed out|sign in again/i);
  });

  it("a signed-in page is not reloaded (its setup choices and a running passkey step lost) because the auth service hiccuped on a tab focus", async () => {
    // first answer on load: Ada. Then the person returns from the passkey prompt (a focus event) and the service answers 502.
    fake.answers = [
      { user: ADA, error: null },
      { user: null, error: DOWN },
    ];
    const handlers: Record<string, (e: unknown) => void> = {};
    const reload = vi.fn();
    vi.stubGlobal("window", {
      location: { reload },
      addEventListener: (n: string, f: (e: unknown) => void) => void (handlers[n] = f),
      removeEventListener: () => {},
    });
    vi.stubGlobal("document", { visibilityState: "visible", documentElement: { style: {} }, addEventListener: () => {}, removeEventListener: () => {} });
    const { AccountWatch } = await import("../src/components/shell/AccountWatch");
    (AccountWatch as unknown as () => unknown)();
    hooks.effects.forEach((f) => f());
    await new Promise((r) => setTimeout(r, 20)); // the first check answers: Ada
    expect(fake.calls).toBe(1);
    handlers.focus!({});
    await new Promise((r) => setTimeout(r, 20)); // the second check answers: the service is down
    expect(fake.calls).toBe(2);
    expect(reload, "the account did not change; only the answer failed").not.toHaveBeenCalled();
  });
});

describe("the demo account route ends inside its own deadline (src/app/api/demo-account/route.ts: 'At most four calls of at most 7 s each ... 28 s, inside this')", () => {
  it("when every database call is slow to its 7 s deadline and the record fails, the request is not still running after maxDuration", async () => {
    vi.useFakeTimers();
    const { createDemoAccount } = await import("../src/lib/demo/account");
    const { maxDuration } = await import("../src/app/api/demo-account/route");
    const CALL_MS = 7_000; // account.ts CALL_MS: the longest the real client waits for one call
    const slow = <T>(then: () => T) => new Promise<T>((res, rej) => setTimeout(() => { try { res(then()); } catch (e) { rej(e); } }, CALL_MS));
    const store = {
      takeSlot: () => slow(() => ({ outcome: "ok" as const, slot: 1 })),
      createUser: () => slow(() => "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f"),
      setUser: () => slow(() => { throw new Error("timeout"); }),
      deleteUser: () => slow(() => { throw new Error("timeout"); }),
      reap: () => slow(() => 0),
    };
    let done = false;
    const p = createDemoAccount(store, "203.0.113.7").then((r) => ((done = true), r));
    let elapsed = 0;
    while (!done && elapsed < 120_000) {
      await vi.advanceTimersByTimeAsync(500);
      elapsed += 500;
    }
    await p;
    expect(elapsed, `the route is cut off at ${maxDuration * 1000} ms`).toBeLessThanOrEqual(maxDuration * 1000);
  });
});
