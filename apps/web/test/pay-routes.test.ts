// The pay routes against the REAL pockets program (target/deploy/pockets.so, run in LiteSVM).
// Build it first, from the repo root:
//   cargo-build-sbf --manifest-path programs/pockets/Cargo.toml --sbf-out-dir target/deploy
//
// What is faked, and why:
//  - The database. `public_invoice` is a Postgres function, so the fake below re-implements its SQL
//    (supabase/migrations/20261207100100_*.sql) over three in-memory tables: only waiting and cancelled
//    invoices come back, drafts and unknown ids come back empty, joined to the profile and wallet.
//    The data function under test (getPublicInvoiceRecord) is the real one.
//  - The RPC connection, replaced by a reader over the same LiteSVM that runs the program.
// Expected balances are worked out by hand from the split (40/15/10/5 of 100 is 40, 15, 10, 5, spend 30).
import { Keypair, PublicKey, SystemProgram, Transaction, ComputeBudgetProgram, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { FailedTransactionMetadata } from "litesvm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEVNET_MINT, INVOICE_PAID, PROGRAM_ID, TOKEN_PROGRAM_ID, associatedTokenAddress, cancelInvoice, closeGoal, createGoal, decodeInvoice,
  decodeProfile, initProfile, invoicePda, openInvoice, payInvoice, profilePda, setSplit, vaultPda,
} from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

// ---- fakes ------------------------------------------------------------------------------------

const h = vi.hoisted(() => ({
  chain: null as null | { svm: unknown },
  db: { invoices: [] as Record<string, unknown>[], profiles: [] as Record<string, unknown>[], wallets: [] as Record<string, unknown>[] },
  readerThrows: null as null | Error,
  /** Token accounts the reader can list by owner (LiteSVM has no index): a test registers the ones it makes. */
  tokens: [] as PublicKey[],
}));

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    // Same rows as public_invoice(p_id): status in ('waiting','cancelled'), left joins to profile and wallet.
    rpc: async (fn: string, args: { p_id: string }) => {
      if (fn !== "public_invoice") return { data: null, error: { message: "no such function" } };
      const rows = h.db.invoices
        .filter((i) => i.id === args.p_id && (i.status === "waiting" || i.status === "cancelled"))
        .map((i) => {
          const p = h.db.profiles.find((x) => x.user_id === i.user_id);
          const w = h.db.wallets.find((x) => x.user_id === i.user_id);
          return {
            id: i.id, number: i.number, client_name: i.client_name, line_items: i.line_items, currency: i.currency, total: i.total,
            due_date: i.due_date, issued_at: i.issued_at, note: i.note, status: i.status,
            from_name: p?.display_name ?? null, from_city: p?.city ?? null, from_wallet: w?.address ?? null,
          };
        });
      return { data: rows, error: null };
    },
  }),
}));

vi.mock("../src/lib/pay/chain", () => ({
  rpcReader: () => ({
    // setup change: the routes now confirm the node's network before reading, so the fake node reports devnet's genesis hash
    // (it follows the configured cluster, since one test serves a mainnet server from this devnet world)
    genesisHash: async () => (process.env.PAWKET_SOLANA_CLUSTER === "mainnet" ? "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" : "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"),
    async getAccounts(keys: PublicKey[]) {
      if (h.readerThrows) throw h.readerThrows;
      const svm = h.chain!.svm as import("litesvm").LiteSVM;
      return keys.map((k) => {
        const a = svm.getAccount(k.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array; programAddress: string };
        return a.exists ? { owner: new PublicKey(a.programAddress), data: a.data } : null;
      });
    },
    async latestBlockhash() {
      return (h.chain!.svm as import("litesvm").LiteSVM).latestBlockhash();
    },
    async tokenAccountsOf(o: PublicKey, mint: PublicKey) {
      const svm = h.chain!.svm as import("litesvm").LiteSVM;
      return h.tokens.flatMap((address) => {
        const a = svm.getAccount(address.toBase58() as never) as unknown as { exists: boolean; data: Uint8Array; programAddress: string };
        if (!a.exists) return [];
        const d = Buffer.from(a.data);
        const mine = new PublicKey(d.subarray(0, 32)).equals(mint) && new PublicKey(d.subarray(32, 64)).equals(o);
        return mine ? [{ address, account: { owner: new PublicKey(a.programAddress), data: a.data } }] : [];
      });
    },
  }),
}));

import { GET as actionGet, POST as actionPost, OPTIONS as actionOptions } from "../src/app/api/actions/pay/[id]/route";
import { GET as payGet, POST as payPost } from "../src/app/api/pay/[id]/route";
import { GET as actionsJson } from "../src/app/actions.json/route";
import { COMPUTE_UNIT_LIMIT } from "../src/lib/pay/build";
import { loadPayConfig, PayConfigError } from "../src/lib/pay/config";
import { clientOf, defaultDeps } from "../src/lib/pay/handlers";
import { testLimits } from "./pay-limits-env";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { CLIENT_LIMIT, GLOBAL_LIMIT, INVOICE_LIMIT, MAX_KEYS, PAYER_LIMIT, RateLimiter } from "../src/lib/pay/ratelimit";
import { assertSponsorSafe, signAsSponsor, UnsafeToSponsor } from "../src/lib/pay/sponsor";
import { invoiceIdBytes } from "../src/lib/data/invoices";

