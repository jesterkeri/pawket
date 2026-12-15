// Goals end to end over the real pockets program (LiteSVM), with the passkey wallet, Supabase and the rate faked: what
// the screen shows after each change is what the network holds.
import { Keypair, type TransactionInstruction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeProfile, deposit, initProfile, profilePda } from "@pawket/pockets-client";
import { Chain } from "../../../packages/pockets-client/test/harness";

let owner = Keypair.generate();
const chain = new Chain();
type Row = Record<string, unknown>;
const st = { user: "u1", goals: [] as Row[], failGoals: false, currency: "NGN", rate: 1500, sendMode: "ok" as "ok" | "fail" | "lands-then-fails", sends: 0 };

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: st.user } }, error: null }) },
    from: (table: string) => {
      const where: [string, unknown][] = [];
      const hit = (r: Row) => where.every(([k, v]) => r[k] === v);
      let run = (): { data: unknown; error: unknown } => ({
        data: table === "goals" ? st.goals : table === "wallets" ? [{ address: owner.publicKey.toBase58() }] : table === "profiles" ? [{ country: "NG", currency: st.currency, display_name: null, city: null, funding_order: ["bills", "tax", "goals", "buffer"], split_shares: null }] : [],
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
    if (st.sendMode === "fail") return { ok: false, reason: "The wallet could not send that." };
    for (const i of ix) {
      const r = chain.trySend(i, [owner]);
      if (r.error) return { ok: false, reason: "The network refused it." };
    }
    return st.sendMode === "ok" ? { ok: true, signature: "s" } : { ok: false, reason: "Timed out waiting for the network." };
  },
}));

import { goalPlan, goalView } from "../src/lib/goals/plan";
import { moveIn, moveOut, removeGoal, saveGoal } from "../src/lib/services/goals";
import { getGoals, getSplit, getTwin } from "../src/lib/services/read";

const details = { name: "Laptop", icon: "laptop", targetLocal: 150_000, currency: "NGN", dueDate: "2027-06-15", lock: "flexible" } as const;
const balances = () => decodeProfile(chain.data(profilePda(owner.publicKey)[0])!).balances.map(Number);
const pay = (usdc: number, useSplit: boolean, goalIds: number[] = []) => {
  const amount = BigInt(usdc * 1e6);
  chain.send(deposit({ payer: owner.publicKey, payerToken: chain.tokenAccount(owner.publicKey, amount), profileOwner: owner.publicKey, cluster: "devnet", amount, useSplit, goalIds }), [owner]);
};

