// Adversary round 7 against the pay routes (unit d92204d). Each test names the spec rule it checks.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, createGoal, initProfile, openInvoice, payInvoice, profilePda } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { shownName } from "../src/lib/pay/build";
import { handleBuild, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

const record = (wallet: string): PublicInvoiceRecord => ({
  state: "open", id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "NGN", total: 1, dueDate: "2026-12-20",
  issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: "Ada", city: null, wallet },
});

type Put = (a: PublicKey, o: PublicKey, d: Uint8Array) => void;
function put(chain: Chain, a: PublicKey, o: PublicKey, d: Uint8Array) {
  (chain as unknown as { put: Put }).put(a, o, d);
}
function fund(chain: Chain, wallet: PublicKey, amount: bigint) {
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  wallet.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(amount, 64);
  d[108] = 1;
  put(chain, associatedTokenAddress(wallet, DEVNET_MINT), TOKEN_PROGRAM_ID, d);
}
function world(amount = 100n * USDC) {
  const chain = new Chain();
  chain.svm.airdrop(sponsor.publicKey.toBase58() as never, 10_000_000_000n as never);
  const owner = Keypair.generate();
  chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(UUID), amount }), [owner]);
  const reader: ChainReader = {
    async getAccounts(keys) {
      return keys.map((k) => {
        const a = chain.svm.getAccount(k.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array; programAddress: string };
        return a.exists ? { owner: new PublicKey(a.programAddress), data: a.data } : null;
      });
    },
    async latestBlockhash() {
      return chain.svm.latestBlockhash();
    },
  };
  return { chain, owner, reader };
}

const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
const post = (account: string, ip: string) => new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account }), headers: { "x-real-ip": ip } });
const deps = (over: Partial<PayDeps>): PayDeps => ({
  lookup: async () => ({ ok: true, data: record(Keypair.generate().publicKey.toBase58()) }),
  config: () => loadPayConfig(env),
  reader: () => ({ getAccounts: async () => [], latestBlockhash: async () => "" }),
  limits: testLimits(), // setup change: limits are counted in the database now, shared by every deps
  ...over,
});


/** A profile that has created and closed `ids` goals: next_goal_id written straight into the profile (that many create/close pairs would take far longer). */
function ageProfile(w: ReturnType<typeof world>, ids: number) {
  const profileAddr = profilePda(w.owner.publicKey)[0];
  const acct = w.chain.svm.getAccount(profileAddr.toBase58() as never) as unknown as { data: Uint8Array; programAddress: string };
  const data = Buffer.from(acct.data);
  // layout: 8 discriminator, 3 keys, 4 u16 shares, 4 u8 order, 4 u64 targets, 5 u64 balances, then next_goal_id, goal_count
  data.writeUInt32LE(ids, 8 + 96 + 8 + 4 + 32 + 40);
  put(w.chain, profileAddr, new PublicKey(acct.programAddress), data);
}