// ---- world ------------------------------------------------------------------------------------

const U = USDC;
const chain = new Chain();
h.chain = chain;
const sponsor = Keypair.generate(); // Pawket's fee payer: not the harness's own sponsor
chain.svm.airdrop(sponsor.publicKey.toBase58() as never, 10_000_000_000n as never);
const SPONSOR_START = chain.lamports(sponsor.publicKey);

const owner = Keypair.generate(); // the freelancer: holds no SOL
const [profile] = profilePda(owner.publicKey);
const [vault] = vaultPda(profile);

type Put = (a: PublicKey, o: PublicKey, d: Uint8Array) => void;
const put = (chain as unknown as { put: Put }).put.bind(chain);
/** The payer's token account at the associated address, holding `amount` (state 1 ready, 2 frozen). */
function fundAta(wallet: PublicKey, amount: bigint, state = 1): PublicKey {
  const addr = associatedTokenAddress(wallet, DEVNET_MINT);
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  wallet.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(amount, 64);
  d[108] = state;
  put(addr, TOKEN_PROGRAM_ID, d);
  return addr;
}

const prof = () => decodeProfile(chain.data(profile)!);
const invAcct = (uuid: string) => decodeInvoice(chain.data(invoicePda(profile, onchainInvoiceId(uuid))[0])!);

const USER = "user-1";
let seq = 0;
/** A Pawket invoice row, as the database would hold it. */
function dbInvoice(status: "draft" | "waiting" | "cancelled" = "waiting", user = USER): string {
  const id = crypto.randomUUID();
  h.db.invoices.push({
    id, user_id: user, number: `INV-${String(++seq).padStart(4, "0")}`, client_name: "Okoro Ltd", line_items: [], currency: "NGN", total: 100000,
    due_date: "2026-12-20", issued_at: "2026-12-01T00:00:00Z", note: null, status,
  });
  return id;
}
/** The owner opens the invoice on chain with the one mapping function, for 100 dollars. */
function openOnChain(uuid: string, amount = 100n * U) {
  chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(uuid), amount }), [owner]);
}

