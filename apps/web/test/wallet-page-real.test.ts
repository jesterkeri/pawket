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
vi.mock("@/lib/services/wallet", () => ({
  getWallet: async () => (calls.real++, { address: "A", currency: "NGN", rate: 1, checkedAt: "", tokens: [] }),
  hideToken: async (id: string) => ({ ok: true, id }),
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
