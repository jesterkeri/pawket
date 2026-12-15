// Account setup and the settings writes, end to end over the real pockets program (LiteSVM), with the passkey wallet,
// Supabase and the test dollar route faked. Each retry test checks nothing is made or granted twice.
import { Keypair, type TransactionInstruction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { decodeProfile, profilePda } from "@pawket/pockets-client";
import { Chain } from "../../../packages/pockets-client/test/harness";
import { SIGNUP_GRANT, TEST_DOLLAR_MINT } from "../src/lib/testdollars/config";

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
  /** instructions one transaction has room for, as when the browser pads the passkey's data */
  room: 9,
  sends: 0,
  rpcDown: false,
  dollars: [] as { status: number; body: unknown }[] | "network",
  dollarCalls: 0,
  dollarBodies: [] as unknown[],
  /** what the passkey was asked to sign, and the bodies the link routes got */
  signed: [] as string[],
  signFails: false,
  disconnects: 0,
  linkStarts: [] as unknown[],
  links: [] as Record<string, unknown>[],
  /** the link route's answer; null links the wallet */
  linkAnswer: null as null | { status: number; body: unknown },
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
    createWallet: async () => (st.walletCreate === "ok" ? { ok: true, address: owner.publicKey.toBase58(), account: WALLET_ACCOUNT, credentialId: CREDENTIAL } : { ok: false, reason: "Passkey cancelled." }),
    disconnectWallet: async () => {
      st.disconnects++;
    },
    signMessage: async (message: string) => {
      st.signed.push(message);
      return st.signFails ? { ok: false, reason: "Passkey cancelled." } : { ok: true, signed: SIGNED };
    },
    connectWallet: async () => ({ ok: true, address: st.connectAs }),
    signAndSend: async (ix: TransactionInstruction[]) => {
      st.sends++;
      if (ix.length > st.room) return { ok: false, reason: "Too large.", tooLarge: true };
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
  st.room = 9;
  st.sends = 0;
  st.rpcDown = false;
  st.dollars = [{ status: 200, body: { ok: true, amount: "50000000", signature: "s" } }];
  st.dollarCalls = 0;
  st.signOut = { ok: true };
  st.dollarBodies = [];
  st.signed = [];
  st.signFails = false;
  st.disconnects = 0;
  st.linkStarts = [];
  st.links = [];
  st.linkAnswer = null;
  vi.stubGlobal("fetch", async (url: string, init?: { body?: unknown }) => {
    // the link routes, as the server answers them: a challenge, then the link (stored as the server stores it)
    if (url === "/api/wallet/link/start") {
      st.linkStarts.push(JSON.parse(String(init?.body)));
      return respond(200, { ok: true, nonce: NONCE, message: WORDS });
    }
    if (url === "/api/wallet/link") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      st.links.push(body);
      if (st.linkAnswer) return respond(st.linkAnswer.status, st.linkAnswer.body);
      st.tables.wallets = { address: body.address };
      return respond(200, { ok: true, address: body.address });
    }
    expect(url).toBe("/api/test-dollars/signup");
    st.dollarBodies.push(init?.body ?? null);
    st.dollarCalls++;
    if (st.dollars === "network") throw new Error("offline");
    const a = st.dollars[Math.min(st.dollarCalls - 1, st.dollars.length - 1)]!;
    return respond(a.status, a.body);
  });
});

/** The passkey wallet's LazorKit account the fake wallet reports (any account name; the route checks it, not this). */
const WALLET_ACCOUNT = "WaLLetAccount1111111111111111111111111111111";
const CREDENTIAL = "Y3JlZGVudGlhbA==";
const NONCE = "8a4b1c2d-0000-4000-8000-000000000001";
const WORDS = `Pawket: link this wallet to your Pawket account.\nCode: ${NONCE}`;
const SIGNED = { signature: "c2ln", clientDataJsonBase64: "Y2Q=", authenticatorDataBase64: "YWQ=" };

