// Round-2 behaviour of the pay routes: limits shared through the database (real migrations in PGlite), the recipient
// always named, smart wallets refused plainly, database and chain amounts agreeing, the RPC's network checked, the
// token-account listing bounded, wording, the time limit and the pay page's devnet note.
// Needs target/deploy/pockets.so (see pay-routes.test.ts).
import { Keypair, PublicKey } from "@solana/web3.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, createGoal, initProfile, openInvoice, profilePda } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import { maxDuration as actionDuration } from "../src/app/api/actions/pay/[id]/route";
import { maxDuration as payDuration } from "../src/app/api/pay/[id]/route";
import { DEVNET_PAY_NOTE, PayNetworkNote } from "../src/app/pay/[id]/PayNetworkNote";
import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import { REASONS } from "../src/lib/pay/build";
import { rpcReader, type ChainReader } from "../src/lib/pay/chain";
import { DEVNET_GENESIS_HASH, LIMIT_CALL_MS, MAINNET_GENESIS_HASH, INFO_LIMIT, loadPayConfig } from "../src/lib/pay/config";
import { BODY_DEADLINE_MS, REQUEST_BUDGET_MS, handleBuild, handleInfo, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import type { LimitStore } from "../src/lib/pay/limits";
import { NetworkMismatch, TokenListIncomplete, onCluster } from "../src/lib/pay/network";
import { limitsFor, pgRpc, testDb, testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
const UNAVAILABLE = "Payments are temporarily unavailable. Please try again in a few minutes.";

afterEach(() => vi.restoreAllMocks());

type Put = (a: PublicKey, o: PublicKey, d: Uint8Array) => void;
const put = (chain: Chain, a: PublicKey, o: PublicKey, d: Uint8Array) => (chain as unknown as { put: Put }).put(a, o, d);
function fund(chain: Chain, wallet: PublicKey, amount: bigint) {
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  wallet.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(amount, 64);
  d[108] = 1;
  put(chain, associatedTokenAddress(wallet, DEVNET_MINT), TOKEN_PROGRAM_ID, d);
}

type Over = { name?: string | null; currency?: "USD" | "NGN"; total?: number };
function world(amount = 100n * USDC) {
  const chain = new Chain();
  chain.svm.airdrop(sponsor.publicKey.toBase58() as never, 10_000_000_000n as never);
  const owner = Keypair.generate();
  chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(UUID), amount }), [owner]);
  const tokens: PublicKey[] = [];
  const reader: ChainReader & { listed?: () => Promise<{ address: PublicKey; account: { owner: PublicKey; data: Uint8Array } }[]> } = {
    async getAccounts(keys) {
      return keys.map((k) => {
        const a = chain.svm.getAccount(k.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array; programAddress: string };
        return a.exists ? { owner: new PublicKey(a.programAddress), data: a.data } : null;
      });
    },
    async latestBlockhash() {
      return chain.svm.latestBlockhash();
    },
    async tokenAccountsOf() {
      return tokens.map((address) => {
        const a = chain.svm.getAccount(address.toBase58() as never) as unknown as { data: Uint8Array; programAddress: string };
        return { address, account: { owner: new PublicKey(a.programAddress), data: a.data } };
      });
    },
  };
  const record = (o: Over = {}): PublicInvoiceRecord => ({
    state: "open", id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: o.currency ?? "NGN", total: o.total ?? 1, dueDate: "2026-12-20",
    issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: o.name === undefined ? "Ada" : o.name, city: null, wallet: owner.publicKey.toBase58() },
  });
  return { chain, owner, reader, tokens, record };
}

const post = (account: string, ip?: string) => new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account }), headers: ip ? { "x-real-ip": ip } : {} });
const deps = (reader: ChainReader, rec: PublicInvoiceRecord, over: Partial<PayDeps> = {}): PayDeps => ({
  lookup: async () => ({ ok: true, data: rec }),
  config: () => loadPayConfig(env),
  reader: () => reader,
  limits: testLimits(),
  ...over,
});
const json = async (r: Response) => (await r.json()) as { transaction?: string; message?: string; description?: string; label?: string };
const hits = async (key: string) => (await testDb.query<{ hits: number }>("select hits from public.pay_limit_counters where key = $1", [key])).rows[0]?.hits ?? 0;

