// Adversary round 1 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../src/proxy";

// A tiny hook harness over react-dom/server (there is no DOM here): useState keeps its value between renders and
// useEffect callbacks are collected, so a test can run them, wait, and render the screen again with what they loaded.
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
    // CHANGED (harness only, with the round-1 fix): a ref keeps its object between renders, as useState does here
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

const REF = "example";
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", `https://${REF}.supabase.co`);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const b64 = (s: string) => "base64-" + Buffer.from(s).toString("base64url");
const COOKIES: Record<string, string> = {
  garbage: "garbage",
  "bad base64 prefix": "base64-!!!not-base64!!!",
  "base64 of non-JSON": b64("not json"),
  "json null": "null",
  "json string": '"x"',
  "empty object": "{}",
};

describe("a signed-out person with a malformed session cookie", () => {
  for (const [label, value] of Object.entries(COOKIES)) {
    it(`goes to /signin from a signed-in page: ${label}`, async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      // Supabase refuses anything it is asked about
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ code: 401, msg: "invalid JWT" }), { status: 401, headers: { "content-type": "application/json" } }));
      const req = new NextRequest("https://pawket-beta.vercel.app/home", { headers: { cookie: `sb-${REF}-auth-token=${encodeURIComponent(value)}` } });
      const r = await proxy(req);
      expect(r.status).toBe(307);
      expect(new URL(r.headers.get("location")!).pathname).toBe("/signin");
    });
  }
});

/** Renders a screen, runs its effects, waits for what they load, and renders it again. */
async function screenAfterLoad(el: () => ReturnType<typeof createElement>): Promise<string> {
  hooks.slots = [];
  hooks.at = 0;
  hooks.effects = [];
  renderToStaticMarkup(el());
  vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }) });
  // effects of loading animations need a window; the data effects do not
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

describe("Me shows the account Supabase confirms, never a made-up person (AGENTS.md, 'After signing in')", () => {
  it("a signed-in demo judge's Me page names neither the mock's Ada Okafor nor her email", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { MePanel } = await import("../src/app/me/MeView");
    const html = await screenAfterLoad(() => createElement(MePanel));
    // control: the screen did load (the sign-out row is only drawn once Me's data is in)
    expect(html).toContain("Signed in as");
    expect(html).not.toContain("Ada Okafor");
    expect(html).not.toContain("ada.okafor@gmail.com");
  }, 20_000);
});

/** The onClick of the first <button>-like element whose text is `label`, found by walking a rendered element tree. */
function clickOf(node: unknown, label: string): (() => unknown) | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = clickOf(n, label);
      if (f) return f;
    }
    return null;
  }
  if (!node || typeof node !== "object") return null;
  const props = (node as { props?: { children?: unknown; onClick?: () => unknown } }).props;
  if (!props) return null;
  if (typeof props.onClick === "function" && JSON.stringify(props.children ?? "").includes(label)) return props.onClick;
  return clickOf(props.children, label);
}

describe("the sign-in card forgets an issued password once the judge has left it (AGENTS.md, 'The sign-in card forgets an issued or typed password when it is hidden or left')", () => {
  it("control: a judge who stays sees the issued password", async () => {
    const { SignInCard } = await import("../src/app/signin/SignInCard");
    hooks.slots = [];
    hooks.at = 0;
    hooks.effects = [];
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ email: "judge-abc123@demo.pawket.app", password: "Zq3-sentinel-password-7Kq" }), { status: 200, headers: { "content-type": "application/json" } }));
    const first = SignInCard();
    hooks.effects.map((e) => e());
    await (clickOf(first, "Try a demo account")!() as Promise<void>);
    hooks.at = 0;
    expect(renderToStaticMarkup(SignInCard() as ReturnType<typeof createElement>)).toContain("Zq3-sentinel-password-7Kq");
  });

  it("an answer that arrives after the page was hidden is not kept for Back", async () => {
    const PASSWORD = "Zq3-sentinel-password-7Kq";
    const { SignInCard } = await import("../src/app/signin/SignInCard");
    hooks.slots = [];
    hooks.at = 0;
    hooks.effects = [];
    const listeners: Record<string, (e?: unknown) => void> = {};
    vi.stubGlobal("window", { addEventListener: (n: string, f: () => void) => { listeners[n] = f; }, removeEventListener: () => {} });
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>((r) => { answer = r; }));

    const first = SignInCard();
    const cleanups = hooks.effects.map((e) => e());
    const ask = clickOf(first, "Try a demo account");
    expect(ask).toBeTypeOf("function");
    const pending = ask!() as Promise<void>;

    // the judge leaves before the answer comes (Next hides the page and keeps its state for Back): effects are cleaned up
    for (const c of cleanups) if (typeof c === "function") c();
    answer(new Response(JSON.stringify({ email: "judge-abc123@demo.pawket.app", password: PASSWORD }), { status: 200, headers: { "content-type": "application/json" } }));
    await pending;

    // what the kept page shows if the judge comes back
    hooks.at = 0;
    const again = SignInCard();
    expect(renderToStaticMarkup(again as ReturnType<typeof createElement>)).not.toContain(PASSWORD);
  });
});

describe("a signed-in page never names a made-up person (win condition: an identity other than the confirmed account)", () => {
  it("the new-invoice preview does not say the judge's invoice is from Ada Okafor", async () => {
    const { NewInvoice } = await import("../src/app/invoices/new/NewInvoice");
    hooks.slots = [];
    hooks.at = 0;
    hooks.effects = [];
    const html = renderToStaticMarkup(createElement(NewInvoice));
    expect(html).toContain("Invoice from");
    expect(html).not.toContain("Ada Okafor");
  });
});
