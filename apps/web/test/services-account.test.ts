// The account service's server actions: who the user is, the chain read (against the real program in LiteSVM), and the stores.
import { Keypair, PublicKey } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initProfile, profilePda, setSplit } from "@pawket/pockets-client";
import { Chain } from "../../../packages/pockets-client/test/harness";

const fake = {
  user: null as Record<string, unknown> | null,
  authError: null as unknown,
  tables: {} as Record<string, unknown>,
  upserts: [] as { table: string; row: Record<string, unknown> }[],
  chain: null as Chain | null,
  rpcDown: false,
};

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: fake.user }, error: fake.authError }) },
    from: (table: string) => {
      const result = { data: fake.tables[table] ?? null, error: null };
      const q: Record<string, unknown> = {};
      for (const m of ["select", "delete", "eq"]) q[m] = () => q;
      q.upsert = (row: Record<string, unknown>) => {
        fake.upserts.push({ table, row });
        fake.tables[table] = row;
        return q;
      };
      q.maybeSingle = async () => result;
      q.single = async () => ({ data: fake.tables[table], error: null });
      return q;
    },
  }),
}));

vi.mock("@solana/web3.js", async (orig) => {
  const real = await orig<typeof import("@solana/web3.js")>();
  class Connection {
    async getAccountInfo(k: PublicKey) {
      if (fake.rpcDown) throw new Error("down");
      // the account as the chain holds it, its owner included (the read tells a made profile from lamports sent ahead)
      const a = fake.chain!.svm.getAccount(k.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array; programAddress: string; lamports: bigint };
      return a.exists ? { data: Buffer.from(a.data), lamports: Number(a.lamports), owner: new real.PublicKey(a.programAddress), executable: false } : null;
    }
  }
  return { ...real, Connection };
});

import { getSessionUser, loadAccount, readChainProfile, storeCountry, storeSetup, storeSplit } from "../src/lib/services/account/actions";
import { DEFAULT_SHARES, bpsToShares, orderToIndexes, sharesToBps } from "../src/lib/services/account/convert";
import { ACCOUNT_CHANGED, WALLET_CHANGED } from "../src/lib/services/account/messages";

const chain = new Chain();
const owner = Keypair.generate();
chain.svm.airdrop(owner.publicKey.toBase58() as never, 5_000_000_000n as never);

beforeEach(() => {
  fake.user = { id: "u1", email: "ada@gmail.com", app_metadata: {}, user_metadata: {} };
  fake.authError = null;
  fake.tables = {};
  fake.upserts = [];
  fake.chain = chain;
  fake.rpcDown = false;
});

describe("getSessionUser", () => {
  it("uses the Google profile name", async () => {
    fake.user = { id: "u1", email: "ada@gmail.com", app_metadata: { provider: "google" }, user_metadata: { full_name: "Ada Okafor" } };
    expect(await getSessionUser()).toEqual({ name: "Ada Okafor", email: "ada@gmail.com" });
  });
  it("falls back to the name field, then the email's first part, never invents one", async () => {
    fake.user = { id: "u1", email: "ada@gmail.com", app_metadata: {}, user_metadata: { name: " Ada " } };
    expect((await getSessionUser())?.name).toBe("Ada");
    fake.user = { id: "u1", email: "ada.okafor@gmail.com", app_metadata: {}, user_metadata: {} };
    expect((await getSessionUser())?.name).toBe("ada.okafor");
  });
  it("names a demo account as one, even when its metadata carries a Google-looking name", async () => {
    fake.user = { id: "u1", email: "judge-ab12@demo.pawket.app", app_metadata: { demo: true }, user_metadata: { full_name: "Ada Okafor" } };
    expect(await getSessionUser()).toEqual({ name: "Demo account", email: "judge-ab12@demo.pawket.app" });
  });
  it("is null when signed out or the auth service errors", async () => {
    fake.user = null;
    expect(await getSessionUser()).toBeNull();
    fake.user = { id: "u1", email: "a@b.c" };
    fake.authError = { status: 500 };
    expect(await getSessionUser()).toBeNull();
  });
});

