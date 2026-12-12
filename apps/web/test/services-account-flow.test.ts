// Account setup and the settings writes, end to end over the real pockets program (LiteSVM), with the passkey wallet,
// Supabase and the test dollar route faked. Each retry test checks nothing is made or granted twice.
import { Keypair, type TransactionInstruction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Chain } from "../../../packages/pockets-client/test/harness";

let owner = Keypair.generate();
const other = Keypair.generate();
const chain = new Chain();

const st = {
  tables: {} as Record<string, Record<string, unknown>>,
  upserts: [] as { table: string; row: Record<string, unknown> }[],
  failUpsert: null as string | null,
  walletCreate: "ok" as "ok" | "fail",
  connectAs: owner.publicKey.toBase58(),
  sendMode: "ok" as "ok" | "fail" | "lands-then-fails",
  sends: 0,
  rpcDown: false,
  dollars: [] as { status: number; body: unknown }[] | "network",
  dollarCalls: 0,
  dollarBodies: [] as unknown[],
  signOut: { ok: true } as { ok: true } | { ok: false; reason: string },
};

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "delete", "eq"]) q[m] = () => q;
      q.upsert = (row: Record<string, unknown>) => {
        if (st.failUpsert === table) {
          const bad = { data: null, error: { code: "XX000" } };
          const f: Record<string, unknown> = { single: async () => bad, then: (r: (v: unknown) => unknown) => Promise.resolve(bad).then(r) };
          f.select = () => f;
          return f;
        }
        st.upserts.push({ table, row });
        st.tables[table] = { ...st.tables[table], ...row };
        return q;
      };
      q.maybeSingle = async () => ({ data: st.tables[table] ?? null, error: null });
      q.single = async () => ({ data: st.tables[table], error: null });
      q.then = (r: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(r);
      return q;
    },
  }),
}));

vi.mock("@solana/web3.js", async (orig) => {
  const real = await orig<typeof import("@solana/web3.js")>();
  class Connection {
    async getAccountInfo(k: import("@solana/web3.js").PublicKey) {
      if (st.rpcDown) throw new Error("down");
      const d = chain.data(k);
      return d ? { data: Buffer.from(d), lamports: 1, owner: real.SystemProgram.programId, executable: false } : null;
    }
  }
  return { ...real, Connection };
});

vi.mock("../src/lib/wallet", () => {
  const run = (ix: TransactionInstruction[]) => {
    for (const i of ix) chain.send(i, [owner]);
  };
  return {
    createWallet: async () => (st.walletCreate === "ok" ? { ok: true, address: owner.publicKey.toBase58(), account: WALLET_ACCOUNT } : { ok: false, reason: "Passkey cancelled." }),
    connectWallet: async () => ({ ok: true, address: st.connectAs }),
    signAndSend: async (ix: TransactionInstruction[]) => {
      st.sends++;
      if (st.sendMode === "fail") return { ok: false, reason: "The wallet could not send that." };
      run(ix);
      if (st.sendMode === "lands-then-fails") return { ok: false, reason: "Timed out waiting for the network." };
      return { ok: true, signature: "sig" };
    },
  };
});

vi.mock("../src/lib/auth/session", () => ({ signOut: async () => st.signOut }));

import { MESSAGES } from "../src/lib/testdollars/messages";
import { FINAL_ANSWERS, createWallet, saveCountry, saveFundingOrder, saveSplit, signOut } from "../src/lib/services/account";
import { readChainProfile } from "../src/lib/services/account/actions";

const profile = { country: "NG", currency: "NGN", fundingOrder: ["goals", "bills", "tax", "buffer"] } as const;
let ADDR = owner.publicKey.toBase58();
const respond = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

beforeEach(() => {
  owner = Keypair.generate();
  chain.svm.airdrop(owner.publicKey.toBase58() as never, 5_000_000_000n as never);
  ADDR = owner.publicKey.toBase58();
  st.tables = {};
  st.upserts = [];
  st.failUpsert = null;
  st.walletCreate = "ok";
  st.connectAs = ADDR;
  st.sendMode = "ok";
  st.sends = 0;
  st.rpcDown = false;
  st.dollars = [{ status: 200, body: { ok: true, amount: "50000000", signature: "s" } }];
  st.dollarCalls = 0;
  st.signOut = { ok: true };
  st.dollarBodies = [];
  vi.stubGlobal("fetch", async (url: string, init?: { body?: unknown }) => {
    expect(url).toBe("/api/test-dollars/signup");
    st.dollarBodies.push(JSON.parse(String(init?.body)));
    st.dollarCalls++;
    if (st.dollars === "network") throw new Error("offline");
    const a = st.dollars[Math.min(st.dollarCalls - 1, st.dollars.length - 1)]!;
    return respond(a.status, a.body);
  });
});