describe("limits are shared through the database", () => {
  it("two stores on one database share a client's limit, and simultaneous calls cannot exceed it", async () => {
    const a = limitsFor(testDb);
    const b = limitsFor(testDb);
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? a : b).attempt("client:x", 7, 1000, 600)));
    expect(results.filter((r) => r.ok)).toHaveLength(7);
    expect(await hits("client:x")).toBe(7);
    const refused = results.find((r) => !r.ok);
    expect(refused).toMatchObject({ ok: false });
    expect(refused && !refused.ok && refused.retryAfterSec).toBeGreaterThan(0);
  });

  it("a restart (a new store, new deps) keeps the counts", async () => {
    for (let i = 0; i < 3; i++) expect((await limitsFor(testDb).attempt("client:y", 3, 1000, 600)).ok).toBe(true);
    expect((await limitsFor(testDb).attempt("client:y", 3, 1000, 600)).ok).toBe(false);
  });

  it("handlers on two instances share one client's page-view limit", async () => {
    const w = world();
    const mk = () => deps(w.reader, { state: "missing" });
    const [one, two] = [mk(), mk()];
    for (let i = 0; i < INFO_LIMIT.max; i++) expect((await handleInfo("pay", UUID, "https://pawket.test", i % 2 ? one : two, "203.0.113.9")).status).toBe(404);
    expect((await handleInfo("pay", UUID, "https://pawket.test", one, "203.0.113.9")).status).toBe(429);
    expect((await handleInfo("pay", UUID, "https://pawket.test", two, "203.0.113.9")).status).toBe(429);
    expect((await handleInfo("pay", UUID, "https://pawket.test", two, "198.51.100.7")).status).toBe(404);
  });

  it("the per-client limit is checked first: only an attempt within it counts against the global limit", async () => {
    const s = limitsFor(testDb);
    expect((await s.attempt("client:a", 1, 3, 600)).ok).toBe(true);
    expect((await s.attempt("client:a", 1, 3, 600)).ok).toBe(false); // refused by the client limit, not counted globally
    expect(await hits("attempts")).toBe(1);
    expect((await s.attempt("client:b", 1, 3, 600)).ok).toBe(true);
    expect((await s.attempt("client:c", 1, 3, 600)).ok).toBe(true);
    expect(await hits("attempts")).toBe(3);
    expect((await s.attempt("client:d", 1, 3, 600)).ok).toBe(false); // the global limit
    expect(await hits("attempts")).toBe(3);
    // changed with adversary r12: a full global limit refuses before anything is written, so a flood of new clients adds no rows
    expect(await hits("client:d")).toBe(0);
  });

  it("windows that have ended are deleted by the same call, so the table stays bounded", async () => {
    await testDb.exec(`insert into public.pay_limit_counters (key, window_start, window_end, hits)
      select 'old:' || g, now() - interval '2 hours', now() - interval '1 hour', 1 from generate_series(1, 50) g`);
    expect((await testDb.query("select 1 from public.pay_limit_counters where key like 'old:%'")).rows).toHaveLength(50);
    await limitsFor(testDb).attempt("client:z", 5, 5, 600);
    expect((await testDb.query("select 1 from public.pay_limit_counters where key like 'old:%'")).rows).toHaveLength(0);
    await testDb.exec(`insert into public.pay_limit_counters (key, window_start, window_end, hits) values ('old:s', now() - interval '2 hours', now() - interval '1 hour', 1)`);
    await limitsFor(testDb).sponsor(5, 600, []);
    expect((await testDb.query("select 1 from public.pay_limit_counters where key = 'old:s'")).rows).toHaveLength(0);
  });

  it("the sponsor budget is shared, and simultaneous handouts cannot exceed it", async () => {
    const a = limitsFor(testDb);
    const b = limitsFor(testDb);
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => (i % 2 ? a : b).sponsor(5, 600, [])));
    expect(results.filter((r) => r.ok)).toHaveLength(5);
    expect(await hits("sponsor")).toBe(5);
  });

  it("a handout counts against the budget and every extra key, or against none", async () => {
    const s = limitsFor(testDb);
    expect((await s.sponsor(10, 600, [["payer:1", 1], ["owner:1", 5]])).ok).toBe(true);
    expect((await s.sponsor(10, 600, [["owner:1", 5], ["payer:1", 1]])).ok).toBe(false);
    expect(await hits("sponsor")).toBe(1);
    expect(await hits("owner:1")).toBe(1);
    expect((await s.sponsor(10, 600, [["owner:1", 5]])).ok).toBe(true);
  });

  it("the table and the functions are reachable by the service role only", async () => {
    await expect(limitsFor(testDb).attempt("client:ok", 5, 5, 600)).resolves.toMatchObject({ ok: true });
    for (const role of ["anon", "authenticated"]) {
      await expect(pgRpc(testDb, role)("pay_take_attempt", { a: "client:q", b: 5, c: 5, d: 600 })).rejects.toThrow(/permission denied/);
      await expect(pgRpc(testDb, role)("pay_take_sponsor", { a: 5, b: 600, c: [], d: [] })).rejects.toThrow(/permission denied/);
    }
    const rls = await testDb.query<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where oid = 'public.pay_limit_counters'::regclass");
    expect(rls.rows[0]!.relrowsecurity).toBe(true);
    expect((await testDb.query("select 1 from pg_policies where tablename = 'pay_limit_counters'")).rows).toHaveLength(0);
    await testDb.exec("set role anon");
    await expect(testDb.query("select * from public.pay_limit_counters")).rejects.toThrow(/permission denied/);
    await testDb.exec("reset role");
  });

  it("a request with no address is counted against one shared unknown client, never exempt", async () => {
    const w = world();
    const d = deps(w.reader, w.record());
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    await handleBuild("pay", UUID, post(payer.publicKey.toBase58()), d);
    await handleBuild("pay", UUID, post(payer.publicKey.toBase58()), deps(w.reader, w.record()));
    expect(await hits("client:unknown")).toBe(2);
    await handleInfo("pay", UUID, "https://pawket.test", d, null);
    expect(await hits("info:unknown")).toBe(1);
  });

  it("a failed build still used its attempt", async () => {
    const w = world();
    const d = deps(w.reader, w.record());
    const broke = Keypair.generate(); // holds no dollars
    expect((await handleBuild("pay", UUID, post(broke.publicKey.toBase58(), "203.0.113.5"), d)).status).toBe(409);
    expect(await hits("client:203.0.113.5")).toBe(1);
    expect(await hits("attempts")).toBe(1);
    expect(await hits("sponsor")).toBe(0);
  });

  it("the attempt is counted before the invoice or the chain is read", async () => {
    const w = world();
    const lookup = vi.fn(async () => ({ ok: true as const, data: w.record() }));
    const getAccounts = vi.spyOn(w.reader, "getAccounts");
    const limits: LimitStore = { attempt: async () => ({ ok: false, retryAfterSec: 30 }), sponsor: async () => ({ ok: true }) };
    const res = await handleBuild("pay", UUID, post(Keypair.generate().publicKey.toBase58(), "203.0.113.5"), deps(w.reader, w.record(), { lookup, limits }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("30");
    expect(lookup).not.toHaveBeenCalled();
    expect(getAccounts).not.toHaveBeenCalled();
  });

  it("when the database fails, nothing is read, signed or returned", async () => {
    const w = world();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const down = async () => {
      throw new Error("connection refused");
    };
    // the attempt call fails: no read at all
    const lookup = vi.fn(async () => ({ ok: true as const, data: w.record() }));
    let res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), deps(w.reader, w.record(), { lookup, limits: { attempt: down, sponsor: down } }));
    expect(res.status).toBe(503);
    expect(await json(res)).toEqual({ message: UNAVAILABLE });
    expect(lookup).not.toHaveBeenCalled();
    // the sponsor call fails after the transaction was built: it is not returned
    res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), deps(w.reader, w.record(), { limits: { attempt: async () => ({ ok: true }), sponsor: down } }));
    expect(res.status).toBe(503);
    const body = await json(res);
    expect(body).toEqual({ message: UNAVAILABLE });
    // and for the Action card and the page view
    res = await handleInfo("action", UUID, "https://pawket.test", deps(w.reader, w.record(), { limits: { attempt: down, sponsor: down } }), "203.0.113.5");
    expect(res.status).toBe(503);
    expect((await json(res)).message).toBe(UNAVAILABLE);
  });

  it("a reached sponsor budget returns no transaction", async () => {
    const w = world();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), deps(w.reader, w.record(), { limits: { attempt: async () => ({ ok: true }), sponsor: async () => ({ ok: false, retryAfterSec: 42 }) } }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect((await json(res)).transaction).toBeUndefined();
  });

  it("the sponsor budget is taken once per handed-out transaction, through the real database", async () => {
    const w = world();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), deps(w.reader, w.record()));
    expect(res.status).toBe(200);
    expect((await json(res)).transaction).toBeTruthy();
    expect(await hits("sponsor")).toBe(1);
  });
});

