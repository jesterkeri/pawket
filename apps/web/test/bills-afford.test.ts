// Bills and Can I afford this? from the account's own numbers: the Bills pocket covers the saved bills in order, and the
// answer is worked out from real balances, payments and bills, saying so when there is not enough to go on.
import { Keypair } from "@solana/web3.js";
import { DEVNET_MINT, U64_MAX, profilePda, vaultPda } from "@pawket/pockets-client";
import { describe, expect, it } from "vitest";
import { whatIf, type Twin } from "../src/lib/afford/what-if";
import type { ActivityTag } from "../src/lib/data/activity-tags";
import type { StoredBill } from "../src/lib/data/bills";
import type { StoredProfile } from "../src/lib/data/profile";
import { buildTwin } from "../src/lib/services/read/afford";
import { buildBills, nextBillOf } from "../src/lib/services/read/bills";
import type { Context } from "../src/lib/services/read/build";

const OWNER = Keypair.generate().publicKey;
const CLIENT = Keypair.generate().publicKey;
const [PROFILE] = profilePda(OWNER);
const NOW = new Date("2026-12-15T12:00:00Z");
const stored = { country: "NG", currency: "NGN", displayName: "Ada", city: null, fundingOrder: ["bills", "tax", "goals", "buffer"], splitShares: null } as unknown as StoredProfile;

type Ev = { at: string; usdc: number; from?: typeof OWNER; as?: ActivityTag["sortedAs"]; out?: number; group?: ActivityTag["group"] };
function account(balances: number[], evs: Ev[] = [], o: Partial<Context> = {}): Context {
  const b = (n: number) => BigInt(Math.round(n * 1e6));
  return {
    now: NOW, user: { name: null, email: "", createdAt: null }, stored, wallet: OWNER.toBase58(),
    pockets: {
      profileKey: PROFILE, vaultKey: vaultPda(PROFILE)[0], vaultBase: 0n,
      profile: { owner: OWNER, mint: DEVNET_MINT, vault: vaultPda(PROFILE)[0], sharesBps: [3000, 1500, 1000, 1000], order: [0, 1, 2, 3], targets: [U64_MAX, U64_MAX, U64_MAX, U64_MAX], balances: balances.map(b), goals: [] } as never,
    },
    history: evs.map((e, i) => ({
      signature: `sig${i}`, blockTime: Date.parse(e.at) / 1000, index: 0,
      event: (e.out === undefined
        ? { name: "PaymentSplit", profile: PROFILE, invoice: null, payer: e.from ?? CLIENT, amount: b(e.usdc), bills: 0n, tax: 0n, goals: 0n, buffer: 0n, spend: b(e.usdc), goalFills: [] }
        : { name: "Withdrawn", profile: PROFILE, pocket: e.out, amount: b(e.usdc), to: CLIENT }) as never,
    })),
    historyNext: null,
    tags: evs.flatMap((e, i) => (e.as || e.group ? [{ signature: `sig${i}`, what: null, group: e.group ?? null, sortedAs: e.as ?? null }] : [])),
    invoices: [], openInvoices: new Map(),
    rate: { usdcToLocal: 1500, source: "CoinGecko", at: NOW.toISOString() },
    rateAt: () => 1500,
    ...o,
  };
}
const bill = (o: Partial<StoredBill>): StoredBill => ({ id: "b1", name: "Rent", amount: 150_000, currency: "NGN", repeat: "monthly", dueDate: "2026-12-20", priority: 2, kind: "bill", payWithCard: false, paidAt: null, ...o });
const rateOf = (c: string) => ({ NGN: 1500, USD: 1, GBP: 0.75 })[c]!;
const f = (n: number) => `₦${n.toLocaleString("en-US")}`;

