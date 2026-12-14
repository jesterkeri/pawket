// Adversary round 1 on Activity paging and Home's six months (diff 2d35dae..83453a8).
// Spec: "See more" shows the next 20 older transactions; "When history is exhausted the button goes away"; a first load
// reads "at least 20 transactions". Fixtures: a fake chain reader (same shape as activity-paging.test.ts) and the repo's
// own buildActivity; the view is rendered with the same tiny hook harness as adversary-screens-r5.test.ts.
import { Keypair } from "@solana/web3.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildActivity, type Context } from "../src/lib/services/read/build";
import { readHistoryPage, type ChainReader } from "../src/lib/services/read/chain";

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
  usePathname: () => "/activity",
}));
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({ open, title, children }: { open: boolean; title?: string; children: unknown }) => (open ? [title, children] : null),
}));
vi.mock("@/components/ui/InfoNote", () => ({ InfoNote: ({ children }: { children: unknown }) => children }));
const feed = vi.hoisted(() => ({ page: null as unknown }));
vi.mock("@/lib/services/read", () => ({
  getActivity: async () => feed.page,
  getMoreActivity: async () => ({ items: [], next: null }),
  getHome: async () => ({}),
  getSplit: async () => ({}),
  getMe: async () => ({}),
  sortPayment: async () => ({ ok: false, reason: "not used" }),
}));
vi.mock("@/lib/data/activity-tags", () => ({ saveSortedAs: async () => ({ ok: false, reason: "not used" }) }));

const KEY = Keypair.generate().publicKey;
const T = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/** n signatures, newest first, one a day back from `from`; none of them holds a row (getTransaction gives nothing). */
function chain(n: number, from = "2026-12-12T10:00:00Z") {
  const all = Array.from({ length: n }, (_, i) => ({ signature: `s${i}`, err: null, blockTime: T(from) - i * 86400 }));
  const reader = {
    getSignaturesForAddress: async (_k: unknown, o: { limit: number; before?: string }) => {
      const start = o.before ? all.findIndex((s) => s.signature === o.before) + 1 : 0;
      return all.slice(start, start + o.limit);
    },
    // CHANGED (paging r3 fix): a transaction with no rows is one with no events; null now means the node has not caught up
    // (asked again, then a plain error), so it no longer stands for "nothing to show"
    getTransaction: async () => ({ blockTime: null, transaction: { message: { getAccountKeys: () => ({ keySegments: () => [[]] }) } }, meta: { err: null, loadedAddresses: undefined, innerInstructions: [] } }),
  } as unknown as ChainReader;
  return reader;
}

const base = (over: Partial<Context>): Context => ({
  now: new Date("2026-12-12T10:00:00Z"),
  user: { name: null, email: "", createdAt: null },
  stored: null,
  wallet: null,
  pockets: null,
  history: [],
  tags: [],
  invoices: [],
  openInvoices: new Map(),
  rate: { usdcToLocal: 1, source: "CoinGecko", at: "" },
  rateAt: () => null,
  ...over,
});

async function render(): Promise<string> {
  hooks.slots = [];
  hooks.at = 0;
  hooks.effects = [];
  const { ActivityPanel } = await import("../src/app/activity/ActivityView");
  renderToStaticMarkup(createElement(ActivityPanel));
  vi.stubGlobal("window", { location: { hash: "", search: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
  for (const e of hooks.effects) await e();
  await new Promise((r) => setTimeout(r, 100));
  hooks.at = 0;
  hooks.effects = [];
  return renderToStaticMarkup(createElement(ActivityPanel));
}

describe("a first page whose newest transactions hold no money rows (invoices opened, split changed: events Activity does not show)", () => {
  it("still offers See more while older history exists, instead of 'Nothing yet'", async () => {
    // 60 transactions; the newest 20 are not payments, so the first page has no rows but history goes on
    const page = await readHistoryPage(chain(60), KEY, { since: T("2026-12-01T00:00:00Z"), min: 20, cap: 200 });
    expect(page.next, "control: the read says older transactions exist").toBe("s19");
    feed.page = buildActivity(base({ history: page.items, historyNext: page.next }));
    expect((feed.page as { items: unknown[] }).items, "control: no rows in this page").toHaveLength(0);
    const html = await render();
    // CHANGED (paging r1 fix): the screen no longer says "Nothing yet" while older history exists (the defect this test
    // names); it says the newest transactions hold no rows. The page having no rows is checked above.
    expect(html, "no 'Nothing yet' while older history exists").not.toContain("Nothing yet");
    expect(html).toContain("in your newest transactions");
    expect(html, "history is not exhausted, so the button must be there").toContain("See more");
  });
});

describe("the end of history", () => {
  it("says there is nothing older when the page read was the last one, even if it was exactly full", async () => {
    const reader = chain(40);
    const one = await readHistoryPage(reader, KEY, { min: 20, cap: 20 });
    const two = await readHistoryPage(reader, KEY, { before: one.next!, min: 20, cap: 20 });
    // transactions s0..s39 are all there is: nothing is older than s39, so no button should be left for it
    expect(two.next, "the second page ended on the very last transaction").toBeNull();
  });
});