describe("the recipient is always named", () => {
  const short = (w: PublicKey) => `${w.toBase58().slice(0, 4)}…${w.toBase58().slice(-4)}`;
  for (const [label, name] of [["missing", null], ["empty", ""], ["blank once sanitised", " “” ​"]] as const) {
    it(`a ${label} name: the wallet message, the Action card and the pay label carry the shortened wallet address`, async () => {
      const w = world();
      const payer = Keypair.generate();
      fund(w.chain, payer.publicKey, 500n * USDC);
      const d = deps(w.reader, w.record({ name }));
      const built = await json(await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), d));
      expect(built.message).toBe(`Pay invoice INV-0001: 100.00 dollars, to ${short(w.owner.publicKey)}.`);
      const card = await json(await handleInfo("action", UUID, "https://pawket.test", d, "203.0.113.5"));
      expect(card.description).toContain(`100.00 dollars, to ${short(w.owner.publicKey)}.`);
      const pay = await json(await handleInfo("pay", UUID, "https://pawket.test", d, "203.0.113.5"));
      expect(pay.label).toBe(`Pawket: ${short(w.owner.publicKey)}`);
    });
  }
  it("a name that is present is kept", async () => {
    const w = world();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const d = deps(w.reader, w.record({ name: "Ada Okafor" }));
    expect((await json(await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), d))).message).toBe("Pay invoice INV-0001: 100.00 dollars, to “Ada Okafor”.");
    expect((await json(await handleInfo("action", UUID, "https://pawket.test", d, "203.0.113.5"))).description).toContain("100.00 dollars, to “Ada Okafor”.");
  });
});

