// Adversary round 2 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in").
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The same tiny hook harness as adversary-signin-r1.test.ts (there is no DOM here).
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
// The real Sheet draws nothing on the server; this one draws its children when open, so the sheet's content can be read.
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({ open, children }: { open: boolean; children: unknown }) => (open ? children : null),
}));

// Supabase's server edge, for /auth/continue: a signed-in judge whose database read fails with an ordinary database error.
const db = vi.hoisted(() => ({ code: "57014" }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "11111111-1111-4111-8111-111111111111" } }, error: null }) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => fail() }), maybeSingle: async () => fail() }),
    }),
  }),
}));
const fail = () => ({ data: null, error: { code: db.code, message: "canceling statement due to statement timeout" } });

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

describe("a signed-in page never names a made-up person (AGENTS.md: 'every signed-in page that names the person ... never a made-up person')", () => {
  it("Home, while it loads, greets nobody by a made-up name", async () => {
    const { HomeView } = await import("../src/app/home/HomeView");
    reset();
    const html = renderToStaticMarkup(createElement(HomeView));
    expect(html).toContain("Hello,");
    expect(html.match(/Hello,[^<]*/)?.[0]).not.toContain("Ada");
  });

  it("Home, once it has loaded for a judge Supabase could not name, does not greet Ada", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { HomeView } = await import("../src/app/home/HomeView");
    reset();
    renderToStaticMarkup(createElement(HomeView));
    vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }) });
    for (const e of hooks.effects) {
      try {
        await e();
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 1500));
    hooks.at = 0;
    hooks.effects = [];
    const html = renderToStaticMarkup(createElement(HomeView));
    // control: Home did load (its pocket stack is drawn only with data)
    expect(html).not.toContain("Counting your pockets");
    expect(html.match(/Good (?:morning|afternoon|evening),[^<]*|Hello,[^<]*/)?.[0]).not.toContain("Ada");
  }, 20_000);
});

describe("the app shell's Receive sheet is the signed-in account's, not a made-up one (AGENTS.md: 'the app shell ... never a made-up person')", () => {
  it("opened for any judge, it does not offer the mock's pay link /pay/ada as the judge's own", async () => {
    const { ReceiveSheet } = await import("../src/components/receive/ReceiveSheet");
    reset();
    const listeners: Record<string, () => void> = {};
    vi.stubGlobal("window", {
      location: { hash: "", origin: "https://pawket-beta.vercel.app" },
      addEventListener: (n: string, f: () => void) => { listeners[n] = f; },
      removeEventListener: () => {},
    });
    vi.stubGlobal("navigator", {});
    renderToStaticMarkup(createElement(ReceiveSheet));
    for (const e of hooks.effects) e();
    listeners["pawket:receive"]!(); // the "Receive money" button
    hooks.at = 0;
    hooks.effects = [];
    const html = renderToStaticMarkup(createElement(ReceiveSheet));
    // CHANGED (sign-in r2 fix): no person has a pay link yet (only invoices do), so the sheet offers no link at all,
    // only the account's own wallet address once it has loaded: the control is now that the sheet is open
    expect(html).toContain("Your wallet address");
    expect(html).not.toMatch(/\/pay\//);
    const { MY_WALLET } = await import("../src/lib/mock");
    expect(html).not.toContain(MY_WALLET.slice(0, 4) + "</span><span>" + MY_WALLET.slice(4, 8));
  });
});

describe("a signed-in person is not sent to sign-in for a database hiccup (AGENTS.md: 'every sign-in goes to /auth/continue, which sends a set-up account Home and any other to setup'; 'a signed-in person sent to the wrong place')", () => {
  it("a judge whose wallet read times out in the database (57014) is not sent to the plain /signin as if signed out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.code = "57014";
    const { GET } = await import("../src/app/auth/continue/route");
    const r = await GET(new Request("https://pawket-beta.vercel.app/auth/continue"));
    const to = new URL(r.headers.get("location")!);
    // signed in, so never the bare sign-in page; an explained failure is fine
    expect(to.pathname + to.search).toMatch(/^\/signin\?error=/);
  });
});