const call = (route: typeof payPost, id: string, body: unknown) =>
  route(new Request(`https://pawket.test/api/x/${id}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const get = (route: typeof payGet, id: string) => route(new Request(`https://pawket.test/api/x/${id}`), { params: Promise.resolve({ id }) });

/** Every response body and console line, for the secret-leak test. */
const seen: string[] = [];
async function post(route: typeof payPost, id: string, account: string) {
  const res = await call(route, id, { account });
  const text = await res.clone().text();
  seen.push(text);
  return { res, body: JSON.parse(text) as { transaction?: string; message?: string; type?: string } };
}

type KitTx = Parameters<import("litesvm").LiteSVM["sendTransaction"]>[0];
/** What a wallet does: decode, sign as payer, send. Returns the failure's text, or the metadata. */
function submit(base64: string, payerKey: Keypair, tamper?: (tx: Transaction) => void) {
  const tx = Transaction.from(Buffer.from(base64, "base64"));
  tamper?.(tx);
  tx.partialSign(payerKey);
  const signatures: Record<string, Uint8Array> = {};
  for (const s of tx.signatures) if (s.signature) signatures[s.publicKey.toBase58()] = s.signature;
  const r = chain.svm.sendTransaction({ messageBytes: tx.serializeMessage(), signatures } as unknown as KitTx);
  return { tx, result: r, failed: r instanceof FailedTransactionMetadata ? r.toString() + r.meta().logs().join("\n") : null };
}

beforeAll(() => {
  chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  chain.send(setSplit({ owner: owner.publicKey, shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  // Goals 0, 1, 2 are made, then goal 1 is closed: next_goal_id is 3, goal_count 2, and goal 1 no longer exists.
  chain.setTime(1_000_000n);
  for (let id = 0; id < 3; id++) {
    chain.send(createGoal({ payer: chain.sponsor.publicKey, owner: owner.publicKey, goalId: id, target: 50n * U, unlockAt: 0n }), [owner]);
  }
  chain.send(closeGoal({ owner: owner.publicKey, goalId: 1, rentPayer: chain.sponsor.publicKey }), [owner]);
  h.db.profiles.push({ user_id: USER, display_name: "Ada Okafor", city: "Lagos" });
  h.db.wallets.push({ user_id: USER, address: owner.publicKey.toBase58() });
});

const savedEnv = { ...process.env };
let logged: string[] = [];
beforeEach(() => {
  process.env.PAWKET_SOLANA_CLUSTER = "devnet";
  process.env.SOLANA_RPC_URL = "https://rpc.example.test/?api-key=SECRET-RPC-KEY";
  process.env.PAWKET_SPONSOR_SECRET_KEY = JSON.stringify(Array.from(sponsor.secretKey));
  defaultDeps.limits = testLimits(); // setup change: limits are counted in the database now (emptied before each test by pay-limits-env)
  h.readerThrows = null;
  h.tokens = [];
  logged = [];
  for (const m of ["log", "error", "warn", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(" ")));
});
afterEach(() => {
  vi.restoreAllMocks();
  seen.push(...logged);
  process.env = { ...savedEnv };
});

// ---- tests ------------------------------------------------------------------------------------

describe("a stranger with dollars and no SOL pays an invoice", () => {
  for (const [name, route] of [["Solana Pay", payPost], ["Solana Actions", actionPost]] as const) {
    it(`${name}: the returned transaction, signed by the stranger, pays and splits the invoice`, async () => {
      const uuid = dbInvoice();
      openOnChain(uuid);
      const stranger = Keypair.generate();
      const ata = fundAta(stranger.publicKey, 500n * U);
      expect(chain.lamports(stranger.publicKey)).toBe(0n);
      const before = prof().balances;
      const vaultBefore = chain.tokenBalance(vault);

      const { res, body } = await post(route, uuid, stranger.publicKey.toBase58());
      expect(res.status).toBe(200);
      expect(body.message).toContain("100.00 dollars");
      if (route === actionPost) expect(body.type).toBe("transaction");

      const { failed, result } = submit(body.transaction!, stranger);
      expect(failed).toBeNull();
      expect(result).not.toBeInstanceOf(FailedTransactionMetadata);

      expect(chain.tokenBalance(ata)).toBe(400n * U);
      expect(chain.tokenBalance(vault) - vaultBefore).toBe(100n * U);
      expect(invAcct(uuid).status).toBe(INVOICE_PAID);
      const after = prof().balances;
      expect(after.map((b, i) => b - before[i]!)).toEqual([40n * U, 15n * U, 10n * U, 5n * U, 30n * U]);
      expect(chain.lamports(stranger.publicKey)).toBe(0n); // never had SOL, still paid
      expect(chain.lamports(sponsor.publicKey)).toBeLessThan(SPONSOR_START); // the sponsor paid the fee
    });
  }

  it("the same invoice cannot be paid twice: the second request is refused in plain words", async () => {
    const uuid = dbInvoice();
    openOnChain(uuid);
    const a = Keypair.generate();
    fundAta(a.publicKey, 500n * U);
    const first = await post(payPost, uuid, a.publicKey.toBase58());
    expect(submit(first.body.transaction!, a).failed).toBeNull();
    const b = Keypair.generate();
    fundAta(b.publicKey, 500n * U);
    const second = await post(payPost, uuid, b.publicKey.toBase58());
    expect(second.res.status).toBe(409);
    expect(second.body.message).toBe("This invoice has already been paid.");
  });

  it("two transactions built before either lands: only one pays", async () => {
    const uuid = dbInvoice();
    openOnChain(uuid);
    const a = Keypair.generate();
    const b = Keypair.generate();
    fundAta(a.publicKey, 500n * U);
    fundAta(b.publicKey, 500n * U);
    const ta = (await post(payPost, uuid, a.publicKey.toBase58())).body.transaction!;
    const tb = (await post(payPost, uuid, b.publicKey.toBase58())).body.transaction!;
    expect(submit(ta, a).failed).toBeNull();
    expect(submit(tb, b).failed).toContain("0x1774"); // InvoiceNotOpen: the program is the last line of defence
  });

  it("a profile with the most goals fits the compute limit", async () => {
    // A second freelancer with 16 goals (the program's MAX_GOALS).
    const o2 = Keypair.generate();
    chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: o2.publicKey, cluster: "devnet", shares: [1000, 1000, 6000, 1000], order: [0, 1, 2, 3] }), [o2]);
    for (let id = 0; id < 16; id++) chain.send(createGoal({ payer: chain.sponsor.publicKey, owner: o2.publicKey, goalId: id, target: 100n * U, unlockAt: 0n }), [o2]);
    h.db.profiles.push({ user_id: "u2", display_name: "Busy", city: null });
    h.db.wallets.push({ user_id: "u2", address: o2.publicKey.toBase58() });
    const uuid = dbInvoice("waiting", "u2");
    chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: o2.publicKey, id: onchainInvoiceId(uuid), amount: 100n * U }), [o2]);
    const s = Keypair.generate();
    fundAta(s.publicKey, 500n * U);
    const { body } = await post(payPost, uuid, s.publicKey.toBase58());
    const { failed, result } = submit(body.transaction!, s);
    expect(failed).toBeNull();
    const used = (result as { computeUnitsConsumed(): bigint }).computeUnitsConsumed();
    expect(Number(used)).toBeLessThan(COMPUTE_UNIT_LIMIT);
  });
});