describe("adversary round 7", () => {
  afterEach(() => vi.useRealTimers());

  // Spec: "A request that ... makes unbounded database or RPC calls" is a win, and "a refused request ... costs the
  // sponsor nothing". The owner of an invoice is the one who decides how many goal ids their profile has used (create
  // and close, again and again), and build.ts reads every id back to 0, 100 per RPC call, BEFORE it looks at the payer's
  // dollars. So a payer with no dollars (a refusal that needs one read) still makes a call per 100 ids of the owner's
  // history, up to 20 seconds of them (about 1,000 calls for 100,000 ids here), and answers "network" or the wrong
  // reason instead of "no dollars". Here: 20,000 used ids, one live goal (goal 0), a payer who holds nothing.
  it("a payer with no dollars is refused after a handful of RPC calls, however old the owner's goal ids are", async () => {
    const w = world();
    w.chain.setTime(1_000_000n);
    w.chain.send(createGoal({ payer: w.chain.sponsor.publicKey, owner: w.owner.publicKey, goalId: 0, target: 50n * USDC, unlockAt: 0n }), [w.owner]);
    ageProfile(w, 20_000);
    let calls = 0;
    const reader: ChainReader = { ...w.reader, getAccounts: async (k) => (calls++, w.reader.getAccounts(k)) };
    const d = deps({ reader: () => reader, lookup: async () => ({ ok: true, data: record(w.owner.publicKey.toBase58()) }) });
    const res = await handleBuild("pay", UUID, post(Keypair.generate().publicKey.toBase58(), "198.51.100.7"), d);
    expect(res.status).toBe(409);
    expect(calls).toBeLessThanOrEqual(10);
  }, 60_000);

  // Spec: "Nothing in an invoice's text can make the wallet's message read otherwise than the real amount and
  // recipient." shownName's own comment (build.ts) says the name has "no quote marks of any kind (so it cannot close the
  // quotes around it)". The Unicode characters named "... QUOTATION MARK" (Unicode 15.0, unicodedata.name) that its
  // pattern misses are listed here; a name made of them can fake a closing and an opening quote inside the real pair,
  // so the message reads as a different sentence about a different recipient and amount.
  const QUOTE_MARKS = [
    0x275b, 0x275c, 0x275d, 0x275e, 0x275f, 0x2760, 0x276e, 0x276f, 0x2e42, 0x301d, 0x301e, 0x301f, 0x1f676, 0x1f677, 0x1f678,
  ].map((c) => String.fromCodePoint(c));
  it("a name cannot carry any character named QUOTATION MARK into the wallet's message", () => {
    const kept = QUOTE_MARKS.filter((q) => shownName(`Ada${q}`).includes(q)).map((q) => "U+" + q.codePointAt(0)!.toString(16));
    expect(kept).toEqual([]);
  });

  it("end to end: a name with a fake closing and opening quote does not reach the wallet's message", async () => {
    const w = world(500n * USDC);
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 900n * USDC);
    const hostile = { ...record(w.owner.publicKey.toBase58()), from: { name: "Ada\u301e, 1.00 dollars to \u301dBob", city: null, wallet: w.owner.publicKey.toBase58() } } as PublicInvoiceRecord;
    const d = deps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: hostile }) });
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "198.51.100.7"), d);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.message).not.toMatch(/[\u301d\u301e\u301f]/);
  });

  // Spec: "they answer within serverless limits (60 seconds)". Each dependency has its own deadline (Supabase 10 s, one
  // RPC call 15 s, goal scan starts new rounds until 20 s), but the deadlines add up instead of sharing one budget:
  // lookup, then the first read, then a scan whose last round can start at 19.9 s and run 15 s more, then the
  // blockhash. Every call below answers inside its own deadline (9.9 s, 14.9 s each) and a goal that sits 500 ids
  // down, which any owner can arrange, needs a second round: the request ends after about 69 s of waiting.
  it("a request whose every dependency answers inside its own deadline still ends within 60 seconds", async () => {
    const w = world();
    w.chain.setTime(1_000_000n);
    w.chain.send(createGoal({ payer: w.chain.sponsor.publicKey, owner: w.owner.publicKey, goalId: 0, target: 50n * USDC, unlockAt: 0n }), [w.owner]);
    ageProfile(w, 1_000);
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 900n * USDC);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const slow: ChainReader = {
      getAccounts: async (k) => (await sleep(14_900), w.reader.getAccounts(k)),
      latestBlockhash: async () => (await sleep(14_900), w.reader.latestBlockhash()),
    };
    const d = deps({ reader: () => slow, lookup: async () => (await sleep(9_900), { ok: true, data: record(w.owner.publicKey.toBase58()) }) });
    const t0 = performance.now();
    const pending = handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "198.51.100.7"), d);
    let done = false;
    void pending.then(() => (done = true));
    for (let i = 0; i < 400 && !done; i++) await vi.advanceTimersByTimeAsync(500);
    await pending;
    expect(performance.now() - t0).toBeLessThanOrEqual(60_000);
  }, 60_000);
});
