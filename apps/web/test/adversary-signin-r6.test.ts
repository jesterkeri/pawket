// Adversary round 6 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in" and
// "Every answer is plain English that is true for the person's situation"). Each test quotes the rule it holds the code to.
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
  usePathname: () => "/setup",
}));

// The account service, as setup sees it: what it was asked to store is what the account then holds.
const WALLET = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const service = vi.hoisted(() => ({ made: [] as { country: string; currency: string; fundingOrder: string[] }[] }));
vi.mock("@/lib/services/account", () => ({
  useSessionUser: () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }),
  signOut: async () => {},
  createWallet: async (p: { country: string; currency: string; fundingOrder: string[] }) => {
    service.made.push(p);
    return { ok: true, address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin" };
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  service.made = [];
});

/** SetupFlow's own hooks are its first five useState slots; what a step's child components keep is thrown away. */
const OWN_SLOTS = 5;
type Node = { type?: { name?: string } | string; props?: Record<string, unknown> };

function render(Flow: () => unknown): unknown {
  hooks.at = 0;
  hooks.slots.length = Math.min(hooks.slots.length, OWN_SLOTS);
  hooks.effects = [];
  return Flow();
}

function find(node: unknown, pred: (n: Node) => boolean): Node | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, pred);
      if (f) return f;
    }
    return null;
  }
  if (!node || typeof node !== "object") return null;
  const n = node as Node;
  if (n.props && pred(n)) return n;
  return n.props ? find(n.props.children, pred) : null;
}
const named = (name: string) => (n: Node) => typeof n.type === "function" && n.type.name === name;
const button = (label: string) => (n: Node) => typeof n.props?.onClick === "function" && JSON.stringify(n.props.children ?? "").includes(label);
const tick = () => new Promise((r) => setTimeout(r, 20));

describe("setup does not tell a person amounts are in a currency their account does not hold (AGENTS.md: 'Every answer is plain English that is true for the person's situation'; 'every signed-in page that ... shows the confirmed account')", () => {
  it("going back after the wallet is made and choosing another country is stored, or is not claimed", async () => {
    const { SetupFlow } = await import("../src/app/setup/SetupFlow");
    const { COUNTRIES } = await import("../src/lib/mock");
    const nigeria = COUNTRIES.find((c) => c.code === "NG")!;
    const uk = COUNTRIES.find((c) => c.code === "GB")!;
    const Flow = SetupFlow as unknown as () => unknown;
    vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
    const click = (label: string) => {
      const b = find(render(Flow), button(label));
      expect(b, `a "${label}" button`).not.toBeNull();
      return (b!.props!.onClick as () => unknown)();
    };

    // the person starts, lives in Nigeria, accepts the default order, and the wallet is made
    (find(render(Flow), named("Overview"))!.props!.onStart as () => void)();
    (find(render(Flow), named("CountryContent"))!.props!.onChange as (c: unknown) => void)(nigeria);
    click("Next");
    click("Next");
    await tick();
    // control: the wallet step finished for Nigeria
    expect(service.made).toHaveLength(1);
    expect(service.made[0]!.country).toBe("NG");
    hooks.at = 0;
    hooks.slots.length = OWN_SLOTS;
    expect(renderToStaticMarkup(createElement(SetupFlow))).toContain(WALLET.slice(0, 4));

    // they go back (Back is always there), change their mind to the United Kingdom, and walk forward again
    click("Back");
    click("Back");
    (find(render(Flow), named("CountryContent"))!.props!.onChange as (c: unknown) => void)(uk);
    click("Next");
    click("Next");
    await tick();

    hooks.at = 0;
    hooks.slots.length = OWN_SLOTS;
    const html = renderToStaticMarkup(createElement(SetupFlow));
    const claimsUk = html.includes(`Amounts in ${uk.plural}`);
    const lastStored = service.made.at(-1)!.country;
    // what the screen says about the account must be what was stored for it
    expect({ claimsUk, lastStored }).not.toEqual({ claimsUk: true, lastStored: "NG" });
  });
});