describe("buildBills", () => {
  it("the pocket covers the ones to fill first, then the soonest due, and says what the rest are short", () => {
    const c = account([100, 0, 0, 0, 50]);
    const p = buildBills(c, [bill({ id: "late", dueDate: "2026-12-28", amount: 60_000 }), bill({ id: "soon" }), bill({ id: "first", dueDate: "2027-01-05", priority: 1, amount: 30, currency: "USD" })], rateOf);
    // 100 USDC: 30 to "first", the other 70 to "soon" (100 needed), none left for "late" (40 needed)
    expect(p.bills.map((b) => [b.id, b.status, b.reservedUsdc, b.shortByLocal])).toEqual([["first", "covered", 30, undefined], ["soon", "short", 70, 45_000], ["late", "short", 0, 60_000]]);
    expect([p.setAsideLocal, p.dueThisMonthLocal, p.shortLocal, p.sharePercent]).toEqual([150_000, 210_000, 105_000, 30]);
  });
  it("a yearly bill needs only the months gone by; a paid one-off needs nothing; another currency uses its own rate", () => {
    const p = buildBills(account([1000, 0, 0, 0, 0]), [bill({ id: "y", repeat: "yearly", dueDate: "2027-06-15", amount: 1_800_000 }), bill({ id: "p", repeat: "one-off", paidAt: "2026-12-01T00:00:00Z" }), bill({ id: "g", currency: "GBP", amount: 75 })], rateOf);
    const by = Object.fromEntries(p.bills.map((b) => [b.id, b]));
    // CHANGED (adversary r1): 15 December to 15 June is 6 months, not 5
    expect(by.y.neededUsdc).toBe(600); // 1,200 a year, 6 months to go: 6 of the 12 months are needed
    expect([by.p.status, by.p.neededUsdc]).toEqual(["paid", 0]);
    expect([by.g.neededUsdc, by.g.amountLocal]).toEqual([100, 150_000]);
  });
  it("Home's next bill is the soonest not paid; none when there are none", () => {
    const p = buildBills(account([0, 0, 0, 0, 0]), [bill({ id: "a", dueDate: "2027-01-02" }), bill({ id: "b", dueDate: "2026-12-10" })], rateOf);
    expect(nextBillOf(p, NOW)).toMatchObject({ nextBill: { id: "b", status: "short", daysUntil: -5 }, billsLeftThisMonth: 1 });
    expect(nextBillOf(buildBills(account([0, 0, 0, 0, 0]), [], rateOf), NOW)).toEqual({ nextBill: null, billsLeftThisMonth: 0 });
  });
});

const twin = (c: Context, bills: StoredBill[] = []): Twin => buildTwin(c, buildBills(c, bills, rateOf), true);