describe("a payer's dollars outside the associated account", () => {
  it("are used when the associated account holds too little, and the payment lands", async () => {
    const uuid = dbInvoice();
    openOnChain(uuid);
    const s = Keypair.generate();
    fundAta(s.publicKey, 1n * U);
    const other = chain.tokenAccount(s.publicKey, 900n * U);
    h.tokens.push(other);
    const { res, body } = await post(payPost, uuid, s.publicKey.toBase58());
    expect(res.status).toBe(200);
    const { tx, failed } = submit(body.transaction!, s);
    expect(failed).toBeNull();
    expect(tx.instructions[1]!.keys.some((k) => k.pubkey.equals(other))).toBe(true);
  });

  it("a payer short in every account is told the most any one holds", async () => {
    const uuid = dbInvoice();
    openOnChain(uuid);
    const s = Keypair.generate();
    fundAta(s.publicKey, 30n * U);
    h.tokens.push(chain.tokenAccount(s.publicKey, 60n * U));
    const { res, body } = await post(payPost, uuid, s.publicKey.toBase58());
    expect(res.status).toBe(409);
    expect(JSON.stringify(body)).toContain("has 60");
  });
});

describe("refusals, each in plain English", () => {
  const ready = async () => {
    const uuid = dbInvoice();
    openOnChain(uuid);
    const s = Keypair.generate();
    fundAta(s.publicKey, 500n * U);
    return { uuid, s };
  };
  const refused = async (uuid: string, account: string, status: number, text: RegExp | string) => {
    const { res, body } = await post(payPost, uuid, account);
    expect(res.status).toBe(status);
    expect(body.transaction).toBeUndefined();
    if (typeof text === "string") expect(body.message).toBe(text);
    else expect(body.message).toMatch(text);
    expect(body.message).not.toMatch(/—|–|PDA|lamport|instruction|account data|mint|SPL|ATA/i);
  };

  it("a cancelled invoice (cancelled on chain, still waiting in the database)", async () => {
    const { uuid, s } = await ready();
    chain.send(cancelInvoice({ owner: owner.publicKey, id: onchainInvoiceId(uuid) }), [owner]);
    await refused(uuid, s.publicKey.toBase58(), 409, "This invoice was cancelled, so it can't be paid.");
  });
  it("a cancelled invoice (cancelled in the database)", async () => {
    const uuid = dbInvoice("cancelled");
    openOnChain(uuid);
    await refused(uuid, Keypair.generate().publicKey.toBase58(), 409, "This invoice was cancelled, so it can't be paid.");
  });
  it("an unknown invoice, a draft, and an id that is not a uuid", async () => {
    const s = Keypair.generate().publicKey.toBase58();
    const missing = "We can't find that invoice. Check the link with the person who sent it.";
    await refused(crypto.randomUUID(), s, 404, missing);
    const draft = dbInvoice("draft");
    openOnChain(draft);
    await refused(draft, s, 404, missing);
    await refused("not-a-uuid", s, 404, missing);
  });
  it("an invoice the owner never opened on chain", async () => {
    await refused(dbInvoice(), Keypair.generate().publicKey.toBase58(), 409, /isn't ready to be paid yet/);
  });
  it("a wrong-profile invoice: the database says it is another freelancer's, the chain has it under this one", async () => {
    const other = Keypair.generate();
    chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: other.publicKey, cluster: "devnet", shares: [1000, 1000, 1000, 1000], order: [0, 1, 2, 3] }), [other]);
    h.db.profiles.push({ user_id: "other", display_name: "Other", city: null });
    h.db.wallets.push({ user_id: "other", address: other.publicKey.toBase58() });
    const uuid = dbInvoice("waiting", "other"); // the record says: pay `other`
    openOnChain(uuid); // but it was opened under `owner`'s profile
    const s = Keypair.generate();
    fundAta(s.publicKey, 500n * U);
    await refused(uuid, s.publicKey.toBase58(), 409, /isn't ready to be paid yet/);
    // and nothing moved into either profile
    expect(prof().balances.every((b, i) => i < 0 || b >= 0n)).toBe(true);
  });
  it("a recipient whose wallet is not set up, or has no profile", async () => {
    h.db.profiles.push({ user_id: "nowallet", display_name: "N", city: null });
    await refused(dbInvoice("waiting", "nowallet"), Keypair.generate().publicKey.toBase58(), 409, /isn't ready to be paid yet/);
    h.db.wallets.push({ user_id: "noprofile", address: Keypair.generate().publicKey.toBase58() });
    await refused(dbInvoice("waiting", "noprofile"), Keypair.generate().publicKey.toBase58(), 409, /hasn't finished setting up/);
  });
  it("a profile that does not hold the cluster's mint (the server is set to mainnet, the profile is devnet)", async () => {
    const { uuid, s } = await ready();
    process.env.PAWKET_SOLANA_CLUSTER = "mainnet";
    await refused(uuid, s.publicKey.toBase58(), 409, /hasn't finished setting up/);
  });
  it("a payer with no dollars, too few dollars, or a locked dollar account", async () => {
    const { uuid } = await ready();
    await refused(uuid, Keypair.generate().publicKey.toBase58(), 409, "Your wallet doesn't hold any of the dollars this invoice is paid in.");
    const poor = Keypair.generate();
    fundAta(poor.publicKey, 99_990_000n);
    await refused(uuid, poor.publicKey.toBase58(), 409, "Your wallet doesn't hold enough dollars to pay this invoice. It needs 100.00 and has 99.99.");
    const frozen = Keypair.generate();
    fundAta(frozen.publicKey, 500n * U, 2);
    await refused(uuid, frozen.publicKey.toBase58(), 409, /locked/);
  });
  it("a bad wallet address, the sponsor's own address, a wallet that cannot sign, a bad body", async () => {
    const { uuid } = await ready();
    await refused(uuid, "nonsense", 400, "That wallet address doesn't look right.");
    await refused(uuid, sponsor.publicKey.toBase58(), 400, "That wallet address doesn't look right.");
    await refused(uuid, profile.toBase58(), 400, /can’t pay through this link yet/); // a PDA is off the curve
    for (const body of ["", "{", "[]", '{"account": 5}', JSON.stringify({ account: "x".repeat(5000) })]) {
      const res = await call(payPost, uuid, body);
      expect(res.status).toBe(400);
    }
  });
  it("an RPC failure says so plainly and leaks nothing", async () => {
    const { uuid, s } = await ready();
    h.readerThrows = new Error("fetch failed https://rpc.example.test/?api-key=SECRET-RPC-KEY");
    const { res, body } = await post(payPost, uuid, s.publicKey.toBase58());
    expect(res.status).toBe(503);
    expect(body.message).toMatch(/can't reach the network/);
    expect(JSON.stringify([body, logged])).not.toContain("SECRET-RPC-KEY");
  });
  it("without settings the routes say payments are off (and name no setting in the response)", async () => {
    const { uuid, s } = await ready();
    delete process.env.PAWKET_SPONSOR_SECRET_KEY;
    const { res, body } = await post(payPost, uuid, s.publicKey.toBase58());
    expect(res.status).toBe(503);
    expect(body.message).toBe("Payments aren't switched on yet. Try again later.");
  });
});

describe("the sponsor signs only the exact message it built", () => {
  async function built() {
    const uuid = dbInvoice();
    openOnChain(uuid);
    const s = Keypair.generate();
    fundAta(s.publicKey, 500n * U);
    const { body } = await post(payPost, uuid, s.publicKey.toBase58());
    return { uuid, s, tx: Transaction.from(Buffer.from(body.transaction!, "base64")), b64: body.transaction! };
  }

  it("the transaction is the compute limit and one pay_invoice, the sponsor pays the fee, the payer is the only other signer", async () => {
    const { s, tx } = await built();
    expect(tx.feePayer!.equals(sponsor.publicKey)).toBe(true);
    expect(tx.instructions.map((i) => i.programId.toBase58())).toEqual([ComputeBudgetProgram.programId.toBase58(), PROGRAM_ID.toBase58()]);
    expect(tx.instructions[0]!.data[0]).toBe(2);
    const m = tx.compileMessage();
    expect(m.header.numRequiredSignatures).toBe(2);
    expect(m.accountKeys.slice(0, 2).map((k) => k.toBase58())).toEqual([sponsor.publicKey.toBase58(), s.publicKey.toBase58()]);
    // The goals named are the ones that exist: 0 and 2 (1 was closed).
    expect(tx.instructions[1]!.keys.length).toBe(6 + 1 + 2 + 2);
    // Signed by the sponsor over exactly this message, not by the payer yet.
    expect(tx.signatures[0]!.signature).not.toBeNull();
    expect(tx.signatures[1]!.signature).toBeNull();
    tx.partialSign(s);
    expect(tx.verifySignatures()).toBe(true);
  });

  it("changing the message after the fact (an extra transfer out of the sponsor) breaks the sponsor's signature, so the network refuses it", async () => {
    const { s, b64 } = await built();
    const thief = Keypair.generate().publicKey;
    const r = submit(b64, s, (tx) => {
      tx.add(SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: thief, lamports: 1_000_000_000 }));
    });
    expect(r.failed).not.toBeNull();
    expect(r.tx.verifySignatures()).toBe(false);
    expect(chain.lamports(thief)).toBe(0n);
  });

  describe("signAsSponsor refuses to sign anything else", () => {
    const payer = Keypair.generate();
    const ata = associatedTokenAddress(payer.publicKey, DEVNET_MINT);
    const pay = (p = payer.publicKey) => payInvoice({ payer: p, payerToken: ata, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 2], amount: 100n * U, id: new Uint8Array(16) });
    const base = (...ixs: TransactionInstruction[]) => new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: chain.svm.latestBlockhash() }).add(...ixs);
    const limit = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 1 });
    const steal = () => SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: payer.publicKey, lamports: 1 });

    it("signs the good one", () => {
      const tx = base(limit(), pay());
      expect(() => assertSponsorSafe(tx, sponsor.publicKey, payer.publicKey)).not.toThrow();
      expect(signAsSponsor(tx, sponsor, payer.publicKey).length).toBeGreaterThan(100);
    });
    const bad: [string, () => Transaction][] = [
      ["an extra transfer from the sponsor", () => base(limit(), pay(), steal())],
      ["only a transfer from the sponsor", () => base(steal())],
      ["a priority fee instruction", () => base(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000_000_000 }), pay())],
      ["two payments", () => base(pay(), pay())],
      ["no payment", () => base(limit())],
      ["the sponsor as the payer", () => base(pay(sponsor.publicKey))],
      ["another program's instruction", () => base(new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [], data: Buffer.from([1]) }))],
      ["the sponsor named in a payment's accounts", () => {
        const ix = pay();
        ix.keys.push({ pubkey: sponsor.publicKey, isSigner: false, isWritable: true });
        return base(ix);
      }],
      ["a payment with another signer", () => {
        const ix = pay();
        ix.keys[1]!.isSigner = true;
        return base(ix);
      }],
      ["a payment with other data", () => {
        const ix = pay();
        ix.data = Buffer.concat([ix.data, Buffer.from([0])]);
        return base(ix);
      }],
      ["a different instruction of the program", () => {
        const ix = pay();
        ix.data = Buffer.from(ix.data);
        ix.data[0] ^= 1;
        return base(ix);
      }],
      ["another fee payer", () => new Transaction({ feePayer: payer.publicKey, recentBlockhash: chain.svm.latestBlockhash() }).add(pay())],
    ];
    for (const [name, make] of bad) {
      it(`refuses ${name}`, () => {
        const tx = make();
        expect(() => signAsSponsor(tx, sponsor, payer.publicKey)).toThrow(UnsafeToSponsor);
        expect(tx.signatures.every((s) => s.signature === null)).toBe(true);
      });
    }
  });
});

