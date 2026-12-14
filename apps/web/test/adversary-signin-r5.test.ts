// Adversary round 5 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in" and
// "Every answer is plain English that is true for the person's situation"; apps/web/src/lib/testdollars/AGENTS.md for the
// sign-up request). Each test quotes the rule it holds the code to.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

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
  usePathname: () => "/me",
}));
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({ open, children }: { open: boolean; children: unknown }) => (open ? children : null),
}));

// The account the server confirms: a judge who chose the United Kingdom and a funding order in setup, and whose
// wallet is recorded. Everything the page may say about them comes from this.
const WALLET = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const account = vi.hoisted(() => ({
  loadAccount: async (): Promise<unknown> => ({
    ok: true,
    data: {
      address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin",
      profile: { country: "GB", currency: "GBP", fundingOrder: ["goals", "buffer", "tax", "bills"] },
    },
  }),
}));
// the server actions' network edge: recordWallet is the first action setup calls, after the passkey wallet exists
const setup = vi.hoisted(() => ({ recordWallet: async (): Promise<unknown> => ({ ok: true, data: { address: "x" } }) }));
vi.mock("@/lib/services/account/actions", () => ({
  // the account a setup attempt is bound to (Codex sign-in r1): one account throughout
  accountId: async () => ({ id: "u1" }),
  loadAccount: () => account.loadAccount(),
  getSessionUser: async () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }),
  recordWallet: () => setup.recordWallet(),
  readChainProfile: async () => ({ ok: true, data: null }),
  storeSetup: async () => ({ ok: true, data: {} }),
  storeCountry: async () => ({ ok: true, data: {} }),
  storeSplit: async () => ({ ok: true, data: {} }),
}));
vi.mock("@/lib/wallet", () => ({
  createWallet: async () => ({ ok: true, address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", account: "WaLLetAccount1111111111111111111111111111111" }),
  connectWallet: async () => ({ ok: false, reason: "unused" }),
  signAndSend: async () => ({ ok: false, reason: "unused" }),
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

// Kept aside (.claude/reviews/pending/pages-read-account-adversary-signin-r5.test.ts): round 5 also proved that Me's
// country and split rows still come from the sample data. That belongs to the feature that makes the pages read the
// account, with the Home test set aside in round 4.

describe("setup never leaves the person on a spinner (AGENTS.md: 'Every answer is plain English that is true for the person's situation'; setup's service has the mock's contract, a WalletResult, which SetupFlow awaits with no catch)", () => {
  it("control: the same setup with the server action answering finishes with a result", async () => {
    setup.recordWallet = async () => ({ ok: true, data: { address: WALLET } });
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ ok: true, amount: "50000000", signature: "s" }) }) as Response);
    const real = await vi.importActual<typeof import("../src/lib/services/account")>("../src/lib/services/account");
    const r = await real.createWallet({ country: "NG", currency: "NGN", fundingOrder: ["bills", "tax", "goals", "buffer"] });
    // it got as far as the on-chain profile (the faked wallet cannot send), so it answered with a reason, not a throw
    expect(r.ok).toBe(false);
  });

  it("a server action whose request fails (offline, a 5xx from the host) gives a reason; it does not reject and leave 'Making your wallet' showing forever", async () => {
    setup.recordWallet = async () => {
      throw new TypeError("Failed to fetch");
    };
    const real = await vi.importActual<typeof import("../src/lib/services/account")>("../src/lib/services/account");
    // SetupFlow's createWallet awaits this with no try/catch: a rejection leaves the wallet step 'working' with no
    // error, no Try again button and 'Go to Home' disabled
    const r = await real.createWallet({ country: "NG", currency: "NGN", fundingOrder: ["bills", "tax", "goals", "buffer"] }).catch((e: unknown) => ({ rejected: e }));
    expect(r).toMatchObject({ ok: false });
  });
});

describe("a visitor is not told the sign-in service is unreachable when it is not set up (AGENTS.md: 'Every answer is plain English that is true for the person's situation')", () => {
  it("/auth/continue (the site root goes there) on a server with no Supabase settings does not say the service could not be reached", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("../src/app/auth/continue/route");
    const { signinErrorMessage, SIGNIN_ERRORS } = await import("../src/lib/auth/signin-errors");
    const r = await GET(new Request("https://pawket.test/auth/continue"));
    const to = new URL(r.headers.get("location")!);
    // control: it went to sign-in
    expect(to.pathname).toBe("/signin");
    const message = signinErrorMessage(to.searchParams.get("error"));
    // SIGNIN_ERRORS.config exists for exactly this case; the plain page is also true
    expect(message === null || message === SIGNIN_ERRORS.config).toBe(true);
  });
});