describe("readChainProfile", () => {
  it("is null data before the profile exists, then the real split and order", async () => {
    const r0 = await readChainProfile(owner.publicKey.toBase58());
    expect(r0).toEqual({ ok: true, data: null });
    chain.send(initProfile({ payer: owner.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [2, 0, 1, 3] }), [owner]);
    const r = await readChainProfile(owner.publicKey.toBase58());
    expect(r).toEqual({ ok: true, data: { shares: { bills: 40, tax: 15, goals: 10, buffer: 5, spend: 30 }, order: ["goals", "bills", "tax", "buffer"] } });
    chain.send(setSplit({ owner: owner.publicKey, shares: [5000, 0, 0, 0], order: [0, 1, 2, 3] }), [owner]);
    const r2 = await readChainProfile(owner.publicKey.toBase58());
    expect(r2.ok && r2.data?.shares.bills).toBe(50);
  });
  it("SOL sent to the profile's address before it is made: still no profile, and the program makes it there", async () => {
    const o3 = Keypair.generate();
    chain.svm.airdrop(o3.publicKey.toBase58() as never, 5_000_000_000n as never);
    chain.svm.airdrop(profilePda(o3.publicKey)[0].toBase58() as never, 890_880n as never);
    expect(await readChainProfile(o3.publicKey.toBase58())).toEqual({ ok: true, data: null });
    chain.send(initProfile({ payer: o3.publicKey, owner: o3.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [2, 0, 1, 3] }), [o3]);
    expect(await readChainProfile(o3.publicKey.toBase58())).toMatchObject({ ok: true, data: { order: ["goals", "bills", "tax", "buffer"] } });
  });
  it("refuses a split that is not whole percents instead of rounding it", async () => {
    const o2 = Keypair.generate();
    chain.svm.airdrop(o2.publicKey.toBase58() as never, 5_000_000_000n as never);
    chain.send(initProfile({ payer: o2.publicKey, owner: o2.publicKey, cluster: "devnet", shares: [3333, 0, 0, 0], order: [0, 1, 2, 3] }), [o2]);
    const r = await readChainProfile(o2.publicKey.toBase58());
    expect(r.ok).toBe(false);
  });
  it("says so plainly when the network cannot be reached, and rejects a bad address", async () => {
    fake.rpcDown = true;
    const r = await readChainProfile(owner.publicKey.toBase58());
    expect(r).toEqual({ ok: false, reason: "We can't reach the network right now. Try again in a moment." });
    expect((await readChainProfile("nope")).ok).toBe(false);
  });
  it("profile PDA used is the one for the owner", () => {
    expect(profilePda(owner.publicKey)[0].toBase58()).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  });
});

describe("conversion", () => {
  it("round trips percents and refuses what the program would", () => {
    expect(sharesToBps(DEFAULT_SHARES)).toEqual([4000, 1500, 1000, 500]);
    expect(bpsToShares([4000, 1500, 1000, 500])).toEqual(DEFAULT_SHARES);
    expect(sharesToBps({ ...DEFAULT_SHARES, bills: 90 })).toBeNull(); // over 100
    expect(sharesToBps({ ...DEFAULT_SHARES, bills: 40.5 })).toBeNull();
    expect(sharesToBps({ ...DEFAULT_SHARES, tax: -1 })).toBeNull();
    expect(orderToIndexes(["goals", "bills", "tax", "buffer"])).toEqual([2, 0, 1, 3]);
    expect(orderToIndexes(["bills", "bills", "tax", "buffer"])).toBeNull();
    expect(orderToIndexes(["bills", "tax", "goals"])).toBeNull();
  });
});