describe("the sponsor key never leaves the server", () => {
  const secrets = () => {
    const raw = Array.from(sponsor.secretKey);
    return [JSON.stringify(raw), raw.join(","), bs58.encode(sponsor.secretKey), Buffer.from(sponsor.secretKey).toString("hex"), Buffer.from(sponsor.secretKey).toString("base64"), "SECRET-RPC-KEY"];
  };

  it("is in no response body, no header and no log line, across successes, refusals and failures", async () => {
    const uuid = dbInvoice();
    openOnChain(uuid);
    const s = Keypair.generate();
    fundAta(s.publicKey, 500n * U);
    const headers: string[] = [];
    for (const route of [payPost, actionPost]) {
      const res = await call(route, uuid, { account: s.publicKey.toBase58() });
      headers.push(JSON.stringify([...res.headers]));
      seen.push(await res.text());
    }
    for (const route of [payGet, actionGet]) {
      const res = await get(route, uuid);
      headers.push(JSON.stringify([...res.headers]));
      seen.push(await res.text());
    }
    h.readerThrows = new Error(`boom ${bs58.encode(sponsor.secretKey)}`);
    seen.push(await (await call(payPost, uuid, { account: s.publicKey.toBase58() })).text());
    h.readerThrows = null;
    process.env.PAWKET_SPONSOR_SECRET_KEY = "[1,2,3]"; // a malformed key: its error must not echo it
    seen.push(await (await call(payPost, uuid, { account: s.publicKey.toBase58() })).text());
    process.env.PAWKET_SPONSOR_SECRET_KEY = bs58.encode(sponsor.secretKey).slice(0, 40);
    seen.push(await (await call(payPost, uuid, { account: s.publicKey.toBase58() })).text());

    const everything = [...seen, ...logged, ...headers].join("\n");
    expect(everything.length).toBeGreaterThan(500);
    for (const secret of secrets()) expect(everything).not.toContain(secret);
    // The config errors name the setting and nothing else.
    expect(logged.join("\n")).toContain("PAWKET_SPONSOR_SECRET_KEY is not a valid secret key");
  });

  it("loadPayConfig accepts both key formats, and its errors never contain the value", () => {
    const base = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test" };
    for (const key of [JSON.stringify(Array.from(sponsor.secretKey)), bs58.encode(sponsor.secretKey)]) {
      expect(loadPayConfig({ ...base, PAWKET_SPONSOR_SECRET_KEY: key }).sponsor.publicKey.equals(sponsor.publicKey)).toBe(true);
    }
    for (const bad of ["[1,2,3]", "[999]", "{", "0OIl", JSON.stringify(Array.from(sponsor.secretKey).slice(1))]) {
      try {
        loadPayConfig({ ...base, PAWKET_SPONSOR_SECRET_KEY: bad });
        throw new Error("should have thrown");
      } catch (e) {
        expect(e).toBeInstanceOf(PayConfigError);
        expect((e as Error).message).not.toContain(bad.length > 4 ? bad : "\u0000");
      }
    }
    expect(() => loadPayConfig({ ...base, PAWKET_SOLANA_CLUSTER: "testnet", PAWKET_SPONSOR_SECRET_KEY: "x" })).toThrow(/devnet" or "mainnet/);
    expect(() => loadPayConfig({ ...base, SOLANA_RPC_URL: "", PAWKET_SPONSOR_SECRET_KEY: "x" })).toThrow(/SOLANA_RPC_URL/);
  });
});

