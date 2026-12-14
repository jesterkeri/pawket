// Adversary round 12 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in" and
// "Every answer is plain English that is true for the person's situation"; the brief's goal: setup "that stores something
// on the account or the chain other than what the screen says"). Each test quotes the rule it holds the code to.
// The same tiny hook harness as adversary-signin-r7.test.ts (there is no DOM here).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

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

// The account service, as setup sees it: what it was asked to store is what the account then holds.
const WALLET = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const service = vi.hoisted(() => ({ made: [] as { country: string; currency: string; fundingOrder: string[] }[] }));
vi.mock("@/lib/services/account", () => ({
  useSessionUser: () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }),
  signOut: async () => {},
  createWallet: async (p: { country: string; currency: string; fundingOrder: string[] }) => {
    service.made.push(p);
    return { ok: true, address: WALLET };
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  service.made = [];
  pushed.length = 0;
  hooks.slots.length = 0; // each test starts a new SetupFlow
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

describe("the step list is not a way around storing what the person chose (AGENTS.md: 'Every answer is plain English that is true for the person's situation'; goal: 'stores something on the account or the chain other than what the screen says')", () => {
  async function setUpAndGoBack() {
    const { SetupFlow } = await import("../src/app/setup/SetupFlow");
    const { COUNTRIES } = await import("../src/lib/mock");
    const Flow = SetupFlow as unknown as () => unknown;
    vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
    const click = (label: string) => {
      const b = find(render(Flow), button(label));
      expect(b, `a "${label}" button`).not.toBeNull();
      if (b!.props!.disabled) return;
      return (b!.props!.onClick as () => unknown)();
    };
    // the person starts, lives in Nigeria, accepts the default order, and the wallet is made (done: all three steps)
    (find(render(Flow), named("Overview"))!.props!.onStart as () => void)();
    (find(render(Flow), named("CountryContent"))!.props!.onChange as (c: unknown) => void)(COUNTRIES.find((c) => c.code === "NG")!);
    click("Next");
    click("Next");
    await tick();
    // control: the wallet step finished for Nigeria, and only once
    expect(service.made.map((m) => m.country)).toEqual(["NG"]);
    // "Back" is always there (see adversary-signin-r6): back to the order step
    click("Back");
    return { SetupFlow, Flow, COUNTRIES, click };
  }
  /** The desktop step list in the hero: "Your wallet" is reachable because every earlier step is done. */
  const jumpTo = (Flow: () => unknown, i: number) => {
    const hero = find(render(Flow), named("StepHero"));
    expect(hero, "the step hero").not.toBeNull();
    (hero!.props!.onJump as (i: number) => void)(i);
  };

  it("choosing another country on the first step and jumping to the wallet step from the list does not leave the person to go Home on the old country", async () => {
    const { SetupFlow, Flow, COUNTRIES, click } = await setUpAndGoBack();
    const uk = COUNTRIES.find((c) => c.code === "GB")!;
    click("Back"); // to the country step
    (find(render(Flow), named("CountryContent"))!.props!.onChange as (c: unknown) => void)(uk);

    // the person does not press Next twice (which runs setup again, see r6); they use the step list
    jumpTo(Flow, 2);
    await tick(); // a fix that makes setup run again on arrival has time to store the new country

    const goHome = find(render(Flow), button("Go to Home"));
    if (goHome && !goHome.props!.disabled) (goHome.props!.onClick as () => void)();
    const lastStored = service.made.at(-1)!.country;
    // going Home on a Nigeria account while the person chose the United Kingdom is the defect
    expect({ wentHome: pushed.includes("/home"), lastStored }).not.toEqual({ wentHome: true, lastStored: "NG" });

    // and the wallet step must not say amounts are in a currency the account does not hold
    hooks.at = 0;
    hooks.slots.length = OWN_SLOTS;
    const html = renderToStaticMarkup(createElement(SetupFlow));
    expect({ claimsUk: html.includes(`Amounts in ${uk.plural}`), lastStored }).not.toEqual({ claimsUk: true, lastStored: "NG" });
  });

  it("choosing another pocket order and jumping to the wallet step from the list does not leave the person to go Home on the old order", async () => {
    const { Flow, click } = await setUpAndGoBack();
    // the person is on the order step: they reverse the order
    const order = find(render(Flow), named("OrderContent"));
    expect(order, "the order step").not.toBeNull();
    const chosen = [...(order!.props!.order as string[])].reverse();
    const oldOrder = service.made[0]!.fundingOrder;
    expect(chosen, "control: the person chose a different order").not.toEqual(oldOrder);
    (order!.props!.onChange as (o: string[]) => void)(chosen);
    expect(find(render(Flow), named("OrderContent"))!.props!.order, "control: the order step holds their choice").toEqual(chosen);

    jumpTo(Flow, 2);
    await tick();

    const goHome = find(render(Flow), button("Go to Home"));
    if (goHome && !goHome.props!.disabled) (goHome.props!.onClick as () => void)();
    void click;
    const lastStored = service.made.at(-1)!.fundingOrder;
    // going Home with the old order stored while the person chose another one is the defect
    expect({ wentHome: pushed.includes("/home"), lastStored }).not.toEqual({ wentHome: true, lastStored: oldOrder });
  });
});