/** The passkey wallet's LazorKit account the fake wallet reports (any account name; the route checks it, not this). */
const WALLET_ACCOUNT = "WaLLetAccount1111111111111111111111111111111";

describe("createWallet (setup)", () => {
  it("asks for the sign-up test dollars naming the passkey wallet's account (Codex deposit r1 P1)", async () => {
    expect(await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).toMatchObject({ ok: true });
    expect(st.dollarBodies).toEqual([{ wallet: WALLET_ACCOUNT }]);
  });

  it("makes the wallet, stores it, makes the profile with the chosen order, stores settings, asks for test dollars", async () => {
    const r = await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    expect(r).toEqual({ ok: true, address: ADDR });
    expect(st.tables.wallets).toMatchObject({ address: ADDR });
    const c = await readChainProfile(ADDR);
    expect(c).toEqual({ ok: true, data: { shares: { bills: 40, tax: 15, goals: 10, buffer: 5, spend: 30 }, order: ["goals", "bills", "tax", "buffer"] } });
    expect(st.tables.profiles).toMatchObject({ country: "NG", currency: "NGN", funding_order: ["goals", "bills", "tax", "buffer"] });
    expect(st.sends).toBe(1);
    expect(st.dollarCalls).toBe(1);
  });

  it("running it again does not make a second profile and the server is asked once more (it answers already sent)", async () => {
    await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    st.dollars = [{ status: 409, body: { ok: false, message: MESSAGES.alreadySignup } }];
    st.dollarCalls = 0;
    const r = await createWallet({ ...profile, fundingOrder: ["bills", "tax", "goals", "buffer"] });
    expect(r).toEqual({ ok: true, address: ADDR });
    expect(st.sends).toBe(1); // no second initProfile
    // the chain is the truth: the earlier order is what is stored
    expect(st.tables.profiles).toMatchObject({ funding_order: ["goals", "bills", "tax", "buffer"] });
  });

  it("a cancelled passkey stops before anything is stored", async () => {
    st.walletCreate = "fail";
    expect(await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).toEqual({ ok: false, reason: "Passkey cancelled." });
    expect(st.upserts).toHaveLength(0);
    expect(st.dollarCalls).toBe(0);
  });

  // CHANGED (12 Dec): the test dollars, with the SOL for the profile's deposit, are asked for before the profile is sent.
  it("a failed profile send fails with its reason and stores no settings, after the test dollars were asked for; retrying finishes", async () => {
    st.sendMode = "fail";
    const r = await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    expect(r).toEqual({ ok: false, reason: "The wallet could not send that." });
    expect(st.tables.profiles).toBeUndefined();
    expect(st.dollarCalls).toBe(1);
    st.sendMode = "ok";
    expect(await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).toEqual({ ok: true, address: ADDR });
  });

  it("a send that landed but was reported failed is found on the chain, not sent twice", async () => {
    st.sendMode = "lands-then-fails";
    const r = await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    expect(r.ok).toBe(true);
    expect(st.sends).toBe(1);
  });

  it("test dollars that could not be reached fail the setup so a retry asks again; a final refusal does not", async () => {
    st.dollars = "network";
    const r = await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/test dollars/);
    st.dollars = [{ status: 503, body: { ok: false, message: MESSAGES.busy } }];
    expect((await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).ok).toBe(false);
    st.dollars = [{ status: 503, body: { ok: false, message: MESSAGES.unavailable } }];
    expect((await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).ok).toBe(true);
    st.dollars = [{ status: 409, body: { ok: false, message: MESSAGES.signupCap(7200) } }];
    expect((await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).ok).toBe(true);
  });

  it("when the network cannot be read it fails and sends nothing", async () => {
    st.rpcDown = true;
    const r = await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    expect(r.ok).toBe(false);
    expect(st.sends).toBe(0);
  });

  // CHANGED (12 Dec): the test dollars come before the settings now, so they were already asked for.
  it("a failed settings store fails the setup", async () => {
    st.failUpsert = "profiles";
    const r = await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    expect(r.ok).toBe(false);
    expect(st.dollarCalls).toBe(1);
  });

  it("asks for the test dollars (which bring the deposit SOL) before the profile is sent; a retryable failure sends no profile", async () => {
    st.dollars = "network";
    expect((await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).ok).toBe(false);
    expect(st.sends).toBe(0);
    expect(st.tables.profiles).toBeUndefined();
  });

  it("refuses a malformed order or country before the passkey is touched", async () => {
    expect((await createWallet({ country: "NG", currency: "NGN", fundingOrder: ["bills", "bills", "tax", "buffer"] })).ok).toBe(false);
    expect((await createWallet({ country: "ZZ" as never, currency: "NGN", fundingOrder: ["bills", "tax", "goals", "buffer"] })).ok).toBe(false);
    expect(st.upserts).toHaveLength(0);
  });
});