describe("Can I afford this?", () => {
  it("a new account with only its own 50 test dollars: income is nothing, and it answers from Spend", () => {
    const t = twin(account([0, 0, 0, 0, 50], [{ at: "2026-12-15T09:00:00Z", usdc: 50, from: OWNER }]));
    expect([t.spendLocal, t.incomeLocal, t.months]).toEqual([75_000, 0, []]);
    expect(whatIf({ kind: "buy", amountLocal: 30_000, months: 0, label: "phone" }, t, f)).toMatchObject({ verdict: "fine", figure: { value: 45_000 }, sentence: "Buy the phone today and you’ll have ₦45,000 left to spend.", runwayDays: null });
    expect(whatIf({ kind: "buy", amountLocal: 80_000, months: 0, label: "" }, t, f)).toMatchObject({ verdict: "no", figure: { value: 5_000 } });
    // nothing is known to go out or come in: it says so instead of guessing
    expect(whatIf({ kind: "stop", months: 3, useGoals: false }, t, f).verdict).toBe("unknown");
    expect(whatIf({ kind: "save", extra: 0.05 }, t, f).verdict).toBe("unknown");
  });
  it("a purchase that leaves too little for the bills due soon is tight", () => {
    const t = twin(account([0, 0, 0, 0, 100]), [bill({ amount: 90_000 })]);
    expect(whatIf({ kind: "buy", amountLocal: 75_000, months: 0, label: "" }, t, f)).toMatchObject({ verdict: "tight", checks: [{ name: "Bills", status: "short" }, {}, {}] });
    expect(whatIf({ kind: "buy", amountLocal: 60_000, months: 0, label: "" }, t, f).verdict).toBe("fine");
  });
  it("averages whole months from the first with money, without refunds, gifts or own money, and counts bills once", () => {
    const t = twin(
      account([0, 0, 0, 0, 100], [
        { at: "2026-12-10T10:00:00Z", usdc: 999 }, // this month is not over, so it waits
        { at: "2026-11-10T10:00:00Z", usdc: 400, as: "work" },
        { at: "2026-11-11T10:00:00Z", usdc: 70, as: "refund" },
        { at: "2026-11-12T10:00:00Z", usdc: 40, out: 4, group: "needs" },
        { at: "2026-11-13T10:00:00Z", usdc: 300, out: 0 }, // out of Bills: the bill itself
        { at: "2026-10-10T10:00:00Z", usdc: 200 },
      ]),
      [bill({ amount: 45_000 })],
    );
    expect(t.months.map((m) => [m.month, m.inLocal, m.outLocal])).toEqual([["2026-10", 300_000, 0], ["2026-11", 600_000, 60_000]]);
    expect([t.incomeLocal, t.everydayLocal, t.billsMonthlyLocal]).toEqual([450_000, 30_000, 45_000]);
    expect(t.categories).toEqual([{ name: "Rent", monthlyLocal: 45_000, kind: "bill" }, { name: "Needs", monthlyLocal: 30_000, kind: "spend" }]);
    // 150,000 to live on, 75,000 a month out: 60 days
    expect(whatIf({ kind: "stop", months: 2, useGoals: false }, t, f)).toMatchObject({ verdict: "tight", runwayDays: 60 });
    expect(whatIf({ kind: "cut", category: "Needs", lessLocal: 15_000 }, t, f)).toMatchObject({ runwayDays: 75, runwayBefore: 60 });
  });
  it("by a date: what Spend holds, plus what a usual month leaves in it", () => {
    const t = twin(account([0, 0, 0, 0, 100], [{ at: "2026-11-10T10:00:00Z", usdc: 1000 }]));
    // 150,000 now and 35% of 1,500,000 a month: 1,725,000 in three months
    expect(whatIf({ kind: "buy", amountLocal: 1_500_000, months: 3, label: "" }, t, f).verdict).toBe("tight");
    expect(whatIf({ kind: "buy", amountLocal: 1_000_000, months: 3, label: "" }, t, f).verdict).toBe("fine");
    expect(whatIf({ kind: "buy", amountLocal: 2_000_000, months: 3, label: "" }, t, f)).toMatchObject({ verdict: "no", sentence: expect.stringContaining("about 4 months") });
  });
  it("the goals take only what they still need: past it their share reaches Spend", () => {
    const c = account([0, 0, 0, 0, 100], [{ at: "2026-11-10T10:00:00Z", usdc: 1000 }]);
    const withRoom = (usdc: number) => buildTwin(c, buildBills(c, [], rateOf), true, 0, usdc);
    const share = withRoom(0).shares.goals * 1_500_000;
    const save = (usdc: number) => {
      const r = whatIf({ kind: "save", extra: 0.05 }, withRoom(usdc), f);
      return [r.headline, r.sentence, r.checks[2]?.detail, r.months[11].then - r.months[11].now];
    };
    // the share already fills them in a month
    expect(save(share / 1500)).toEqual(["Your goals are nearly full", expect.stringContaining(`only ${f(share)} more`), undefined, 0]);
    // four usual months' worth: sooner, and nothing more in the year
    expect(save((4 * share) / 1500)).toEqual([`${f(75_000)} more a month for Goals`, expect.stringContaining(", until your goals are full."), "Full in about 3 months instead of 4", 0]);
    // far more than a year brings
    expect(save(100_000)).toEqual([`${f(75_000)} more a month for Goals`, expect.not.stringContaining("until"), `About ${f(900_000)} more in a year`, -900_000]);
    // 1,725,000 in three months, and the one month of the share that the goals can't take
    const buy = (usdc: number) => whatIf({ kind: "buy", amountLocal: 1_725_000 + share, months: 3, label: "" }, withRoom(usdc), f).verdict;
    expect([buy((2 * share) / 1500), buy(100_000)]).toEqual(["tight", "no"]);
  });
});
