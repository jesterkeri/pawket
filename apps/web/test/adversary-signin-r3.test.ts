// Adversary round 3 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in").
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// The same tiny hook harness as adversary-signin-r2.test.ts (there is no DOM here).
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, effects: [] as (() => unknown)[] }));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  return {
    ...real,
    useState: (init: unknown) => {
      const i = hooks.at++;
      if (!(i in hooks.slots)) hooks.slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
      return [hooks.slots[i], (v: unknown) => { hooks.slots[i] = typeof v === "function" ? (v as (x: unknown) => unknown)(hooks.slots[i]) : v; }];
    },
    useEffect: (fn: () => unknown) => { hooks.effects.push(fn); },
    useCallback: (fn: unknown) => fn,
    useRef: (init: unknown) => {
      const i = hooks.at++;
      if (!(i in hooks.slots)) hooks.slots[i] = { current: init };
      return hooks.slots[i];
    },
  };
});
// Me now reads the account's own data (services/read). These tests are about what Me shows once that data has
// loaded, so it answers with the sample Me page, as the screen's own data did before it was wired (CHANGED harness).
vi.mock("@/lib/services/read", async (orig) => {
  const sample = await import("../src/lib/mock");
  return { ...(await orig<typeof import("../src/lib/services/read")>()), getMe: () => sample.getMe({ state: "ready" }) };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/me",
}));
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({ open, children }: { open: boolean; children: unknown }) => (open ? children : null),
}));

// Supabase's answer for the account page: the signed-in judge is confirmed, but the database read of the wallet fails.
const account = vi.hoisted(() => ({
  loadAccount: async (): Promise<unknown> => ({ ok: false, reason: "Pawket can't reach its data service right now. Try again in a moment." }),
}));
vi.mock("@/lib/services/account/actions", () => ({
  loadAccount: () => account.loadAccount(),
  getSessionUser: async () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }),
}));
vi.mock("@/lib/services/account", () => ({
  useSessionUser: () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }),
  signOut: async () => {},
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function reset() {
  hooks.slots = [];
  hooks.at = 0;
  hooks.effects = [];
}

/** Renders a client screen, runs its effects, waits for the mock data, and renders it again. */
async function loaded(el: () => ReturnType<typeof createElement>): Promise<string> {
  reset();
  renderToStaticMarkup(el());
  vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
  for (const e of hooks.effects) {
    try {
      await e();
    } catch {}
  }
  await new Promise((r) => setTimeout(r, 1500));
  hooks.at = 0;
  hooks.effects = [];
  return renderToStaticMarkup(el());
}

describe("Me tells the truth when the account's wallet could not be read (AGENTS.md: 'shows the confirmed account and its recorded wallet (or a quiet placeholder while it loads, or a plain reason)'; 'Every answer is plain English that is true for the person's situation')", () => {
  it("a judge whose wallet read failed is not told to set up a wallet, and is given the reason", async () => {
    account.loadAccount = async () => ({ ok: false, reason: "Pawket can't reach its data service right now. Try again in a moment." });
    const { MePanel } = await import("../src/app/me/MeView");
    const html = await loaded(() => createElement(MePanel));
    // control: Me did load, for the confirmed account
    expect(html).toContain("judge-0a1b2c3d4e5f@demo.pawket.app");
    expect(html).toContain("Your wallet");
    // a failed read says nothing about the wallet being missing, and names why
    expect(html).not.toContain("Set up your wallet");
    expect(html).toContain("Try again in a moment");
  }, 20_000);
});

describe("Home's Pawket note names no made-up payer (AGENTS.md: 'Home's greeting and Pawket note ... never a made-up person')", () => {
  it("the updates bell, for any signed-in account, does not say the account was paid by Halden Studio", async () => {
    const { PageBell } = await import("../src/components/shell/PageBell");
    const html = await loaded(() => createElement(PageBell));
    // control: the bell loaded and carries the Pawket note
    expect(html).toContain("Pawket");
    expect(html).not.toContain("Halden Studio");
    expect(html).not.toMatch(/You received 500 USDC/);
  }, 20_000);
});

describe("sign out says what it does (AGENTS.md: 'Sign out ends the Supabase session (everywhere when Supabase answers ...)'; 'Every answer is plain English that is true')", () => {
  it("Me does not tell the judge that signing out only closes Pawket on this device", async () => {
    account.loadAccount = async () => ({ ok: true, data: { address: "7xKp3QvNfW2mR8tLcY9dJ4hB6sE1aZqU5gT0nV3pM2kD", profile: null } });
    const { MePanel } = await import("../src/app/me/MeView");
    const html = await loaded(() => createElement(MePanel));
    expect(html).toContain("Signing out"); // control: the note is drawn
    expect(html).not.toMatch(/closes Pawket on this device/);
  }, 20_000);
});

describe("Me's data cannot be read: the person can still sign out", () => {
  it("the error card offers Sign out, for the confirmed account", async () => {
    vi.resetModules();
    vi.doMock("@/lib/services/read", () => ({ getMe: async () => { throw new Error("We couldn’t load this just now."); } }));
    const { MePanel } = await import("../src/app/me/MeView");
    const html = await loaded(() => createElement(MePanel));
    expect(html).toContain("We couldn’t load this just now."); // control: the read failed
    expect(html).toContain("Sign out of judge-0a1b2c3d4e5f@demo.pawket.app");
    vi.doUnmock("@/lib/services/read");
  }, 20_000);
});
