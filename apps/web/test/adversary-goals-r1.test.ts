// Adversary pass r1 on Goals (13566e): each test names what a person would see. Same fakes as goals.test.ts (real pockets
// program in LiteSVM, passkey wallet, Supabase and rate faked).
import { Keypair, type TransactionInstruction } from "@solana/web3.js";
import { DEVNET_MINT, U64_MAX, vaultPda } from "@pawket/pockets-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGoal, decodeProfile, deposit, initProfile, profilePda } from "@pawket/pockets-client";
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

import { whatIf } from "../src/lib/afford/what-if";
import { buildBills } from "../src/lib/services/read/bills";
import { buildTwin } from "../src/lib/services/read/afford";
import type { Context } from "../src/lib/services/read/build";
import { moveIn, saveGoal } from "../src/lib/services/goals";
import { getGoals, getTwin } from "../src/lib/services/read";

const details = { name: "Laptop", icon: "laptop", targetLocal: 30_000, currency: "NGN", dueDate: "2027-06-15", lock: "flexible" } as const;
const pay = (usdc: number, useSplit: boolean, goalIds: number[] = []) => {
  const amount = BigInt(usdc * 1e6);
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

describe("renaming a reached goal", () => {
  it("a reached goal stays reached when only its name changes, even if the rate moved a third of a percent", async () => {
    await saveGoal(details, 1500);
    await moveIn((await getGoals()).goals[0], 20, 1500);
    st.rate = 1495;
    expect((await getGoals()).reached).toHaveLength(1);
    // only the name changes: the price on screen is the same ₦30,000
    expect(await saveGoal({ ...details, name: "Work laptop", onchainId: 0 }, 1495)).toEqual({ ok: true });
    const p = await getGoals();
    expect([p.reached.map((g) => g.name), p.goals.map((g) => [g.name, g.status, g.shortfallLocal])]).toEqual([["Work laptop"], []]);
  });
});

describe("a vault dated today", () => {
  it("is locked, or refused in words: it is never saved as a vault that is already open", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const r = await saveGoal({ ...details, lock: "vault", dueDate: today }, 1500);
    if (!r.ok) return;
    const g = (await getGoals()).goals[0];
    expect([g.lock, g.locked]).toEqual(["vault", true]);
  });
});

describe("Can I afford this? and a locked vault", () => {
  it("does not count money locked in a vault as money the owner could live on if income stopped", async () => {
    st.bills = [{ id: "b1", name: "Rent", amount: 15_000, currency: "NGN", repeat: "monthly", due_date: "2027-01-05", priority: 1, kind: "bill", pay_with_card: false, paid_at: null }];
    await saveGoal({ ...details, targetLocal: 60_000, lock: "vault" }, 1500);
    await moveIn((await getGoals()).goals[0], 40, 1500);
    expect(balances()[2]).toBe(40e6);
    const t = await getTwin();
    const f = (n: number) => String(n);
    const without = whatIf({ kind: "stop", months: 12, useGoals: false }, t, f);
    const withGoals = whatIf({ kind: "stop", months: 12, useGoals: true }, t, f);
    expect(withGoals.runwayDays).toBe(without.runwayDays);
  });
});

describe("Can I afford this?: save more, with no goal to take the Goals share", () => {
  it("does not say Goals would get the extra share when the program would send it to Spend", () => {
    const client = Keypair.generate().publicKey;
    const [profile] = profilePda(owner.publicKey);
    const now = new Date("2026-12-15T12:00:00Z");
    const u = (n: number) => BigInt(Math.round(n * 1e6));
    const c = {
      now, user: { name: null, email: "", createdAt: null }, wallet: owner.publicKey.toBase58(), historyNext: null, tags: [], invoices: [], openInvoices: new Map(),
      stored: { country: "NG", currency: "NGN", displayName: "Ada", city: null, fundingOrder: ["bills", "tax", "goals", "buffer"], splitShares: null },
      pockets: {
        profileKey: profile, vaultKey: vaultPda(profile)[0], vaultBase: 0n,
        profile: { owner: owner.publicKey, mint: DEVNET_MINT, vault: vaultPda(profile)[0], sharesBps: [3000, 1500, 1000, 1000], order: [0, 1, 2, 3], targets: [U64_MAX, U64_MAX, U64_MAX, U64_MAX], balances: [0, 0, 0, 0, 500].map(u), goals: [] },
      },
      // 1,000 USDC came in last month from a client; the account has no goals at all
      history: [{ signature: "sig0", blockTime: Date.parse("2026-11-10T10:00:00Z") / 1000, index: 0, event: { name: "PaymentSplit", profile, invoice: null, payer: client, amount: u(1000), bills: 0n, tax: 0n, goals: 0n, buffer: 0n, spend: u(1000), goalFills: [] } }],
      rate: { usdcToLocal: 1500, source: "CoinGecko", at: now.toISOString() },
      rateAt: () => 1500,
    } as unknown as Context;
    const t = buildTwin(c, buildBills(c, [], () => 1500), false);
    expect(t.incomeLocal).toBeGreaterThan(0);
    const r = whatIf({ kind: "save", extra: 0.05 }, t, (n) => String(n));
    const said = [r.headline, r.sentence, ...r.checks.map((k) => k.detail)].join(" | ");
    expect(said).not.toMatch(/more a month for Goals|Goals would get|more in a year/);
  });
});

describe("a goal row from an earlier wallet", () => {
  it("is not shown on a goal of the wallet the account has now: the network decides the target, not a row that was never for it", async () => {
    expect(await saveGoal({ ...details, name: "Laptop", targetLocal: 150_000 }, 1500)).toEqual({ ok: true });
    // the account links a new passkey wallet (the link replaces the earlier one); its goal 0 is a different goal, worth 10 USDC
    owner = Keypair.generate();
    chain.svm.airdrop(owner.publicKey.toBase58() as never, 20_000_000n as never);
    chain.send(initProfile({ payer: owner.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
    pay(50, false);
    chain.send(createGoal({ payer: owner.publicKey, owner: owner.publicKey, goalId: 0, target: 10_000_000n, unlockAt: 0n }), [owner]);
    const g = (await getGoals()).goals[0];
    expect([g.name, g.targetLocal]).toEqual(["Goal 1", 15_000]);
  });
});

describe("a send that timed out and landed a moment later", () => {
  it("trying again does not make a second goal", async () => {
    st.sendMode = "lands-late";
    const first = await saveGoal({ ...details, name: "Laptop" }, 1500);
    expect(first.ok).toBe(false);
    // the person waits, as the message says, and presses the button again
    st.sendMode = "ok";
    await saveGoal({ ...details, name: "Laptop" }, 1500);
    const p = await getGoals();
    expect(p.goals.length + p.reached.length).toBe(1);
  });
  it("trying again does not move the money twice", async () => {
    await saveGoal({ ...details, targetLocal: 150_000 }, 1500);
    const g = (await getGoals()).goals[0];
    st.sendMode = "lands-late";
    const first = await moveIn(g, 10, 1500);
    expect(first.ok).toBe(false);
    st.sendMode = "ok";
    await moveIn(g, 10, 1500);
    expect(balances()[2]).toBe(10e6);
  });
});
