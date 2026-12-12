// Adversary round 18 on the sign-in journey (spec: src/lib/demo/AGENTS.md, "Every answer is plain English that is true
// for the person's situation", and the brief's goal: "a message, label or promise that is untrue for the person's
// situation (about ... what Pawket or its program can do ...)"). What makes some promises untrue is
// programs/pockets/README.md, "Trust model": the devnet pockets program is upgradeable by Pawket's deploy wallet, so
// "whoever holds it could replace this code with code that moves money or ignores locks" until it is locked.
// The screens are rendered as they are (react-dom/server) with the same tiny hook harness as adversary-signin-r15.test.ts
// (there is no DOM here).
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
    useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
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

const WALLET = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
vi.mock("@/lib/services/account", () => ({
  useSessionUser: () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }),
  signOut: async () => {},
  createWallet: async () => ({ ok: true, address: WALLET }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  hooks.slots.length = 0;
});

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

/** An unconditional promise that only the person can move their money, or that Pawket never holds it. Not the keys:
 *  Pawket really holds none, and says only that. */
const UNCONDITIONAL = /never holds? your money|can never move|only you can( move)?[.:]?(\s|$)|only you control/i;

/** SetupFlow's own hooks are its first five useState slots; what a step's child components keep is thrown away. */
const OWN_SLOTS = 5;
type Node = { type?: { name?: string } | string | ((p: unknown) => unknown); props?: Record<string, unknown> };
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

/** The whole screen a person in Nigeria reads on the "Your wallet" step once the wallet is made. */
async function walletStepScreen(): Promise<string> {
  const { SetupFlow } = await import("../src/app/setup/SetupFlow");
  const { COUNTRIES } = await import("../src/lib/mock");
  const Flow = SetupFlow as unknown as () => unknown;
  vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
  (find(render(Flow), named("Overview"))!.props!.onStart as () => void)();
  (find(render(Flow), named("CountryContent"))!.props!.onChange as (c: unknown) => void)(COUNTRIES.find((c) => c.code === "NG")!);
  const next = () => (find(render(Flow), button("Next"))!.props!.onClick as () => void)();
  next();
  next();
  await tick();
  hooks.at = 0;
  hooks.slots.length = OWN_SLOTS;
  return text(renderToStaticMarkup(createElement(SetupFlow)));
}

describe("what Pawket says it can and cannot do matches the trust model (README: the devnet pockets program is upgradeable by Pawket's deploy wallet; brief: 'a promise untrue about what Pawket or its program can do')", () => {
  it("control: the wallet step's own note discloses that the team can still update the pockets program", async () => {
    const screen = await walletStepScreen();
    expect(screen).toContain("Your wallet");
    expect(screen).toContain("its team can still update its pockets program");
  });

  it("the wallet step does not also tell the person 'Only you control it' next to that disclosure", async () => {
    const screen = await walletStepScreen();
    expect(screen, "the step's own line contradicts the note under it").not.toMatch(/only you control/i);
  });

  it("the sign-in card does not say Pawket never holds the person's money, or that only they can move it", async () => {
    hooks.slots.length = 0;
    hooks.at = 0;
    const { SignInCard } = await import("../src/app/signin/SignInCard");
    const card = text(renderToStaticMarkup(createElement(SignInCard)));
    // control: this is the real card
    expect(card).toContain("Continue with Google");
    expect(card, "an unconditional non-custody promise on the sign-in card").not.toMatch(UNCONDITIONAL);
  });
});
