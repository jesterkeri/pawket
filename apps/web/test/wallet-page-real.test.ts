// Codex wallet r1: "The normal wallet route shows only the active wallet's holdings, statuses and reasons." The page's
// load effect is run with React's hooks replaced by a tiny harness (no DOM here).
import { afterEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, effects: [] as (() => unknown)[] }));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  return {
    ...real,
    useState: (init: unknown) => {
      const i = hooks.at++;
      if (!(i in hooks.slots)) hooks.slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
      return [hooks.slots[i], (v: unknown) => (hooks.slots[i] = v)];
    },
    useEffect: (fn: () => unknown) => {
      hooks.effects.push(fn);
    },
  };
});
const q = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(q.search), useRouter: () => ({ push: () => {} }) }));
const calls = vi.hoisted(() => ({ real: 0, sample: 0 }));
const unhidden = vi.hoisted(() => [] as string[][]);
vi.mock("@/lib/services/wallet", () => ({
  getWallet: async () => (calls.real++, { address: "A", currency: "NGN", rate: 1, checkedAt: "", tokens: [] }),
  hideToken: async (id: string) => ({ ok: true, id }),
  unhideTokens: async (ids: string[]) => (unhidden.push(ids), { ok: true, ids }),
}));
vi.mock("@/lib/mock", async (orig) => {
  const real = await orig<typeof import("../src/lib/mock")>();
  return { ...real, getWallet: async (o: unknown) => (calls.sample++, real.getWallet(o as never)) };
});

import { WalletPanel } from "../src/app/wallet/WalletView";

afterEach(() => {
  hooks.slots.length = 0;
  hooks.effects.length = 0;
  calls.real = calls.sample = 0;
});
const load = () => {
  hooks.at = 0;
  WalletPanel();
  for (const e of hooks.effects) e();
};

describe("The normal wallet route shows only the active wallet's holdings, statuses and reasons", () => {
  it("/wallet checks the signed-in account's real wallet, never the sample", () => {
    q.search = "";
    load();
    expect(calls).toEqual({ real: 1, sample: 0 });
  });
  it("sample data only on an explicit preview link", () => {
    q.search = "state=ready";
    load();
    expect(calls).toEqual({ real: 0, sample: 1 });
  });
});

describe("Show them again un-hides for good", () => {
  it("the tokens hidden on the page are un-hidden in the account, not only on screen", async () => {
    q.search = "";
    hooks.at = 0;
    hooks.slots[1] = { address: "A", currency: "NGN", rate: 1, checkedAt: "", tokens: [] }; // data
    hooks.slots[3] = ["m1", "m2"]; // hidden on this page
    const tree = WalletPanel();
    const find = (n: unknown): { onClick: () => Promise<void> } | null => {
      if (!n || typeof n !== "object") return null;
      if (Array.isArray(n)) return n.map(find).find(Boolean) ?? null;
      const props = (n as { props?: Record<string, unknown> }).props;
      if (!props) return null;
      const text = JSON.stringify(props.children ?? "");
      if ((n as { type?: unknown }).type === "button" && text.includes("Show them again")) return props as never;
      return Object.values(props).map(find).find(Boolean) ?? null;
    };
    const button = find(tree);
    expect(button, "the Show them again button").not.toBeNull();
    await button!.onClick();
    expect(unhidden).toEqual([["m1", "m2"]]);
  });
});
