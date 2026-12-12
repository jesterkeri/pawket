// Adversary round 14 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in" and
// "Every answer is plain English that is true for the person's situation"; the brief's goal: setup "that stores something
// on the account or the chain other than what the screen says"). Each test quotes the rule it holds the code to.
// The same tiny hook harness as adversary-signin-r12.test.ts (there is no DOM here).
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

describe("the overview's Start is not a way around storing what the person chose (AGENTS.md: 'Every answer is plain English that is true for the person's situation'; goal: 'stores something on the account or the chain other than what the screen says')", () => {
  it("going back to the overview after the wallet was made, changing the country and pressing Start does not show the new country's amounts over a wallet set up for the old one", async () => {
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
    const pick = (code: string) =>
      (find(render(Flow), named("CountryContent"))!.props!.onChange as (c: unknown) => void)(COUNTRIES.find((c) => c.code === code)!);

    // the person lives in Nigeria, accepts the default order, and the wallet is made (all three steps done)
    (find(render(Flow), named("Overview"))!.props!.onStart as () => void)();
    pick("NG");
    click("Next");
    click("Next");
    await tick();
    expect(service.made.map((m) => m.country), "control: setup ran once, for Nigeria").toEqual(["NG"]);

    // Back to the order step, Back to the country step, choose the United Kingdom, Back to the overview
    click("Back");
    click("Back");
    pick("GB");
    click("Back");
    expect(find(render(Flow), named("Overview")), "control: Back from the first step is the overview").not.toBeNull();

    // Start: every step is done, so it opens the wallet step (not through Next or the step list)
    (find(render(Flow), named("Overview"))!.props!.onStart as () => void)();
    await tick(); // a fix that runs setup on arrival has time to store the new country

    const uk = COUNTRIES.find((c) => c.code === "GB")!;
    const lastStored = service.made.at(-1)!.country;
    hooks.at = 0;
    hooks.slots.length = OWN_SLOTS;
    const html = renderToStaticMarkup(createElement(SetupFlow));
    // "Amounts in pounds" next to a made wallet, while Nigeria is what setup stored, is the defect
    expect({ claimsUk: html.includes(`Amounts in ${uk.plural}`), lastStored }).not.toEqual({ claimsUk: true, lastStored: "NG" });

    // and the person is not parked on a disabled "Go to Home" with no way to run setup again from this step
    const goHome = find(render(Flow), button("Go to Home"));
    const tryAgain = find(render(Flow), button("Try again"));
    expect({ goHomeDisabled: !!goHome?.props?.disabled, canRetry: !!tryAgain, lastStored }).not.toEqual({ goHomeDisabled: true, canRetry: false, lastStored: "NG" });
  });
});

// The wallet SDK is started on first use (src/lib/wallet/index.ts setup(): the import, then the client built from it).
// Here that first start fails (the stand-in's first builtinEmbeddedUi throws, as a chunk that did not load or a browser
// that refused its storage once would), and every start after it works. Everything else of the SDK is a stand-in that
// makes a wallet at once.
const sdk = vi.hoisted(() => ({ starts: 0 }));
vi.mock("@lazorkit/wallet/core", () => {
  return {
    builtinEmbeddedUi: () => {
      if (sdk.starts++ === 0) throw new Error("Failed to fetch dynamically imported module");
      return { progress() {}, chooseWallet: async () => null, reviewTransaction: async () => true, close() {} };
    },
    createLazorkitClient: () => ({
      connect: async () => ({ vaultPda: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", smartWallet: "7Vdix6g1GQo2Yh5mS3pJmEw8iU8s4C6bYb1R5s3d1gH", credentialId: "AAAA" }),
      getState: () => ({ address: null }),
      disconnect: async () => {},
    }),
    errorKind: () => "network",
    describeError: (e: Error) => ({ message: e.message }),
    forgetEmbeddedDevice: () => {},
    forgetStoredKeys: async () => {},
  };
});

describe("a failed first start of the wallet SDK does not make Try again useless (AGENTS.md: 'Every answer is plain English that is true for the person's situation'; goal: setup 'leaves a person with no way forward')", () => {
  it("after the SDK failed to start once, creating the wallet a second time starts it again and works", async () => {
    vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, location: { origin: "https://pawket.example", hostname: "pawket.example" } });
    const { createWallet } = await import("../src/lib/wallet");
    const first = await createWallet();
    expect(first.ok, "control: the first load failed, so the first try failed").toBe(false);
    // "Try again" on the setup page runs the same call again; the connection is back, so the SDK loads now
    const second = await createWallet();
    expect(second.ok ? "ok" : second.reason).toBe("ok");
  });
});