describe("saveSplit, saveFundingOrder", () => {
  const set = async () => {
    await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    st.sends = 0;
    st.upserts = [];
  };

  it("changes the split on chain, then stores it", async () => {
    await set();
    const shares = { bills: 50, tax: 20, goals: 10, buffer: 5, spend: 15 };
    expect(await saveSplit(shares)).toEqual({ ok: true, shares });
    expect(st.sends).toBe(1);
    const c = await readChainProfile(ADDR);
    expect(c.ok && c.data?.shares).toEqual(shares);
    expect(c.ok && c.data?.order).toEqual(["goals", "bills", "tax", "buffer"]); // order untouched
    expect(st.tables.profiles).toMatchObject({ split_shares: shares });
  });

  it("changes the order on chain keeping the split", async () => {
    await set();
    const order = ["tax", "buffer", "bills", "goals"] as const;
    expect(await saveFundingOrder([...order])).toEqual({ ok: true, order: [...order] });
    const c = await readChainProfile(ADDR);
    expect(c.ok && c.data?.order).toEqual([...order]);
    expect(c.ok && c.data?.shares.bills).toBe(40);
  });

  it("a failed send changes nothing in storage and keeps the old split message", async () => {
    await set();
    st.sendMode = "fail";
    const r = await saveSplit({ bills: 50, tax: 20, goals: 10, buffer: 5, spend: 15 });
    expect(r).toEqual({ ok: false, reason: "The wallet could not send that." });
    expect(st.upserts).toHaveLength(0);
  });

  it("a store failure after the chain took it says the change was made, and a retry stores it without a second signature", async () => {
    await set();
    const shares = { bills: 50, tax: 20, goals: 10, buffer: 5, spend: 15 };
    st.failUpsert = "profiles";
    const r = await saveSplit(shares);
    expect(!r.ok && r.reason).toMatch(/was made/);
    st.failUpsert = null;
    st.sends = 0;
    expect(await saveSplit(shares)).toEqual({ ok: true, shares });
    expect(st.sends).toBe(0);
    expect(st.tables.profiles).toMatchObject({ split_shares: shares });
  });

  it("refuses shares over 100 percent and fractions without signing", async () => {
    await set();
    expect((await saveSplit({ bills: 90, tax: 20, goals: 0, buffer: 0, spend: 0 })).ok).toBe(false);
    expect((await saveSplit({ bills: 10.5, tax: 20, goals: 0, buffer: 0, spend: 0 })).ok).toBe(false);
    expect((await saveFundingOrder(["bills", "bills", "tax", "goals"])).ok).toBe(false);
    expect(st.sends).toBe(0);
  });

  it("refuses to sign with a passkey that is not this account's wallet", async () => {
    await set();
    st.connectAs = other.publicKey.toBase58();
    const r = await saveSplit({ bills: 50, tax: 20, goals: 10, buffer: 5, spend: 15 });
    expect(!r.ok && r.reason).toMatch(/passkey/);
    expect(st.sends).toBe(0);
  });

  it("says to finish setup when no wallet is stored", async () => {
    const r = await saveSplit({ bills: 50, tax: 20, goals: 10, buffer: 5, spend: 15 });
    expect(!r.ok && r.reason).toMatch(/Finish setting up/);
  });
});

describe("wording", () => {
  it("the final answers are the route's own messages", () => {
    const m = MESSAGES;
    expect([...FINAL_ANSWERS].sort()).toEqual([m.unavailable, m.alreadySignup, m.pending, m.held, m.noEmail, m.globalCap, m.capPending].sort());
    expect(m.signupCap(null).startsWith("We've reached today's limit for new test dollar accounts.")).toBe(true);
  });
});

describe("saveCountry, signOut", () => {
  it("stores the country and returns its option", async () => {
    const r = await saveCountry("IN");
    expect(r.ok && r.country.currency).toBe("INR");
    expect(st.tables.profiles).toMatchObject({ country: "IN", currency: "INR" });
  });
  it("refuses an unknown country and reports a store failure", async () => {
    expect((await saveCountry("ZZ" as never)).ok).toBe(false);
    st.failUpsert = "profiles";
    const r = await saveCountry("GB");
    expect(!r.ok && r.reason).toBeTruthy();
  });
  it("signOut resolves, and throws the reason if even the local sign-out failed", async () => {
    await expect(signOut()).resolves.toBeUndefined();
    st.signOut = { ok: false, reason: "We could not sign you out. Try again." };
    await expect(signOut()).rejects.toThrow("We could not sign you out");
  });
});