describe("createWallet (setup)", () => {
  // CHANGED (wallet link, Codex deposit r2 P1): the wallet is linked on proof first, and the test dollars request
  // names nothing (the server sends them to the linked wallet).
  it("links the wallet with the passkey's signature over the server's own words, then asks for the test dollars with no body", async () => {
    expect(await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).toMatchObject({ ok: true });
    // CHANGED (adversary sign-in r20): both link requests name the account setup is for, so the server links nothing
    // for another account signed in meanwhile
    expect(st.linkStarts).toEqual([{ user: "u1", address: ADDR, account: WALLET_ACCOUNT }]);
    expect(st.signed).toEqual([WORDS]);
    expect(st.links).toEqual([{ user: "u1", address: ADDR, account: WALLET_ACCOUNT, nonce: NONCE, credentialId: CREDENTIAL, ...SIGNED }]);
    expect(st.dollarBodies).toEqual([null]);
  });

  it("a wallet already linked to the account is not signed for again", async () => {
    await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    expect(st.signed).toHaveLength(1);
    expect(st.links).toHaveLength(1);
  });

  it("a wallet linked to another account stops setup with the server's words and how to make a separate one, forgets the wallet here, and asks for no test dollars", async () => {
    const taken = "This wallet is already linked to another Pawket account. Sign in to that account, or set up a separate wallet for this one.";
    st.linkAnswer = { status: 409, body: { ok: false, message: taken } };
    const r = await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(new RegExp(`^${taken.replace(/[.]/g, "\\.")} To make a separate wallet, press Try again`));
    expect(st.disconnects).toBe(1);
    expect(st.tables.wallets).toBeUndefined();
    expect(st.dollarCalls).toBe(0);
    expect(st.sends).toBe(0);
  });

  it("a cancelled signature stops setup before anything is linked or asked for", async () => {
    st.signFails = true;
    expect(await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).toEqual({ ok: false, reason: "Passkey cancelled." });
    expect(st.links).toHaveLength(0);
    expect(st.dollarCalls).toBe(0);
    // the wallet is forgotten here, so trying again asks for a passkey (one left connected by someone else, say)
    expect(st.disconnects).toBe(1);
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

  // CHANGED (sign-in r8): a changed order is sent and stored, not dropped
  it("running it again does not make a second profile, sends a changed order, and the server is asked once more (it answers already sent)", async () => {
    await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
    st.dollars = [{ status: 409, body: { ok: false, message: MESSAGES.alreadySignup } }];
    st.dollarCalls = 0;
    const r = await createWallet({ ...profile, fundingOrder: ["bills", "tax", "goals", "buffer"] });
    expect(r).toEqual({ ok: true, address: ADDR });
    expect(st.sends).toBe(2); // no second initProfile; one setSplit for the new order
    expect((await readChainProfile(ADDR)).ok && (await readChainProfile(ADDR))).toMatchObject({ data: { order: ["bills", "tax", "goals", "buffer"] } });
    expect(st.tables.profiles).toMatchObject({ funding_order: ["bills", "tax", "goals", "buffer"] });
    // the same order again sends nothing
    await createWallet({ ...profile, fundingOrder: ["bills", "tax", "goals", "buffer"] });
    expect(st.sends).toBe(2);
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

describe("the sign-up test dollars end in Spend, where Home shows them", () => {
  const setUp = () => createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
  const ata = () => getAssociatedTokenAddressSync(TEST_DOLLAR_MINT, owner.publicKey, true);
  /** what the sign-up grant leaves in the wallet */
  const hold = (amount: bigint) => {
    const from = chain.svm.getAccount(chain.tokenAccount(owner.publicKey, amount).toBase58() as never) as unknown as { data: Uint8Array };
    chain.svm.setAccount({ ...from, address: ata().toBase58() } as never);
  };
  const balances = () => decodeProfile(Buffer.from(chain.data(profilePda(owner.publicKey)[0])!)).balances;

  it("in the same transaction as the pockets: all of it in Spend, one prompt, the wallet emptied", async () => {
    hold(50_000_000n);
    expect(await setUp()).toEqual({ ok: true, address: ADDR });
    expect(st.sends).toBe(1);
    expect(balances()).toEqual([0n, 0n, 0n, 0n, 50_000_000n]);
    expect(chain.tokenBalance(ata())).toBe(0n);
  });

  it("in a transaction of its own when the two do not fit in one, and running setup again moves nothing twice", async () => {
    hold(50_000_000n);
    st.room = 1;
    expect(await setUp()).toEqual({ ok: true, address: ADDR });
    expect(st.sends).toBe(3);
    expect(balances()[4]).toBe(50_000_000n);
    expect(await setUp()).toEqual({ ok: true, address: ADDR });
    expect(st.sends).toBe(3);
  });

  it("moves no more than the sign-up grant from a wallet that holds more", async () => {
    hold(80_000_000n);
    expect((await setUp()).ok).toBe(true);
    expect(balances()[4]).toBe(SIGNUP_GRANT);
    expect(chain.tokenBalance(ata())).toBe(30_000_000n);
  });

  it("a move that fails after the pockets were made says so, keeps the settings, and Try again finishes it", async () => {
    await setUp(); // made with no test dollars yet
    hold(50_000_000n);
    st.sendMode = "fail";
    expect(await setUp()).toEqual({ ok: false, reason: "Your pockets are ready, but your test dollars aren’t in them yet. The wallet could not send that." });
    expect(st.tables.profiles).toMatchObject({ country: "NG" });
    st.sendMode = "ok";
    expect((await setUp()).ok).toBe(true);
    expect(balances()[4]).toBe(50_000_000n);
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
    // the wallet this browser keeps connected is forgotten, so the next account here is not handed it
    expect(st.disconnects).toBe(1);
    st.signOut = { ok: false, reason: "We could not sign you out. Try again." };
    await expect(signOut()).rejects.toThrow("We could not sign you out");
  });
});