describe("smart wallets", () => {
  it("an off-curve payer is refused with the compatible-wallet message, naming no wallet", async () => {
    const w = world();
    const [pda] = PublicKey.findProgramAddressSync([Buffer.from("smart-wallet")], Keypair.generate().publicKey);
    const res = await handleBuild("pay", UUID, post(pda.toBase58(), "203.0.113.5"), deps(w.reader, w.record()));
    expect(res.status).toBe(400);
    expect((await json(res)).message).toBe("This wallet can’t pay through this link yet. Please use a compatible Solana wallet.");
    expect(REASONS.cantSign).not.toMatch(/phantom|solflare|backpack|squads|lazorkit/i);
  });
});

describe("the database and the chain agree on the amount", () => {
  it("a USD invoice whose stored total differs from the on-chain amount is refused, in the pay request and the page view", async () => {
    const w = world(100n * USDC);
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    for (const total of [100.01, 99.99, 1000, 100.0000001]) {
      const d = deps(w.reader, w.record({ currency: "USD", total }));
      const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), d);
      expect(res.status, String(total)).toBe(409);
      const body = await json(res);
      expect(body.transaction).toBeUndefined();
      expect(body.message).toBe("This invoice is being updated. Try again shortly.");
      expect((await handleInfo("action", UUID, "https://pawket.test", d, "203.0.113.5")).status).toBe(409);
    }
  });
  it("a USD invoice that agrees is paid, to the cent and to the micro-dollar", async () => {
    const w = world(100_500_000n);
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), deps(w.reader, w.record({ currency: "USD", total: 100.5 })));
    expect(res.status).toBe(200);
    const w2 = world(1_000_001n);
    fund(w2.chain, payer.publicKey, 500n * USDC);
    expect((await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.6"), deps(w2.reader, w2.record({ currency: "USD", total: 1.000001 })))).status).toBe(200);
  });
  it("a non-USD invoice keeps its behaviour: no comparison", async () => {
    const w = world(100n * USDC);
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    expect((await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), deps(w.reader, w.record({ currency: "NGN", total: 150000 })))).status).toBe(200);
  });
});

