// CHANGED (Goals): buildTwin takes whether a goal can still fill; none here.
// Adversary pass r1 on Bills and "Can I afford this?" (build/live-pages). Each test names what a person would see.
import { Keypair } from "@solana/web3.js";
import { DEVNET_MINT, U64_MAX, profilePda, vaultPda } from "@pawket/pockets-client";
import { describe, expect, it } from "vitest";
import { whatIf } from "../src/lib/afford/what-if";
import type { StoredBill } from "../src/lib/data/bills";
import type { StoredProfile } from "../src/lib/data/profile";
import { currencySymbol } from "../src/lib/format";
import { buildTwin } from "../src/lib/services/read/afford";
import { buildBills } from "../src/lib/services/read/bills";
import { buildActivity, buildHome, type Context } from "../src/lib/services/read/build";

const OWNER = Keypair.generate().publicKey;
const CLIENT = Keypair.generate().publicKey;
const [PROFILE] = profilePda(OWNER);
const NOW = new Date("2026-12-15T12:00:00Z");
const stored = (currency: string) => ({ country: "NG", currency, displayName: "Ada", city: null, fundingOrder: ["bills", "tax", "goals", "buffer"], splitShares: null }) as unknown as StoredProfile;
const u = (n: number) => BigInt(Math.round(n * 1e6));

type Ev = { at: string; usdc: number; from?: typeof OWNER; out?: number; invoice?: boolean };
function account(balances: number[], evs: Ev[] = [], currency = "NGN", rate = 1500): Context {
  return {
    now: NOW, user: { name: null, email: "", createdAt: null }, stored: stored(currency), wallet: OWNER.toBase58(),
    pockets: {
      profileKey: PROFILE, vaultKey: vaultPda(PROFILE)[0], vaultBase: 0n,
      profile: { owner: OWNER, mint: DEVNET_MINT, vault: vaultPda(PROFILE)[0], sharesBps: [3000, 1500, 1000, 1000], order: [0, 1, 2, 3], targets: [U64_MAX, U64_MAX, U64_MAX, U64_MAX], balances: balances.map(u), goals: [] } as never,
    },
    history: evs.map((e, i) => ({
      signature: `sig${i}`, blockTime: Date.parse(e.at) / 1000, index: 0,
      event: (e.out === undefined
        ? { name: "PaymentSplit", profile: PROFILE, invoice: e.invoice ? new Uint8Array(16).fill(1) : null, payer: e.from ?? CLIENT, amount: u(e.usdc), bills: 0n, tax: 0n, goals: 0n, buffer: 0n, spend: u(e.usdc), goalFills: [] }
        : { name: "Withdrawn", profile: PROFILE, pocket: e.out, amount: u(e.usdc), to: CLIENT }) as never,
    })),
    historyNext: null, tags: [], invoices: [], openInvoices: new Map(),
    rate: { usdcToLocal: rate, source: "CoinGecko", at: NOW.toISOString() },
    rateAt: () => rate,
  };
}
const bill = (o: Partial<StoredBill>): StoredBill => ({ id: "b1", name: "Rent", amount: 150_000, currency: "NGN", repeat: "monthly", dueDate: "2026-12-20", priority: 2, kind: "bill", payWithCard: false, paidAt: null, ...o });
const rateOf = (c: string) => ({ NGN: 1500, USD: 1, GBP: 0.75, INR: 85 })[c]!;

describe("yearly bills: only the months gone by", () => {
  it("a yearly bill due exactly a year from today has had no months gone by, so it needs nothing and is not short", () => {
    // today 2026-12-15, due 2027-12-15 (365 days): 12 months to go, 0 gone. The pocket is empty (a new account).
    const p = buildBills(account([0, 0, 0, 0, 50]), [bill({ id: "y", repeat: "yearly", dueDate: "2027-12-15", amount: 1_800_000 })], rateOf);
    expect([p.bills[0].neededUsdc, p.bills[0].status, p.shortLocal]).toEqual([0, "covered", 0]);
  });
  it("a yearly bill due in exactly six calendar months needs six twelfths, and is covered by exactly that", () => {
    // 1,200 USD a year, due 2027-06-15 (six months from 2026-12-15): six months gone, 600 USD needed. The pocket holds 600.
    const p = buildBills(account([600, 0, 0, 0, 0]), [bill({ id: "y", repeat: "yearly", dueDate: "2027-06-15", amount: 1200, currency: "USD" })], rateOf);
    expect([p.bills[0].neededUsdc, p.bills[0].status]).toEqual([600, "covered"]);
  });
});

describe("a person's own money is never money that came in", () => {
  // the owner pays their own invoice from their own wallet (a judge trying the invoice flow alone): the Tax page already
  // files a payment from the owner's wallet as "Your own money. Not income." (services/read/tax.ts:51), invoice or not
  const own = [{ at: "2026-12-10T10:00:00Z", usdc: 100, from: OWNER, invoice: true }];
  it("Home's money in this month does not include it", () => {
    const h = buildHome(account([0, 0, 0, 0, 100], own));
    expect([h.moneyIn.thisMonthUsdc, h.moneyIn.thisMonthLocal]).toEqual([0, 0]);
  });
  it("Activity's money in does not include it", () => {
    expect(buildActivity(account([0, 0, 0, 0, 100], own)).month.inUsdc).toBe(0);
  });
  it("Afford does not treat it as an income a month", () => {
    const c = account([0, 0, 0, 0, 100], own);
    expect(buildTwin(c, buildBills(c, [], rateOf), false).incomeLocal).toBe(0);
  });
});

describe("Can I afford this? contradicts its own figures", () => {
  it("typing the very amount the screen says you have, in dollars, is not 'Not right now, short by $0.00'", () => {
    // Spend holds 33.336 USDC: the screen says "You have $33.34 to spend right now" (two decimals, as every dollar figure)
    const c = account([0, 0, 0, 0, 33.336], []);
    const t = buildTwin(c, buildBills(c, [], rateOf), false);
    const usd = (n: number) => `${currencySymbol("USD")}${(n / 1500).toFixed(2)}`;
    expect(usd(t.spendLocal)).toBe("$33.34");
    // the person types $33.34 with the screen in dollars: AffordView's typed() is num * rate
    const r = whatIf({ kind: "buy", amountLocal: 33.34 * 1500, months: 0, label: "" }, t, usd);
    expect(`${r.headline} | ${r.sentence}`).not.toMatch(/\$0\.00/);
    expect(r.verdict).not.toBe("no");
  });
});
