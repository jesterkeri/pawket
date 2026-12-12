// Adversary round 7 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in" and
// "Every answer is plain English that is true for the person's situation"). Each test quotes the rule it holds the code to.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// The same tiny hook harness as adversary-signin-r6.test.ts (there is no DOM here).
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
const pushed = vi.hoisted(() => [] as string[]);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (p: string) => pushed.push(p), replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/setup",
}));

// The account service, as setup sees it: the first wallet step is slow (the passkey prompt, the chain), later ones are quick.
const service = vi.hoisted(() => ({ made: [] as { country: string; currency: string; fundingOrder: string[] }[], release: [] as (() => void)[] }));
vi.mock("@/lib/services/account", () => ({
  useSessionUser: () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }),
  signOut: async () => {},
  createWallet: async (p: { country: string; currency: string; fundingOrder: string[] }) => {
    service.made.push(p);
    if (service.made.length === 1) await new Promise<void>((r) => service.release.push(r));
    return { ok: true, address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin" };
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  service.made = [];
  service.release = [];
  pushed.length = 0;
});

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

describe("setup does not let a person go Home on choices that were never stored (AGENTS.md: 'Every answer is plain English that is true for the person's situation'; 'a code comment that claims more than the code does')", () => {
  it("changing the country while the wallet step is still running is stored, or the person cannot go Home with the old one", async () => {
    const { SetupFlow } = await import("../src/app/setup/SetupFlow");
    const { COUNTRIES } = await import("../src/lib/mock");
    const nigeria = COUNTRIES.find((c) => c.code === "NG")!;
    const uk = COUNTRIES.find((c) => c.code === "GB")!;
    const Flow = SetupFlow as unknown as () => unknown;
    vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
    const click = (label: string) => {
      const b = find(render(Flow), button(label));
      expect(b, `a "${label}" button`).not.toBeNull();
      if (b!.props!.disabled) return; // a disabled button cannot be pressed
      return (b!.props!.onClick as () => unknown)();
    };

    (find(render(Flow), named("Overview"))!.props!.onStart as () => void)();
    (find(render(Flow), named("CountryContent"))!.props!.onChange as (c: unknown) => void)(nigeria);
    click("Next");
    click("Next"); // the wallet step starts for Nigeria and is slow
    await tick();
    expect(service.made.map((m) => m.country)).toEqual(["NG"]);

    // while it is running the person goes back, changes to the United Kingdom, and walks forward again
    click("Back");
    click("Back");
    // (a fix that keeps the person from going back while the wallet is being made ends the attack here)
    const picker = find(render(Flow), named("CountryContent"));
    if (picker) {
      (picker.props!.onChange as (c: unknown) => void)(uk);
      click("Next");
      click("Next");
      await tick();
    }

    // the first step now finishes, for Nigeria
    service.release.forEach((r) => r());
    await tick();
    await tick();

    // the person is on the wallet step: can they go Home, and what is stored?
    const goHome = find(render(Flow), button("Go to Home"));
    const canGoHome = goHome ? !goHome.props!.disabled : false;
    if (canGoHome) (goHome!.props!.onClick as () => void)();
    const lastStored = service.made.at(-1)!.country;
    // going Home on a Nigeria account while the person chose the United Kingdom is the defect
    // CHANGED (r7 fix): only when the person could change to the United Kingdom; with Back off while the wallet is made,
    // as the comment above says, the attack ends and Nigeria is what they chose
    if (picker) expect({ wentHome: pushed.includes("/home"), lastStored }).not.toEqual({ wentHome: true, lastStored: "NG" });
    // and the screen must not say amounts are in a currency the account does not hold
    hooks.at = 0;
    hooks.slots.length = OWN_SLOTS;
    const html = renderToStaticMarkup(createElement(SetupFlow));
    expect({ claimsUk: html.includes(`Amounts in ${uk.plural}`), lastStored }).not.toEqual({ claimsUk: true, lastStored: "NG" });
  });
});