describe("wording", () => {
  it("the goal scan bound says the owner has too many past goals, not a network error", async () => {
    const w = world();
    w.chain.setTime(1_000_000n);
    w.chain.send(createGoal({ payer: w.chain.sponsor.publicKey, owner: w.owner.publicKey, goalId: 0, target: 50n * USDC, unlockAt: 0n }), [w.owner]);
    const profileAddr = profilePda(w.owner.publicKey)[0];
    const acct = w.chain.svm.getAccount(profileAddr.toBase58() as never) as unknown as { data: Uint8Array; programAddress: string };
    const data = Buffer.from(acct.data);
    // layout: 8 discriminator, 3 keys, 4 u16 shares, 4 u8 order, 4 u64 targets, 5 u64 balances, then next_goal_id, goal_count
    const at = 8 + 96 + 8 + 4 + 32 + 40;
    data.writeUInt32LE(30_000, at); // more ids than one request may scan (200 calls of 100)
    put(w.chain, profileAddr, new PublicKey(acct.programAddress), data);
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), deps(w.reader, w.record()));
    expect(res.status).toBe(503);
    const { message } = await json(res);
    expect(message).toBe("The person you're paying has too many past goals for this link to pay right now. Ask them to check Pawket.");
    expect(message).not.toMatch(/network/i);
  }, 60_000);

  it("insufficient funds with several accounts says no single account holds enough and gives the largest account, not the total", async () => {
    const w = world();
    const s = Keypair.generate();
    fund(w.chain, s.publicKey, 30n * USDC);
    w.tokens.push(w.chain.tokenAccount(s.publicKey, 60n * USDC), w.chain.tokenAccount(s.publicKey, 20n * USDC));
    const res = await handleBuild("pay", UUID, post(s.publicKey.toBase58(), "203.0.113.5"), deps(w.reader, w.record()));
    expect(res.status).toBe(409);
    const { message } = await json(res);
    expect(message).toBe("No single dollar account in your wallet holds enough to pay this invoice. It needs 100.00, and your largest usable account has 60.00.");
    expect(message).not.toContain("110");
  });
});

describe("the RPC must be on the configured network", () => {
  const rpc = (genesis: string, inner: ChainReader) => ({ ...inner, genesisHash: vi.fn(async () => genesis) });
  it("the genesis constants are the two networks' own", () => {
    expect(DEVNET_GENESIS_HASH).toBe("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
    expect(MAINNET_GENESIS_HASH).toBe("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d");
  });
  it("a mismatch builds and advertises nothing, and never shows the RPC address", async () => {
    const w = world();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const secretUrl = "https://wrong-network.example.test/?api-key=SECRET-KEY-123";
    const inner = rpc(MAINNET_GENESIS_HASH, w.reader);
    const getAccounts = vi.spyOn(inner, "getAccounts");
    const logged: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(" ")));
    const d = deps(w.reader, w.record(), { reader: () => onCluster(inner, "devnet", secretUrl) });
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "203.0.113.5"), d);
    expect(res.status).toBe(503);
    const text = JSON.stringify(await json(res));
    expect(text).toContain(UNAVAILABLE);
    expect(text).not.toContain("transaction");
    expect(getAccounts).not.toHaveBeenCalled();
    const info = await handleInfo("action", UUID, "https://pawket.test", deps(w.reader, w.record(), { reader: () => onCluster(inner, "devnet", secretUrl) }), "203.0.113.5");
    expect(info.status).toBe(503);
    expect(JSON.stringify(await json(info))).toContain(UNAVAILABLE);
    expect([text, ...logged].join("\n")).not.toMatch(/SECRET-KEY|wrong-network/);
  });
  it("the matching genesis passes, and a node that cannot say is not trusted", async () => {
    const w = world();
    const good = onCluster(rpc(DEVNET_GENESIS_HASH, w.reader), "devnet", "https://ok.example.test/");
    await expect(good.latestBlockhash()).resolves.toBeTruthy();
    const silent = onCluster({ ...w.reader, genesisHash: async () => { throw new Error("down"); } }, "devnet", "https://down.example.test/");
    await expect(silent.latestBlockhash()).rejects.toThrow();
    const wrong = onCluster(rpc(DEVNET_GENESIS_HASH, w.reader), "mainnet", "https://mainnet-config.example.test/");
    await expect(wrong.getAccounts([])).rejects.toBeInstanceOf(NetworkMismatch);
  });
});