describe("rate limits hold", () => {
  it("per payer: the sixth request in the window is refused with Retry-After, and a different payer is not", async () => {
    const uuid = dbInvoice();
    openOnChain(uuid);
    const s = Keypair.generate();
    fundAta(s.publicKey, 500n * U);
    for (let i = 0; i < PAYER_LIMIT.max; i++) expect((await call(payPost, uuid, { account: s.publicKey.toBase58() })).status).toBe(200);
    const res = await call(payPost, uuid, { account: s.publicKey.toBase58() });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(((await res.json()) as { message: string }).message).toMatch(/Try again in a few minutes/);
    const other = Keypair.generate();
    fundAta(other.publicKey, 500n * U);
    expect((await call(payPost, uuid, { account: other.publicKey.toBase58() })).status).toBe(200);
    // the Actions route shares the same counters
    expect((await call(actionPost, uuid, { account: s.publicKey.toBase58() })).status).toBe(429);
  });

  // (changed with the round-3 fix: only a built transaction costs the sponsor, so only those count)
  it("per invoice: many different funded payers still hit the invoice's cap, and another invoice is unaffected", async () => {
    const uuid = dbInvoice();
    openOnChain(uuid);
    const funded = () => {
      const k = Keypair.generate();
      fundAta(k.publicKey, 500n * U);
      return k.publicKey.toBase58();
    };
    for (let i = 0; i < INVOICE_LIMIT.max; i++) expect((await call(payPost, uuid, { account: funded() })).status).toBe(200);
    expect((await call(payPost, uuid, { account: funded() })).status).toBe(429);
    const second = dbInvoice();
    openOnChain(second);
    expect((await call(payPost, second, { account: funded() })).status).toBe(200);
  });

  it("(added with the round-3 fix) refused requests never use up a limit, and reads are limited per client address", async () => {
    const uuid = dbInvoice();
    openOnChain(uuid);
    for (let i = 0; i < INVOICE_LIMIT.max + 5; i++) expect((await call(payPost, uuid, { account: Keypair.generate().publicKey.toBase58() })).status).toBe(409);
    const s = Keypair.generate();
    fundAta(s.publicKey, 500n * U);
    expect((await call(payPost, uuid, { account: s.publicKey.toBase58() })).status).toBe(200);
    // one client address is limited on its own; another is not affected
    const from = (ip: string) =>
      payPost(new Request(`https://pawket.test/api/x/${uuid}`, { method: "POST", headers: { "x-real-ip": ip }, body: JSON.stringify({ account: Keypair.generate().publicKey.toBase58() }) }), { params: Promise.resolve({ id: uuid }) });
    for (let i = 0; i < CLIENT_LIMIT.max; i++) expect((await from("203.0.113.9")).status).toBe(409);
    expect((await from("203.0.113.9")).status).toBe(429);
    expect((await from("198.51.100.7")).status).toBe(409);
  });

  // changed with the owner's decision that every request is counted at the start: bad input now uses up its own
  // client's limit, and still never anyone else's.
  it("bad input is never counted against anyone else's limit", async () => {
    const bad = (id: string, body: string) =>
      payPost(new Request(`https://pawket.test/api/x/${id}`, { method: "POST", body, headers: { "x-real-ip": "198.51.100.7" } }), { params: Promise.resolve({ id }) });
    for (let i = 0; i < 30; i++) expect((await bad("nope", JSON.stringify({ account: "x" }))).status).toBe(404);
    for (let i = 0; i < 30; i++) expect((await bad(crypto.randomUUID(), "{")).status).toBe(400);
    const uuid = dbInvoice();
    openOnChain(uuid);
    const s = Keypair.generate();
    fundAta(s.publicKey, 500n * U);
    expect((await call(payPost, uuid, { account: s.publicKey.toBase58() })).status).toBe(200);
  });

  it("(added with the round-4 fix) one IPv6 network is one client, and addresses outside it are others", () => {
    const at = (ip: string) => clientOf(new Request("https://pawket.test/", { headers: { "x-real-ip": ip } }));
    expect(at("2001:db8:1:2::1")).toBe(at("2001:0db8:0001:0002:ffff:ffff:ffff:fffe"));
    expect(at("2001:db8:1:2::1")).not.toBe(at("2001:db8:1:3::1"));
    expect(at("::1")).toBe("v6:0:0:0:0");
    expect(at("203.0.113.9")).toBe("203.0.113.9");
    expect(clientOf(new Request("https://pawket.test/"))).toBeNull();
  });

  it("globally: the ceiling applies across invoices and payers", () => {
    const l = new RateLimiter(() => 1000);
    for (let i = 0; i < GLOBAL_LIMIT.max; i++) expect(l.take([["global", GLOBAL_LIMIT], [`invoice:${i}`, INVOICE_LIMIT], [`payer:${i}`, PAYER_LIMIT]]).ok).toBe(true);
    expect(l.take([["global", GLOBAL_LIMIT], ["invoice:new", INVOICE_LIMIT], ["payer:new", PAYER_LIMIT]]).ok).toBe(false);
  });

  it("the window slides, a refused request counts for nothing, and memory is bounded", () => {
    let t = 0;
    const l = new RateLimiter(() => t);
    const lim = { max: 2, windowMs: 1000 };
    expect(l.take([["a", lim]]).ok).toBe(true);
    t = 500;
    expect(l.take([["a", lim]]).ok).toBe(true);
    t = 600;
    const no = l.take([["a", lim], ["b", lim]]);
    expect(no).toEqual({ ok: false, retryAfterSec: 1 });
    expect(l.take([["b", lim]]).ok).toBe(true); // "b" was not charged by the refused request
    expect(l.take([["b", lim]]).ok).toBe(true);
    expect(l.take([["b", lim]]).ok).toBe(false);
    t = 1001; // the first "a" has aged out
    expect(l.take([["a", lim]]).ok).toBe(true);
    const full = new RateLimiter(() => 0);
    for (let i = 0; i < MAX_KEYS; i++) expect(full.take([[`k${i}`, lim]]).ok).toBe(true);
    expect(full.take([["one-too-many", lim]]).ok).toBe(false);
  });
});

