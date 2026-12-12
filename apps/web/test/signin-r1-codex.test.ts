// Codex sign-in round 1: conformance tests for its shared-browser and Receive findings (the setup binding is in
// services-account.test.ts). No DOM here: React's hooks are replaced by a tiny harness, and window and document by
// stand-ins that keep the listeners the component adds.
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
      return [hooks.slots[i], () => {}];
    },
    useEffect: (fn: () => unknown) => {
      hooks.effects.push(fn);
    },
    useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
  };
});
const ids = vi.hoisted(() => ({ next: [] as (string | null)[] }));
vi.mock("@/lib/services/account/actions", () => ({
  accountId: async () => ({ id: ids.next.shift() ?? null }),
  loadAccount: async () => ({ ok: true, data: { address: null, profile: null } }),
}));
const auth = vi.hoisted(() => ({ cb: null as ((event: string) => void) | null }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { onAuthStateChange: (cb: (event: string) => void) => ((auth.cb = cb), { data: { subscription: { unsubscribe: () => {} } } }) } }),
}));

// the sheet's frame needs a real page; its content is what is checked
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({ title, children }: { title: string; children: unknown }) => createElement("section", null, createElement("h2", null, title), children as never),
}));
vi.mock("@/components/ui/QR", () => ({ QR: ({ value }: { value: string }) => createElement("img", { "data-value": value }) }));

import { AccountWatch } from "../src/components/shell/AccountWatch";
import { ReceiveSheet } from "../src/components/receive/ReceiveSheet";

afterEach(() => {
  vi.unstubAllGlobals();
  hooks.slots.length = 0;
  hooks.effects.length = 0;
  ids.next = [];
  auth.cb = null;
});

/** Runs AccountWatch's effect against stand-in window and document; returns their listeners and the reload count. */
function mount(first: string | null) {
  const on: Record<string, (e?: unknown) => void> = {};
  const reload = vi.fn();
  const style: Record<string, string> = {};
  const doc = { visibilityState: "visible", documentElement: { style }, addEventListener: (t: string, f: () => void) => (on[`doc:${t}`] = f), removeEventListener: () => {} };
  vi.stubGlobal("window", { addEventListener: (t: string, f: () => void) => (on[t] = f), removeEventListener: () => {}, location: { reload } });
  vi.stubGlobal("document", doc);
  ids.next = [first];
  hooks.at = 0;
  AccountWatch();
  for (const e of hooks.effects) e();
  return { on, reload, style, doc };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("A shared-browser sign-out and account change never restores the previous email or Receive address", () => {
  it("a page restored from the back/forward cache is hidden as it left and reloaded as it returns", async () => {
    const m = mount("u1");
    await settle();
    m.on.pagehide!({ persisted: true });
    expect(m.style.visibility).toBe("hidden");
    m.on.pageshow!({ persisted: true });
    expect(m.reload).toHaveBeenCalledTimes(1);
  });
  it("returning to the tab after another account signed in reloads the page; the same account does not", async () => {
    const m = mount("u1");
    await settle();
    ids.next = ["u1"];
    m.on["doc:visibilitychange"]!();
    await settle();
    expect(m.reload).not.toHaveBeenCalled();
    ids.next = ["u2"];
    m.on.focus!();
    await settle();
    expect(m.reload).toHaveBeenCalledTimes(1);
  });
  it("a sign-out in this browser reloads the page, which then meets the sign-in gate", async () => {
    const m = mount("u1");
    await settle();
    ids.next = [null];
    auth.cb!("SIGNED_OUT");
    await settle();
    expect(m.reload).toHaveBeenCalledTimes(1);
  });
});

describe("Receive identifies the QR's devnet test-dollar mint and gives no Circle transfer instructions for it", () => {
  it("names test dollars on devnet, asks for the test-dollar mint, and says nothing of USDC by CCTP", () => {
    vi.stubGlobal("navigator", {});
    const address = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
    hooks.slots.push(true, false, { state: "ready", address });
    hooks.at = 0;
    const html = renderToStaticMarkup(createElement(ReceiveSheet));
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toMatch(/test dollars/i);
    expect(text).toMatch(/devnet/i);
    expect(text).not.toMatch(/CCTP|Circle/);
    expect(text).not.toMatch(/Receive USDC|as USDC/);
    expect(html).toContain("spl-token=7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z");
  });
});