describe("the payer's token accounts", () => {
  it("only the configured mint is asked for, and more than 100 accounts is not read as 'no dollars'", async () => {
    const payer = Keypair.generate();
    const bodies: { method: string; params: unknown[] }[] = [];
    const entry = (i: number) => ({
      pubkey: Keypair.generate().publicKey.toBase58(),
      account: { data: [Buffer.alloc(165).toString("base64"), "base64"], executable: false, lamports: 2_039_280 + i, owner: TOKEN_PROGRAM_ID.toBase58(), rentEpoch: 0, space: 165 },
    });
    let count = 101;
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: string }) => {
      const b = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      bodies.push(b);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: b.id, result: { context: { slot: 1 }, value: Array.from({ length: count }, (_, i) => entry(i)) } }), { status: 200, headers: { "content-type": "application/json" } });
    });
    try {
      const reader = rpcReader("https://rpc.example.test/");
      await expect(reader.tokenAccountsOf!(payer.publicKey, DEVNET_MINT)).rejects.toBeInstanceOf(TokenListIncomplete);
      expect(bodies[0]!.method).toBe("getTokenAccountsByOwner");
      expect(bodies[0]!.params[1]).toEqual({ mint: DEVNET_MINT.toBase58() });
      count = 100;
      await expect(reader.tokenAccountsOf!(payer.publicKey, DEVNET_MINT)).resolves.toHaveLength(100);
      // a list the node cannot give, or an answer that cannot be read
      vi.stubGlobal("fetch", async () => new Response("not json", { status: 200 }));
      await expect(rpcReader("https://rpc.example.test/").tokenAccountsOf!(payer.publicKey, DEVNET_MINT)).rejects.toBeInstanceOf(TokenListIncomplete);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("an incomplete or oversized list answers 'couldn't check your balance', never 'not enough dollars'", async () => {
    for (const how of ["throws", "too many"] as const) {
      const w = world();
      const reader: ChainReader = {
        ...w.reader,
        tokenAccountsOf: async () => {
          if (how === "throws") throw new TokenListIncomplete();
          return Array.from({ length: 101 }, () => ({ address: Keypair.generate().publicKey, account: { owner: TOKEN_PROGRAM_ID, data: new Uint8Array(165) } }));
        },
      };
      const poor = Keypair.generate();
      fund(w.chain, poor.publicKey, 1n * USDC);
      const res = await handleBuild("pay", UUID, post(poor.publicKey.toBase58(), "203.0.113.5"), deps(reader, w.record()));
      expect(res.status, how).toBe(503);
      const { message } = await json(res);
      expect(message).toBe("We couldn't check your balance right now. Try again in a moment.");
      expect(message).not.toMatch(/enough/);
    }
  });
});

describe("time limit", () => {
  it("both pay routes declare 60 seconds, and a whole request fits under 55", () => {
    expect(payDuration).toBe(60);
    expect(actionDuration).toBe(60);
    expect(BODY_DEADLINE_MS + 2 * LIMIT_CALL_MS + REQUEST_BUDGET_MS).toBeLessThan(55_000);
  });
});

describe("the pay page on devnet", () => {
  it("shows the test-dollars note beside the payment button, and nothing on mainnet", () => {
    expect(DEVNET_PAY_NOTE).toBe("Pay this invoice with test dollars using a compatible Solana wallet. You don’t need a Pawket account.");
    expect(renderToStaticMarkup(createElement(PayNetworkNote, { network: "devnet" }))).toContain(DEVNET_PAY_NOTE);
    expect(renderToStaticMarkup(createElement(PayNetworkNote, { network: "mainnet" }))).toBe("");
  });
});