describe("stores", () => {
  // CHANGED (Codex sign-in r1): storeSetup is bound to the setup attempt's account and its linked wallet
  const bound = { account: "u1", wallet: "W1" };
  it("storeSetup writes country, its currency, order and split", async () => {
    fake.tables.wallets = { address: "W1" };
    const r = await storeSetup({ country: "NG", fundingOrder: ["bills", "tax", "goals", "buffer"], shares: DEFAULT_SHARES, ...bound });
    expect(r.ok).toBe(true);
    expect(fake.upserts[0]!.row).toMatchObject({ country: "NG", currency: "NGN", funding_order: ["bills", "tax", "goals", "buffer"], user_id: "u1" });
  });
  it("storeSetup refuses an unknown country or a bad split without writing", async () => {
    expect((await storeSetup({ country: "ZZ" as never, fundingOrder: ["bills", "tax", "goals", "buffer"], shares: DEFAULT_SHARES, ...bound })).ok).toBe(false);
    expect((await storeSetup({ country: "NG", fundingOrder: ["bills", "bills", "goals", "buffer"], shares: DEFAULT_SHARES, ...bound })).ok).toBe(false);
    expect((await storeSetup({ country: "NG", fundingOrder: ["bills", "tax", "goals", "buffer"], shares: { ...DEFAULT_SHARES, bills: 99 }, ...bound })).ok).toBe(false);
    expect(fake.upserts).toHaveLength(0);
  });
  it("Changing accounts during setup cannot save the first account's wallet settings to the second account", async () => {
    // the browser is now signed in to u2, whose linked wallet is W2: an attempt that began for u1 with W1 saves nothing
    fake.user = { id: "u2", email: "bo@gmail.com", app_metadata: {}, user_metadata: {} };
    fake.tables.wallets = { address: "W2" };
    const r = await storeSetup({ country: "NG", fundingOrder: ["bills", "tax", "goals", "buffer"], shares: DEFAULT_SHARES, account: "u1", wallet: "W1" });
    expect(r).toEqual({ ok: false, reason: ACCOUNT_CHANGED });
    // same account, but its linked wallet is no longer the one this attempt set up
    fake.user = { id: "u1", email: "ada@gmail.com", app_metadata: {}, user_metadata: {} };
    const r2 = await storeSetup({ country: "NG", fundingOrder: ["bills", "tax", "goals", "buffer"], shares: DEFAULT_SHARES, account: "u1", wallet: "W1" });
    expect(r2).toEqual({ ok: false, reason: WALLET_CHANGED });
    expect(fake.upserts).toHaveLength(0);
  });
  // CHANGED (adversary sign-in r22): both now name the account (and, for a split, the wallet) they were made for
  it("storeSplit and storeCountry write only what they were given", async () => {
    fake.tables.wallets = { address: "W1" };
    await storeSplit({ shares: DEFAULT_SHARES, account: "u1", wallet: "W1" });
    expect(Object.keys(fake.upserts[0]!.row).sort()).toEqual(["split_shares", "user_id"]);
    await storeCountry("IN", "u1");
    expect(fake.upserts[1]!.row).toMatchObject({ country: "IN", currency: "INR" });
    expect((await storeCountry("ZZ" as never, "u1")).ok).toBe(false);
    expect((await storeSplit({ account: "u1", wallet: "W1" })).ok).toBe(false);
  });
  it("storeSplit and storeCountry save nothing once another account is signed in", async () => {
    fake.tables.wallets = { address: "W1" };
    expect(await storeSplit({ shares: DEFAULT_SHARES, account: "someone-else", wallet: "W1" })).toEqual({ ok: false, reason: ACCOUNT_CHANGED });
    expect(await storeSplit({ shares: DEFAULT_SHARES, account: "u1", wallet: "W2" })).toEqual({ ok: false, reason: WALLET_CHANGED });
    expect(await storeCountry("IN", "someone-else")).toEqual({ ok: false, reason: ACCOUNT_CHANGED });
    expect(fake.upserts).toHaveLength(0);
  });
  it("loadAccount returns the stored address and profile", async () => {
    fake.tables.wallets = { address: "7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z" };
    const r = await loadAccount();
    expect(r.ok && r.data.address).toBe("7VdixW1QYFxWnu54SoJBSZpgPcj5h7NFcSjxHRofRv9Z");
    expect(r.ok && r.data.profile).toBeNull();
  });
});
