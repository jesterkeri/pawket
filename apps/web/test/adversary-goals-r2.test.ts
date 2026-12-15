// Adversary pass r2 on Goals (b68b0b1): each test names what a person would see. Same fakes as adversary-goals-r1.test.ts (real
// pockets program in LiteSVM, passkey wallet, Supabase and rate faked).
import { Keypair, type TransactionInstruction } from "@solana/web3.js";
import { DEVNET_MINT, U64_MAX, vaultPda } from "@pawket/pockets-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeProfile, deposit, initProfile, profilePda } from "@pawket/pockets-client";
import { Chain } from "../../../packages/pockets-client/test/harness";

let owner = Keypair.generate();
const chain = new Chain();
type Row = Record<string, unknown>;
const st = { user: "u1", goals: [] as Row[], bills: [] as Row[], failGoals: false, currency: "NGN", rate: 1500, sendMode: "ok" as "ok" | "fail" | "lands-then-fails" | "lands-late", sends: 0, pending: [] as TransactionInstruction[], profileReads: 0 };

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: st.user } }, error: null }) },
    from: (table: string) => {
      const where: [string, unknown][] = [];
      const hit = (r: Row) => where.every(([k, v]) => r[k] === v);
      let run = (): { data: unknown; error: unknown } => ({
        data: table === "goals" ? st.goals : table === "bills" ? st.bills : table === "wallets" ? [{ address: owner.publicKey.toBase58() }] : table === "profiles" ? [{ country: "NG", currency: st.currency, display_name: null, city: null, funding_order: ["bills", "tax", "goals", "buffer"], split_shares: null }] : [],
        error: null,
      });
      const write = (f: () => Row[]) => () => (st.failGoals ? { data: null, error: { code: "XX000" } } : { data: f(), error: null });
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "is", "limit"]) q[m] = () => q;
      q.eq = (k: string, v: unknown) => (where.push([k, v]), q);
      q.insert = (r: Row) => ((run = write(() => (st.goals.push({ id: `row${st.goals.length}`, start_date: "2026-12-15", ...r }), st.goals.slice(-1)))), q);
      q.update = (r: Row) => ((run = write(() => st.goals.filter(hit).map((g) => Object.assign(g, r)))), q);
      q.delete = () => ((run = write(() => { const gone = st.goals.filter(hit); st.goals = st.goals.filter((g) => !hit(g)); return gone; })), q);
      q.maybeSingle = q.single = async () => { const r = run(); return { ...r, data: (r.data as Row[] | null)?.[0] ?? null }; };
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok);
      return q;
    },
  }),
}));
vi.mock("@solana/web3.js", async (orig) => {
  const real = await orig<typeof import("@solana/web3.js")>();
  const { PROGRAM_ID } = await import("@pawket/pockets-client");
  class Connection {
    async getAccountInfo(k: import("@solana/web3.js").PublicKey) {
      // a send that timed out and lands a moment later: it is on the network from the second look at the profile after it
      if (st.pending.length && k.equals(profilePda(owner.publicKey)[0]) && ++st.profileReads >= 2) {
        for (const i of st.pending.splice(0)) chain.trySend(i, [owner]);
      }
      const d = chain.data(k);
      return d ? { data: Buffer.from(d), lamports: 1, owner: PROGRAM_ID, executable: false } : null;
    }
    async getSignaturesForAddress() {
      return [];
    }
    async getTokenAccountBalance() {
      throw new Error("not needed");
    }
  }
  return { ...real, Connection };
});
vi.mock("../src/lib/live/rates", () => ({ getRates: async () => ({ ok: true, data: { rate: { usdcToLocal: st.rate, source: "CoinGecko", at: "2026-12-15T12:00:00Z" } } }) }));
vi.mock("../src/lib/auth/session", () => ({ signOut: async () => ({ ok: true }) }));
vi.mock("../src/lib/wallet", () => ({
  connectWallet: async () => ({ ok: true, address: owner.publicKey.toBase58() }),
  disconnectWallet: async () => {},
  signAndSend: async (ix: TransactionInstruction[]) => {
    st.sends++;
    if (st.sendMode === "lands-late") {
      st.pending = [...ix];
      st.profileReads = 0;
      return { ok: false, reason: "We're still checking whether that went through. Wait a moment before trying again." };
    }
    if (st.sendMode === "fail") return { ok: false, reason: "The wallet could not send that." };
    for (const i of ix) {
      const r = chain.trySend(i, [owner]);
      if (r.error) return { ok: false, reason: "The network refused it." };
    }
    return st.sendMode === "ok" ? { ok: true, signature: "s" } : { ok: false, reason: "Timed out waiting for the network." };
  },
}));

vi.mock("@pawket/coingecko", () => ({ createCoinGecko: () => ({ historicalPrice: async () => ({ ok: false }) }) }));
const hist = { items: [] as unknown[] };
vi.mock("../src/lib/services/read/chain", async (orig) => {
  const real = await orig<typeof import("../src/lib/services/read/chain")>();
  return { ...real, readHistoryPage: async () => ({ items: hist.items, next: null }) };
});
import { whatIf } from "../src/lib/afford/what-if";
import { moveIn, saveGoal } from "../src/lib/services/goals";
import { getGoals, getTwin } from "../src/lib/services/read";

