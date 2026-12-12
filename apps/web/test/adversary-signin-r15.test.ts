// Adversary round 15 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "Every answer is plain
// English that is true for the person's situation"; the brief's goal: "a message that is untrue for the person's
// situation"). Each test quotes the rule it holds the code to.
// The same tiny hook harness as adversary-signin-r12.test.ts (there is no DOM here).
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

vi.mock("@/lib/services/account/actions", () => ({
  loadAccount: async () => ({ ok: true, data: { address: WALLET, profile: null } }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  hooks.slots.length = 0; // each test starts a new SetupFlow
});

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

/** The setup flow after the wallet is made: the person is on the "Your wallet" step and its WalletContent is returned. */
async function onWalletStep() {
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
  const content = find(render(Flow), named("WalletContent"));
  expect(content, "the wallet step").not.toBeNull();
  // WalletContent keeps one piece of state (whether it just copied); it sits after SetupFlow's own slots
  const draw = () => {
    hooks.at = OWN_SLOTS;
    return (content!.type as (p: unknown) => unknown)(content!.props);
  };
  return { draw };
}

describe("the wallet step's Copy button says Copied only when the address was copied (AGENTS.md: 'Every answer is plain English that is true for the person's situation')", () => {
  it("control: a clipboard that accepts the address gives 'Copied'", async () => {
    const { draw } = await onWalletStep();
    const copied: string[] = [];
    vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => void copied.push(t) } });
    (find(draw(), button("Copy"))!.props!.onClick as () => void)();
    await tick();
    expect(copied).toEqual([WALLET]);
    expect(JSON.stringify(find(draw(), (n) => typeof n.props?.onClick === "function" && JSON.stringify(n.props.children ?? "").includes("Cop"))!.props!.children)).toContain("Copied");
  });

  it("a clipboard the browser refuses to write (permission denied) does not leave the button saying 'Copied'", async () => {
    const { draw } = await onWalletStep();
    const refused = Promise.reject(new DOMException("Write permission denied.", "NotAllowedError"));
    refused.catch(() => {}); // the test handles the rejection, so only the button's label is judged
    vi.stubGlobal("navigator", { clipboard: { writeText: () => refused } });
    (find(draw(), button("Copy"))!.props!.onClick as () => void)();
    await tick();
    const label = JSON.stringify(find(draw(), (n) => typeof n.props?.onClick === "function" && JSON.stringify(n.props.children ?? "").includes("Cop"))!.props!.children);
    // saying Copied while nothing was copied is the defect: the person pastes an old or empty clipboard
    expect(label).not.toContain("Copied");
  });

  it("a browser with no clipboard (an address that is not https) does not leave the button saying 'Copied'", async () => {
    const { draw } = await onWalletStep();
    vi.stubGlobal("navigator", {});
    (find(draw(), button("Copy"))!.props!.onClick as () => void)();
    await tick();
    const label = JSON.stringify(find(draw(), (n) => typeof n.props?.onClick === "function" && JSON.stringify(n.props.children ?? "").includes("Cop"))!.props!.children);
    expect(label).not.toContain("Copied");
  });
});

describe("the Receive sheet's Copy address button says Copied only when the address was copied (same rule)", () => {
  async function openSheet() {
    const { ReceiveSheet } = await import("../src/components/receive/ReceiveSheet");
    vi.stubGlobal("window", { location: { hash: "#receive", pathname: "/home", search: "" }, addEventListener: () => {}, removeEventListener: () => {}, history: { replaceState: () => {} } });
    const draw = () => {
      hooks.at = 0;
      hooks.effects = [];
      return (ReceiveSheet as unknown as () => unknown)();
    };
    draw();
    for (const run of hooks.effects) run(); // a #receive link opens it on arrival
    draw();
    for (const run of hooks.effects) run(); // opening reads the account's wallet
    await tick();
    return draw;
  }

  it("a clipboard the browser refuses to write does not leave the button saying 'Copied'", async () => {
    const draw = await openSheet();
    const refused = Promise.reject(new DOMException("Write permission denied.", "NotAllowedError"));
    refused.catch(() => {});
    vi.stubGlobal("navigator", { clipboard: { writeText: () => refused } });
    const copy = find(draw(), button("Copy address"));
    expect(copy, "a Copy address button for the account's wallet").not.toBeNull();
    (copy!.props!.onClick as () => void)();
    await tick();
    expect(JSON.stringify(find(draw(), (n) => typeof n.props?.onClick === "function" && JSON.stringify(n.props.children ?? "").includes("Cop"))!.props!.children)).not.toContain("Copied");
  });
});
