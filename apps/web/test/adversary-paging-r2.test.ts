// Adversary round 2 on Activity "See more" (diff 2d35dae..bbceec7).
// Spec: "An answer that belongs to an earlier load (another month, a retry) is never mixed into the current one." and
// "A failed read says so in plain English and can be tried again". The view is rendered with the same tiny hook harness
// as adversary-paging-r1.test.ts, plus a Button stand-in that keeps the click handlers so a press can be simulated.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Transaction } from "../src/lib/mock";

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
const env = vi.hoisted(() => ({
  month: null as string | null,
  presses: [] as { label: string; onClick: () => void }[],
  getActivity: (async () => null) as unknown as (month?: string) => Promise<unknown>,
  getMoreActivity: (async () => null) as unknown as (before: string) => Promise<unknown>,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(env.month ? { month: env.month } : {}),
  usePathname: () => "/activity",
}));
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({ open, title, children }: { open: boolean; title?: string; children: unknown }) => (open ? [title, children] : null),
}));
vi.mock("@/components/ui/InfoNote", () => ({ InfoNote: ({ children }: { children: unknown }) => children }));
vi.mock("@/components/ui/Button", () => ({
  Button: ({ children, onClick }: { children: unknown; onClick?: () => void }) => {
    if (onClick) env.presses.push({ label: String(children), onClick });
    return children;
  },
}));
vi.mock("@/lib/services/read", () => ({
  getActivity: (m?: string) => env.getActivity(m),
  getMoreActivity: (b: string) => env.getMoreActivity(b),
  getHome: async () => ({}),
  getSplit: async () => ({}),
  getMe: async () => ({}),
  sortPayment: async () => ({ ok: false, reason: "not used" }),
}));
vi.mock("@/lib/data/activity-tags", () => ({ saveSortedAs: async () => ({ ok: false, reason: "not used" }) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const tick = () => new Promise((r) => setTimeout(r, 30));
const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const row = (id: string, at: string): Transaction => ({
  id,
  at,
  direction: "out",
  counterparty: "Your wallet",
  detail: "Sent from Spend",
  amountUsdc: 1,
  localAtTime: 1,
  rateAtTime: 1,
  rateSource: "CoinGecko",
  txUrl: `https://explorer.solana.com/tx/${id}?cluster=devnet`,
});
const page = (items: Transaction[], next: string | null) => ({
  currency: "USD",
  rate: { usdcToLocal: 1, source: "CoinGecko", at: "" },
  month: { label: "December", inUsdc: 0, inLocal: 0, outUsdc: 0, outLocal: 0, keptUsdc: 0, keptLocal: 0, keptChangePercent: null, lastMonthLabel: "November" },
  items,
  next,
});

/** One render of the panel; the effects it queued are returned so a test decides when (and whether) they run. */
async function paint() {
  const { ActivityPanel } = await import("../src/app/activity/ActivityView");
  hooks.at = 0;
  hooks.effects = [];
  env.presses = [];
  const html = renderToStaticMarkup(createElement(ActivityPanel));
  return { html, effects: [...hooks.effects] };
}
const shownItems = () => (hooks.slots.find((s) => s && typeof s === "object" && "items" in (s as object) && "month" in (s as object)) as { items: Transaction[] } | undefined)?.items.map((t) => t.id);

describe("See more across a change of month (the page stays mounted: ?month= changes, or back/forward)", () => {
  it("never mixes the old month's read-ahead into the new month's rows, even when See more was pressed while the new month loaded", async () => {
    vi.stubGlobal("window", { location: { hash: "", search: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
    hooks.slots = [];
    const newMonth = deferred<unknown>();
    const staleAhead = deferred<unknown>();
    env.month = null;
    env.getActivity = async (m) => (m ? newMonth.promise : page([row("a:0", "2026-12-10T10:00:00Z")], "sigA"));
    env.getMoreActivity = async (before) => (before === "sigA" ? staleAhead.promise : { items: [], next: null });

    // 1. the account's own Activity loads; its next page (older than sigA) is being read ahead, slowly
    const first = await paint();
    for (const e of first.effects) await e();
    await tick();
    expect(shownItems(), "control: first load shown").toEqual(["a:0"]);

    // 2. the address changes to ?month=2026-10: the effect starts a second load, the old rows stay up meanwhile
    env.month = "2026-10";
    const second = await paint();
    for (const e of second.effects) await e();
    await paint();
    // CHANGED (paging r2 fix): the old page's See more is withdrawn as soon as the new month starts loading, so it can no
    // longer be pressed in that window; if it ever is again, pressing it must still not mix rows (the assertion below)
    const press = env.presses.find((p) => p.label === "See more");
    expect(press, "the old page's read-ahead is not offered while the new month loads").toBeUndefined();
    press?.onClick();

    // 3. the new month arrives, then the old month's slow answer
    newMonth.resolve(page([row("m:0", "2026-10-20T10:00:00Z")], "sigM"));
    await tick();
    expect(shownItems(), "control: the new month replaced the old rows").toEqual(["m:0"]);
    staleAhead.resolve({ items: [row("old:1", "2026-11-02T10:00:00Z")], next: null });
    await tick();

    expect(shownItems(), "a row read for the earlier load must not appear in the current one").toEqual(["m:0"]);
  });
});

describe("a See more whose read fails because the request itself failed", () => {
  it("says it in plain English, not with the browser's own error text", async () => {
    vi.stubGlobal("window", { location: { hash: "", search: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
    hooks.slots = [];
    env.month = null;
    env.getActivity = async () => page([row("a:0", "2026-12-10T10:00:00Z")], "sigA");
    // the server action call fails on the wire (offline, dropped connection): fetch throws this, not a result
    env.getMoreActivity = async () => {
      throw new TypeError("Failed to fetch");
    };
    const first = await paint();
    for (const e of first.effects) await e();
    await tick();
    await paint();
    env.presses.find((p) => p.label === "See more")!.onClick();
    await tick();
    const { html } = await paint();
    expect(html, "control: the failure is shown with a Try again").toContain("Try again");
    expect(html).not.toContain("Failed to fetch");
  });
});