const details = { name: "Laptop", icon: "laptop", targetLocal: 150_000, currency: "NGN", dueDate: "2027-06-15", lock: "flexible" } as const;
const pay = (usdc: number, useSplit: boolean, goalIds: number[] = []) => {
  const amount = BigInt(Math.round(usdc * 1e6));
  chain.send(deposit({ payer: owner.publicKey, payerToken: chain.tokenAccount(owner.publicKey, amount), profileOwner: owner.publicKey, cluster: "devnet", amount, useSplit, goalIds }), [owner]);
};
const balances = () => decodeProfile(chain.data(profilePda(owner.publicKey)[0])!).balances.map(Number);

beforeEach(() => {
  owner = Keypair.generate();
  Object.assign(st, { user: "u1", goals: [], bills: [], failGoals: false, currency: "NGN", rate: 1500, sendMode: "ok", sends: 0, pending: [], profileReads: 0 });
  chain.svm.airdrop(owner.publicKey.toBase58() as never, 20_000_000n as never);
  chain.setTime(BigInt(Math.floor(Date.now() / 1000)));
  chain.send(initProfile({ payer: owner.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  pay(50, false);
});

describe("a move that failed, then a payment that happens to fill the goal by the same amount", () => {
  it("pressing Move again still moves the money: a payment is not the move that failed", async () => {
    await saveGoal(details, 1500);
    const stale = (await getGoals()).goals[0];
    st.sendMode = "fail";
    expect((await moveIn(stale, 10, 1500)).ok).toBe(false);
    // 100 USDC paid in with the split: the Goals share (10%) is 10 USDC, into this goal
    pay(100, true, [0]);
    expect(balances()[2]).toBe(10e6);
    // the sheet still shows the goal as it was (nothing held) and the same 10 typed: pressed again
    st.sendMode = "ok";
    const r = await moveIn(stale, 10, 1500);
    expect(r).toEqual({ ok: true });
    // ok was reported: so 10 USDC must really have gone from Spend into the goal, on top of the payment's 10
    expect(balances()[2]).toBe(20e6);
  });
});

describe("Can I afford this?: Save more, when the goals can take only a little of the Goals share", () => {
  it("does not say Goals would get a monthly share the goals cannot take (the program sends the rest to Spend)", async () => {
    // one goal that still needs 20 USDC (30,000 naira), and 1,000 USDC a month coming in from a client for three months
    await saveGoal({ ...details, targetLocal: 30_000 }, 1500);
    const now = new Date();
    const profile = profilePda(owner.publicKey)[0];
    const client = Keypair.generate().publicKey;
    hist.items = [1, 2, 3].map((back) => ({
      signature: `sig${back}`, blockTime: Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 10, 10) / 1000, index: 0,
      event: { name: "PaymentSplit", profile, invoice: null, payer: client, amount: 1_000_000_000n, bills: 0n, tax: 0n, goals: 0n, buffer: 0n, spend: 1_000_000_000n, goalFills: [] },
    }));
    const t = await getTwin();
    expect(t.incomeLocal).toBe(1_500_000);
    expect(t.noGoalToFill).toBeUndefined();
    const f = (n: number) => `N${n.toLocaleString("en-US")}`;
    const r = whatIf({ kind: "save", extra: 0.05 }, t, f);
    const said = [r.headline, r.sentence, ...r.checks.map((k) => k.detail)].join(" | ");
    // the goals can take N30,000 in all. 10% of 1.5 million is N150,000 a month, 15% is N225,000: neither is what Goals would get.
    expect(said).not.toContain("N225,000");
    expect(said).not.toContain("N900,000 more in a year");
  });
});

describe("a create whose outcome was unknown, then the name is corrected before pressing again", () => {
  it("finishes the goal that landed instead of making a second one", async () => {
    st.sendMode = "lands-late";
    const first = await saveGoal({ ...details, name: "Laptpo" }, 1500);
    expect(first.ok).toBe(false);
    // the person waits, fixes the typo in the name, and presses the button again on the same form
    st.sendMode = "ok";
    expect(await saveGoal({ ...details, name: "Laptop" }, 1500)).toEqual({ ok: true });
    const p = await getGoals();
    expect([...p.goals, ...p.reached].map((g) => g.name)).toEqual(["Laptop"]);
  });
});

describe("a goal made on the network whose details were not saved, then a new goal with the same name", () => {
  it("is a second goal when the person adds one on purpose after closing the first form", async () => {
    st.failGoals = true;
    expect(await saveGoal({ ...details, name: "Trip", targetLocal: 150_000 }, 1500)).toMatchObject({ ok: false, made: 0 });
    st.failGoals = false;
    // the form was closed (no `made` carried over); a new one is opened and another goal called "Trip" is added
    expect(await saveGoal({ ...details, name: "Trip", targetLocal: 600_000 }, 1500)).toEqual({ ok: true });
    const p = await getGoals();
    expect([...p.goals, ...p.reached]).toHaveLength(2);
  });
});
