// Adversary round 1 on "setup puts the sign-up test dollars into Spend" (commit 1602735, branch build/tax-page).
// Spec: the brief for this round (setup moves at most the 50 sign-up test dollars, safe to run again, never a failure
// with a false reason; the owner's own deposit is not income and every screen tells the truth about it).
// Part 1 runs setup over the real pockets program (LiteSVM), faked like services-account-flow.test.ts. Part 2 reads Home
// and Activity from a history that holds the owner's own deposit.
import { Keypair, type TransactionInstruction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { decodeProfile, profilePda } from "@pawket/pockets-client";
import { Chain } from "../../../packages/pockets-client/test/harness";
import { TEST_DOLLAR_MINT } from "../src/lib/testdollars/config";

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

const setUp = () => createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] });
const ata = () => getAssociatedTokenAddressSync(TEST_DOLLAR_MINT, owner.publicKey, true);
const hold = (amount: bigint) => {
  const from = chain.svm.getAccount(chain.tokenAccount(owner.publicKey, amount).toBase58() as never) as unknown as { data: Uint8Array };
  chain.svm.setAccount({ ...from, address: ata().toBase58() } as never);
};
const balances = () => decodeProfile(Buffer.from(chain.data(profilePda(owner.publicKey)[0])!)).balances;

describe("setup never reports a failure with a false reason (spec 3)", () => {
  it("the dollars' own transaction landed but was reported failed: setup finds them in Spend instead of saying they are not", async () => {
    expect((await setUp()).ok).toBe(true); // pockets made, no test dollars in the wallet yet
    hold(50_000_000n);
    st.sendMode = "lands-then-fails";
    const r = await setUp();
    // control: the chain really has the dollars in Spend now
    expect(balances()[4]).toBe(50_000_000n);
    expect(r, "told 'your test dollars aren't in them yet' while they are").toEqual({ ok: true, address: ADDR });
  });
});

// Held after 15 Dec (.claude/reviews/held-tests): setup run again after the dollars were taken back out (needs a stored marker).

/* ---------------------------------------------------------------- the read side: Home and Activity */

import { PublicKey } from "@solana/web3.js";
import { DEVNET_MINT, U64_MAX, vaultPda } from "@pawket/pockets-client";
import type { StoredProfile } from "../src/lib/data/profile";
import { buildActivity, buildHome, type Context } from "../src/lib/services/read/build";

const OWNER = Keypair.generate().publicKey;
const NOW = new Date("2026-12-15T12:00:00Z");
const [PROFILE] = profilePda(OWNER);
const stored: StoredProfile = {
  country: "NG", currency: "NGN", displayName: "Ada", city: null, fundingOrder: ["bills", "tax", "goals", "buffer"], splitShares: null,
  taxPercentOverride: null, earner: "unsure", accountant: null, showLocal: true, remindInMarch: false, weeklyUpdate: true,
};
/** a new account: the 50 sign-up test dollars went from the owner's own wallet into Spend (setup's deposit) and nothing else happened */
const newAccount = (): Context => ({
  now: NOW,
  user: { name: null, email: "", createdAt: null },
  stored,
  wallet: OWNER.toBase58(),
  pockets: {
    profileKey: PROFILE,
    vaultKey: vaultPda(PROFILE)[0],
    vaultBase: 0n,
    profile: { owner: OWNER, mint: DEVNET_MINT, vault: vaultPda(PROFILE)[0], sharesBps: [3000, 1500, 1000, 1000], order: [0, 1, 2, 3], targets: [U64_MAX, U64_MAX, U64_MAX, U64_MAX], balances: [0n, 0n, 0n, 0n, 50_000_000n], goals: [] } as never,
  },
  history: [{
    signature: "sig0",
    blockTime: Date.parse("2026-12-15T09:00:00Z") / 1000,
    index: 0,
    event: { name: "PaymentSplit", profile: PROFILE, invoice: null, payer: new PublicKey(OWNER), amount: 50_000_000n, bills: 0n, tax: 0n, goals: 0n, buffer: 0n, spend: 50_000_000n, goalFills: [] },
  }],
  historyNext: null,
  tags: [],
  invoices: [],
  openInvoices: new Map(),
  rate: { usdcToLocal: 1500, source: "CoinGecko", at: NOW.toISOString() },
  rateAt: () => 1450,
});

describe("a screen says something false about the owner's own deposit (spec 5)", () => {
  it("Home's Money in shows nothing for the month a new person only moved their own test dollars in", () => {
    const home = buildHome(newAccount());
    expect(home.availableUsdc, "control: the dollars are in Spend").toBe(50);
    expect(home.moneyIn.thisMonthUsdc, "'Money in: 50 USDC this month' for money that came from their own wallet").toBe(0);
  });
  it("Activity's 'Came in' and 'Kept so far' for the month do not count the owner's own deposit", () => {
    const page = buildActivity(newAccount());
    expect(page.items[0].counterparty, "control: the row is the own deposit").toBe("Your own wallet");
    expect(page.month.inUsdc, "'Came in 50' for money moved from their own wallet").toBe(0);
  });
});
