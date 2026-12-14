import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { buildActivity, buildHome, type Context } from "../src/lib/services/read/build";
import { readHistoryPage, type ChainReader } from "../src/lib/services/read/chain";

// Step 2: Activity reads a page at a time ("See more" goes on from a cursor), Home reads six months.

const KEY = Keypair.generate().publicKey;
const T = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/** n signatures, newest first, one a day back from `from`; records each ask and each transaction read. */
function chain(n: number, from = "2026-12-12T10:00:00Z") {
  const all = Array.from({ length: n }, (_, i) => ({ signature: `s${i}`, err: null, blockTime: T(from) - i * 86400 }));
  const asks: { limit: number; before?: string }[] = [];
  const read: string[] = [];
  const reader = {
    getSignaturesForAddress: async (_k: unknown, o: { limit: number; before?: string }) => {
      asks.push(o);
      const start = o.before ? all.findIndex((s) => s.signature === o.before) + 1 : 0;
      return all.slice(start, start + o.limit);
    },
    getTransaction: async (s: string) => {
      read.push(s);
      // CHANGED (paging r3 fix): a transaction with no events, not null (null is now a node that has not caught up)
      return ({ blockTime: null, transaction: { message: { getAccountKeys: () => ({ keySegments: () => [[]] }) } }, meta: { err: null, loadedAddresses: undefined, innerInstructions: [] } });
    },
  } as unknown as ChainReader;
  return { reader, asks, read };
}

describe("readHistoryPage", () => {
  it("reads every transaction since the date and at least the minimum, and says where older ones start", async () => {
    const c = chain(300);
    // since 1 Dec: 12 Dec back to 1 Dec is 12 days
    const r = await readHistoryPage(c.reader, KEY, { since: T("2026-12-01T00:00:00Z"), min: 5, cap: 200 });
    expect(c.read).toEqual(Array.from({ length: 12 }, (_, i) => `s${i}`));
    expect(r.next).toBe("s11");
    // the minimum wins when fewer are that recent
    const d = chain(300);
    await readHistoryPage(d.reader, KEY, { since: T("2026-12-10T00:00:00Z"), min: 20, cap: 200 });
    expect(d.read).toHaveLength(20);
  });

  it("goes on from a cursor, a page at a time, and stops at the first transaction", async () => {
    const c = chain(45);
    const one = await readHistoryPage(c.reader, KEY, { min: 20, cap: 20 });
    const two = await readHistoryPage(c.reader, KEY, { before: one.next!, min: 20, cap: 20 });
    const three = await readHistoryPage(c.reader, KEY, { before: two.next!, min: 20, cap: 20 });
    // CHANGED (paging r1): one more than the page is asked for, to tell a last full page from one with more behind it
    expect(c.asks).toEqual([{ limit: 21 }, { limit: 21, before: "s19" }, { limit: 21, before: "s39" }]);
    expect(c.read).toEqual(Array.from({ length: 45 }, (_, i) => `s${i}`));
    expect(three.next).toBeNull();
  });

  it("never reads past the cap, and then has more to give", async () => {
    const c = chain(300);
    const r = await readHistoryPage(c.reader, KEY, { since: T("2025-01-01T00:00:00Z"), min: 20, cap: 200 });
    expect(c.read).toHaveLength(200);
    expect(r.next).toBe("s199");
  });
});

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

describe("screens", () => {
  it("each Money in month carries its YYYY-MM key, so its bar opens that month in Activity", () => {
    expect(buildHome(base({})).moneyIn.months.map((m) => m.key)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
  });

  it("Activity passes on where older items start", () => {
    expect(buildActivity(base({ historyNext: "abc" })).next).toBe("abc");
    expect(buildActivity(base({})).next).toBeNull();
  });
});
