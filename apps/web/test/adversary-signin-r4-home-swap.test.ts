// Adversary round 4 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in" and
// "Every answer is plain English that is true for the person's situation").
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The same tiny hook harness as adversary-signin-r3.test.ts (there is no DOM here).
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
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/home",
}));

// Supabase's server edge, for /auth/continue: a signed-in judge whose database read fails with an ordinary database error.
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "11111111-1111-4111-8111-111111111111" } }, error: null }) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => failed() }), maybeSingle: async () => failed() }),
    }),
  }),
}));
const failed = () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test");
});
afterEach(() => {
  vi.unstubAllEnvs();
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
  vi.stubGlobal("window", { location: { hash: "", search: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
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

describe("the updates bell tells a signed-in account nothing that is not its own (AGENTS.md: 'Home's greeting and Pawket note ... never a made-up ... payment'; 'told something untrue about their account')", () => {
  it("for any signed-in account, the bell does not announce arrived payments, unpaid invoices, a next bill, wallet flags or a rate alert from the mock's sample Home", async () => {
    const { PageBell } = await import("../src/components/shell/PageBell");
    const html = await loaded(() => createElement(PageBell));
    // control: the bell loaded and carries the Pawket note
    expect(html).toContain("Pawket");
    // Home's summary is sample data (the mock's HOME_READY): none of its items is this account's
    expect(html).not.toMatch(/payments? arrived|Money arrived/);
    expect(html).not.toContain("Unpaid invoices");
    expect(html).not.toContain("Next bill");
    expect(html).not.toContain("Check your wallet");
    expect(html).not.toContain("laptop goal");
    expect(html).not.toContain("Your week");
  }, 20_000);
});

describe("a signed-in person whose data could not be read is told so (AGENTS.md: 'sent to /signin with an error that says so'; 'plain English that is true')", () => {
  it("the message for a database error during /auth/continue does not say sign-in did not finish", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("../src/app/auth/continue/route");
    const { signinErrorMessage } = await import("../src/lib/auth/signin-errors");
    const r = await GET(new Request("https://pawket-beta.vercel.app/auth/continue"));
    const to = new URL(r.headers.get("location")!);
    // control: signed in, so an explained failure on /signin, not the plain page
    expect(to.pathname).toBe("/signin");
    const message = signinErrorMessage(to.searchParams.get("error"));
    expect(message).not.toBeNull();
    // the judge did sign in (Supabase confirmed them); what failed is reading their account's data
    expect(message).not.toMatch(/did not finish|not finish|finish signing/i);
    expect(message).toMatch(/account|wallet|data|read|load/i);
  });
});

describe("Home shows a signed-in account no one else's money (AGENTS.md: 'never a made-up person ... payment'; 'told something untrue about their account')", () => {
  it("Home, for any confirmed account, does not list the mock's payers", async () => {
    vi.doMock("@/lib/services/account/use-session-user", () => ({ useSessionUser: () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }) }));
    const { HomeView } = await import("../src/app/home/HomeView");
    const html = await loaded(() => createElement(HomeView));
    // control: Home loaded for the confirmed account
    expect(html).toContain("Demo");
    expect(html).not.toContain("Halden Studio");
    expect(html).not.toContain("Northbeam Ltd");
  }, 20_000);
});