beforeEach(() => {
  owner = Keypair.generate();
  Object.assign(st, { user: "u1", goals: [], failGoals: false, currency: "NGN", rate: 1500, sendMode: "ok", sends: 0 });
  chain.svm.airdrop(owner.publicKey.toBase58() as never, 20_000_000n as never);
  chain.setTime(BigInt(Math.floor(Date.now() / 1000)));
  chain.send(initProfile({ payer: owner.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  pay(50, false);
});

describe("goals on the network", () => {
  it("make one, move money in, take some back, delete it: each shows, and Spend ends where it began", async () => {
    expect(await getGoals()).toMatchObject({ goals: [], reached: [], savedUsdc: 0, spendUsdc: 50, sharePercent: 10, shareToSpend: true });
    expect(await saveGoal(details, 1500)).toEqual({ ok: true });
    let p = await getGoals();
    expect(p.goals).toMatchObject([{ name: "Laptop", icon: "laptop", targetLocal: 150_000, coveredUsdc: 0, shortfallLocal: 150_000, lock: "flexible", locked: false, onchainId: 0, status: "on-track" }]);
    expect(p.shareToSpend).toBe(false);

    expect(await moveIn(p.goals[0], 20, 1500)).toEqual({ ok: true });
    p = await getGoals();
    expect([p.goals[0].coveredUsdc, p.goals[0].shortfallLocal, p.savedUsdc, p.spendUsdc]).toEqual([20, 120_000, 20, 30]);

    expect(await moveOut(p.goals[0], 5)).toEqual({ ok: true });
    expect(balances()).toEqual([0, 0, 15e6, 0, 35e6]);

    expect(await removeGoal((await getGoals()).goals[0])).toEqual({ ok: true });
    expect(balances()).toEqual([0, 0, 0, 0, 50e6]);
    expect([(await getGoals()).goals, st.goals]).toEqual([[], []]);
  });
  it("a payment fills a goal with the Goals share, and Can I afford this? counts that share only while a goal can fill", async () => {
    expect((await getTwin()).shares).toMatchObject({ goals: 0, spend: expect.closeTo(0.4) });
    await saveGoal(details, 1500);
    expect((await getTwin()).shares).toMatchObject({ goals: 0.1, spend: expect.closeTo(0.3) });
    pay(100, true, [0]);
    expect((await getGoals()).goals[0].coveredUsdc).toBe(10);
  });
  it("Split knows what the goals can still take, so its example sends the rest to Spend as the program does", async () => {
    expect((await getSplit()).goalsRoomUsdc).toBe(0);
    await saveGoal({ ...details, targetLocal: 30_000 }, 1500);
    expect((await getSplit()).goalsRoomUsdc).toBe(20);
    pay(500, true, [0]); // 10% is 50, the goal needs 20
    expect((await getSplit()).goalsRoomUsdc).toBe(0);
    expect(balances()).toEqual([200e6, 75e6, 20e6, 25e6, 230e6]);
  });
  it("moving in never takes more than the goal needs, or more than Spend has; a reached goal says so", async () => {
    await saveGoal({ ...details, targetLocal: 30_000 }, 1500);
    const g = (await getGoals()).goals[0];
    expect(await moveIn(g, 50.02, 1500)).toEqual({ ok: true });
    const p = await getGoals();
    expect([p.goals.length, p.reached.length, p.reached[0].status, p.spendUsdc]).toEqual([0, 1, "reached", 30]);
    expect(await moveIn(p.reached[0], 1, 1500)).toMatchObject({ ok: false, reason: "This goal already holds all it needs." });
    await saveGoal({ ...details, name: "Car", targetLocal: 9_000_000 }, 1500);
    const car = (await getGoals()).goals[0];
    expect(await moveIn(car, 31, 1500)).toMatchObject({ ok: false, reason: "That’s more than you have in Spend." });
    expect(await moveIn(car, 30.004, 1500)).toEqual({ ok: true });
    expect(balances()[4]).toBe(0);
  });
  it("a small move in the rate does not un-reach a goal, a real one does", async () => {
    await saveGoal({ ...details, targetLocal: 30_000 }, 1500);
    await moveIn((await getGoals()).goals[0], 20, 1500);
    st.rate = 1495;
    expect((await getGoals()).reached).toHaveLength(1);
    st.rate = 1350;
    const p = await getGoals();
    expect(p.goals).toMatchObject([{ shortfallLocal: 3_000 }]);
    // moving in asks the network for today's price first, so the goal can really fill
    expect(await moveIn(p.goals[0], 3_000 / 1350, 1350)).toEqual({ ok: true });
    expect((await getGoals()).reached).toHaveLength(1);
  });
  it("a locked vault: no money out, no delete, no earlier date; a later one is fine, and it opens on its date", async () => {
    await saveGoal({ ...details, lock: "vault" }, 1500);
    const g = (await getGoals()).goals[0];
    await moveIn(g, 10, 1500);
    expect(g).toMatchObject({ lock: "vault", locked: true, dueDate: "2027-06-15" });
    expect((await moveOut(g, 1)).ok).toBe(false);
    expect((await removeGoal(g)).ok).toBe(false);
    expect(await saveGoal({ ...details, lock: "flexible", onchainId: 0 }, 1500)).toMatchObject({ ok: false, reason: "A locked vault’s date can only move later." });
    expect(await saveGoal({ ...details, lock: "vault", dueDate: "2027-07-01", onchainId: 0 }, 1500)).toEqual({ ok: true });
    expect((await getGoals()).goals[0].dueDate).toBe("2027-07-01");
    expect(balances()).toEqual([0, 0, 10e6, 0, 40e6]);
    chain.setTime(BigInt(Date.parse("2027-07-01T00:00:01Z") / 1000));
    expect(await removeGoal(g)).toEqual({ ok: true });
  });
  it("a send reported as failed: believed only when the network shows nothing changed", async () => {
    st.sendMode = "fail";
    expect(await saveGoal(details, 1500)).toEqual({ ok: false, reason: "The wallet could not send that." });
    expect(st.goals).toEqual([]);
    st.sendMode = "lands-then-fails";
    expect(await saveGoal(details, 1500)).toEqual({ ok: true });
    const g = (await getGoals()).goals[0];
    expect(await moveIn(g, 5, 1500)).toEqual({ ok: true });
    expect(await moveOut(g, 2)).toEqual({ ok: true });
    st.sendMode = "fail";
    expect((await moveIn(g, 5, 1500)).ok).toBe(false);
    expect(balances()).toEqual([0, 0, 3e6, 0, 47e6]);
  });
  it("made on the network but not saved: it is shown, and trying again finishes it instead of making another", async () => {
    st.failGoals = true;
    const r = await saveGoal(details, 1500);
    expect(r).toMatchObject({ ok: false, made: 0 });
    expect((await getGoals()).goals).toMatchObject([{ name: "Goal 1", unnamed: true, targetLocal: 150_000, dueDate: "" }]);
    st.failGoals = false;
    expect(await saveGoal({ ...details, onchainId: 0 }, 1500)).toEqual({ ok: true });
    expect(st.sends).toBe(1);
    expect((await getGoals()).goals.map((g) => [g.name, g.unnamed])).toEqual([["Laptop", undefined]]);
  });
  it("seventeen goals are refused in words, and a target in an old currency is shown in today's", async () => {
    for (let i = 0; i < 9; i++) expect(await saveGoal({ ...details, name: `G${i}` }, 1500)).toEqual({ ok: true });
    chain.svm.airdrop(owner.publicKey.toBase58() as never, 50_000_000n as never);
    for (let i = 9; i < 16; i++) expect(await saveGoal({ ...details, name: `G${i}` }, 1500)).toEqual({ ok: true });
    expect(await saveGoal(details, 1500)).toMatchObject({ ok: false, reason: expect.stringContaining("16 goals at a time") });
    Object.assign(st, { currency: "USD", rate: 1 });
    expect((await getGoals()).goals[0]).toMatchObject({ targetLocal: 100, currency: "USD" });
  });
});

describe("a goal's plan", () => {
  const g = { id: "g", name: "", icon: "spark", currency: "NGN", targetLocal: 120_000, startDate: "2026-10-01", dueDate: "2027-02-01", coveredUsdc: 0, lock: "flexible" } as const;
  it("is behind only for whole months gone by, and all of it once the date has passed", () => {
    expect(goalView(g, "2026-10-20", 1500)).toMatchObject({ status: "on-track", monthlyLocal: 35_124 });
    expect(goalView(g, "2026-11-05", 1500)).toMatchObject({ status: "behind", behindByLocal: 29_697.56 });
    expect(goalView({ ...g, coveredUsdc: 20 }, "2026-11-05", 1500).status).toBe("on-track");
    expect(goalView(g, "2027-02-02", 1500)).toMatchObject({ status: "behind", behindByLocal: 120_000, shortfallLocal: 120_000 });
  });
  it("the form's line: due tomorrow asks for all of it, not a month's fraction of a day", () => {
    expect(goalPlan(120_000, "2026-12-16", 0, "2026-12-15", 1500)).toMatchObject({ monthlyLocal: 120_000, usdcToClose: 80 });
  });
});