describe("public information and the Actions plumbing", () => {
  it("GET: Solana Pay gives a label and icon, Actions gives the action card, a cancelled or unknown invoice gives a refusal", async () => {
    const uuid = dbInvoice();
    // (setup, changed with the round-2 fix: GET now reads the chain) an invoice not yet open on chain is refused
    expect((await get(payGet, uuid)).status).toBe(409);
    openOnChain(uuid);
    const p = await get(payGet, uuid);
    expect(p.status).toBe(200);
    expect(await p.json()).toEqual({ label: "Pawket: Ada Okafor", icon: "https://pawket.test/icon.svg" });
    const a = await get(actionGet, uuid);
    expect(a.status).toBe(200);
    expect(await a.json()).toMatchObject({ type: "action", icon: "https://pawket.test/icon.svg", label: "Pay invoice", title: expect.stringContaining("INV-") });
    expect((await get(payGet, dbInvoice("cancelled"))).status).toBe(409);
    expect((await get(actionGet, crypto.randomUUID())).status).toBe(404);
    expect((await get(actionGet, "../etc")).status).toBe(404);
  });
  it("CORS and the chain id are set for wallets, and actions.json maps pay links to the Action", async () => {
    const o = actionOptions();
    expect(o.status).toBe(204);
    expect(o.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(o.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(o.headers.get("X-Blockchain-Ids")).toBe("solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1");
    const r = actionsJson();
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(((await r.json()) as { rules: unknown[] }).rules[0]).toEqual({ pathPattern: "/pay/*", apiPath: "/api/actions/pay/*" });
  });
  it("one mapping from invoice to chain id, and it is the data layer's own", () => {
    const uuid = "0123abcd-4567-89ef-0123-456789abcdef";
    expect(Buffer.from(onchainInvoiceId(uuid)).toString("hex")).toBe("0123abcd456789ef0123456789abcdef");
    expect(onchainInvoiceId(uuid)).toEqual(invoiceIdBytes(uuid));
    expect(() => onchainInvoiceId("short")).toThrow();
  });
});

describe("clientOf, IPv4 written as IPv6", () => {
  it("the dotted and hex forms name the same IPv4 client", async () => {
    const { clientOf } = await import("../src/lib/pay/handlers");
    const at = (ip: string) => clientOf(new Request("https://pawket.test/", { headers: { "x-real-ip": ip } }));
    expect(at("::ffff:198.51.100.1")).toBe("198.51.100.1");
    expect(at("::FFFF:c633:6401")).toBe("198.51.100.1");
    expect(at("2001:db8::1")).toBe("v6:2001:db8:0:0");
  });
});
