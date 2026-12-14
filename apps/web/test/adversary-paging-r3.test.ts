// Adversary round 3 on Activity paging and Home's six months (diff 2d35dae..34808fb).
// Fixtures: a fake chain reader with hand-encoded real byte layouts (same encoders as services-read.test.ts) that
// honours `before` and `limit` like getSignaturesForAddress does.
import bs58 from "bs58";
import { Keypair, PublicKey } from "@solana/web3.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Transaction } from "../src/lib/mock";
import { EVENT_IX_TAG, PROGRAM_ID, discriminator, eventAuthorityPda, profilePda, DEVNET_MINT } from "@pawket/pockets-client";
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

const u64 = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};
const u32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));
const event = (name: string, body: Uint8Array) => cat(EVENT_IX_TAG, discriminator(`event:${name}`), body);
// CHANGED (fixture): a PaymentSplit carries six amounts (the total, then bills, tax, goals, buffer, spend); with five the
// event never decoded, so no row could ever show and the test could not tell a dropped payment from none
const paymentSplit = (profile: PublicKey, payer: PublicKey, amount: bigint) =>
  event("PaymentSplit", cat(profile.toBytes(), Uint8Array.from([0]), payer.toBytes(), u64(amount), u64(0n), u64(0n), u64(0n), u64(0n), u64(amount), u32(0)));

const OWNER = Keypair.generate().publicKey;
const PAYER = Keypair.generate().publicKey;
const [PROFILE] = profilePda(OWNER);
const [AUTHORITY] = eventAuthorityPda();
const T = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const sig = (n: number) => bs58.encode(Uint8Array.from({ length: 64 }, (_, i) => (i === 0 ? (n % 250) + 1 : i === 1 ? Math.floor(n / 250) + 1 : 7)));

type Tx = { signature: string; blockTime: number | null; err?: unknown; payments: bigint[] };

/** A chain of transactions, newest first; `lost` signatures answer getTransaction with null the first `lost[sig]` times. */
function chain(txs: Tx[], lost: Record<string, number> = {}) {
  const misses: Record<string, number> = { ...lost };
  const reader = {
    getSignaturesForAddress: async (_k: unknown, o: { limit: number; before?: string }) => {
      const start = o.before ? txs.findIndex((t) => t.signature === o.before) + 1 : 0;
      return txs.slice(start, start + o.limit).map((t) => ({ signature: t.signature, err: t.err ?? null, blockTime: t.blockTime }));
    },
    getTransaction: async (s: string) => {
      if (misses[s] > 0) {
        misses[s]--;
        return null;
      }
      const t = txs.find((x) => x.signature === s)!;
      const keys = [OWNER, PROFILE, PROGRAM_ID, AUTHORITY];
      return {
        blockTime: t.blockTime,
        transaction: { message: { getAccountKeys: () => ({ keySegments: () => [keys] }) } },
        meta: {
          err: null,
          loadedAddresses: undefined,
          innerInstructions: [{ index: 0, instructions: t.payments.map((a) => ({ programIdIndex: 2, accounts: [3], data: bs58.encode(paymentSplit(PROFILE, PAYER, a)) })) }],
        },
      } as never;
    },
  } as unknown as ChainReader;
  return reader;
}

void DEVNET_MINT;

describe("a transaction the node lists but cannot give back (getTransaction answers null: a lagging node)", () => {
  it("is not silently dropped from a page and passed by the cursor", async () => {
    const txs: Tx[] = Array.from({ length: 30 }, (_, i) => ({ signature: sig(i), blockTime: T("2026-12-12T10:00:00Z") - i * 3600, payments: [1_000000n] }));
    // the 3rd newest is listed as a successful transaction, but the first getTransaction for it answers null
    const reader = chain(txs, { [sig(2)]: 1 });
    let items: string[] = [];
    let threw = false;
    try {
      items = (await readHistoryPage(reader, PROFILE, { min: 20, cap: 20 })).items.map((h) => h.signature);
    } catch {
      threw = true; // a read that could not complete says so (and can be tried again): fine
    }
    expect(threw || items.includes(sig(2)), "the listed transaction's payment is neither shown nor reported as unreadable").toBe(true);
  });
});

/* ---------------------------------------------------------------- the view (same hook harness as adversary-paging-r2) */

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
const stubWindow = () => vi.stubGlobal("window", { location: { hash: "", search: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });

/** One render of the panel; the effects it queued run when the test says so. */
async function paint() {
  const { ActivityPanel } = await import("../src/app/activity/ActivityView");
  hooks.at = 0;
  hooks.effects = [];
  env.presses = [];
  const html = renderToStaticMarkup(createElement(ActivityPanel));
  return { html, effects: [...hooks.effects] };
}
/** The address changes (or the page loads): render, run the effects, let answers land, render again. */
async function visit(month: string | null) {
  env.month = month;
  const p = await paint();
  for (const e of p.effects) await e();
  await tick();
  return paint();
}

describe("a load that failed, then another month that loads fine (the page stays mounted: Money tab link, back/forward)", () => {
  it("shows the rows that loaded, not the earlier load's error", async () => {
    stubWindow();
    hooks.slots = [];
    env.getActivity = async (m) => {
      if (!m) throw new Error("We couldn’t reach the network just now.");
      return page([row("m:0", "2026-10-20T10:00:00Z")], null);
    };
    env.getMoreActivity = async () => ({ items: [], next: null });
    const failed = await visit(null);
    expect(failed.html, "control: the first load's error is shown").toContain("We couldn’t reach the network just now.");
    const ok = await visit("2026-10");
    expect(ok.html, "the current load succeeded: its rows are shown").toContain("Your wallet");
    expect(ok.html, "the earlier load's error is gone").not.toContain("We couldn’t reach the network just now.");
  });
});

describe("an account whose newest transactions hold no rows, with older history behind them", () => {
  it("never says 'Nothing yet' (the account has history) while another month is loading", async () => {
    stubWindow();
    hooks.slots = [];
    const newMonth = deferred<unknown>();
    env.getActivity = async (m) => (m ? newMonth.promise : page([], "sigA"));
    env.getMoreActivity = async () => ({ items: [row("old:0", "2026-09-02T10:00:00Z")], next: null });
    const first = await visit(null);
    expect(first.html, "control: See more is offered, no empty state").not.toContain("Nothing yet");
    expect(first.html).toContain("See more");
    // the address changes to ?month=2026-10; its answer has not come yet
    const loading = await visit("2026-10");
    expect(loading.html, "history exists, so the empty state must not show while the next load is pending").not.toContain("Nothing yet");
  });
});

describe("back to a month whose See more was read ahead, while the page for it is loading again", () => {
  it("does not offer the earlier load's read-ahead on the current load", async () => {
    stubWindow();
    hooks.slots = [];
    const slowB = deferred<unknown>();
    const slowA2 = deferred<unknown>();
    let aLoads = 0;
    env.getActivity = async (m) => (m ? slowB.promise : ++aLoads === 1 ? page([row("a:0", "2026-12-10T10:00:00Z")], "sigA") : slowA2.promise);
    env.getMoreActivity = async () => ({ items: [row("old:1", "2026-11-02T10:00:00Z")], next: null });
    const first = await visit(null);
    expect(first.html, "control: the first load offers See more").toContain("See more");
    const toB = await visit("2026-10");
    expect(toB.html, "control: while the other month loads the old read-ahead is withdrawn").not.toContain("See more");
    // back to the account's own Activity: a third load starts and is slow
    const backToA = await visit(null);
    expect(backToA.html, "the first load's read-ahead belongs to an earlier load: it is not offered on this one").not.toContain("See more");
  });
});
