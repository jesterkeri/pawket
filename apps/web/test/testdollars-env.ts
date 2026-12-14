// Test rig for test dollars: a real Postgres (PGlite, in process, offline) with the
// project's own migrations applied, and a real SPL Token program (LiteSVM, offline).
// Not a test file itself.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import bs58 from "bs58";
import { vi } from "vitest";
import { address, getTransactionDecoder, lamports, type Address } from "@solana/kit";
import { AccountLayout, ASSOCIATED_TOKEN_PROGRAM_ID, MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { NotSentError, lazorkitVault, markerFor, type Chain, type Entitlement } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH, LAZORKIT_PROGRAM, LAZORKIT_WALLET_ACCOUNT, TEST_DOLLAR_MINT } from "../src/lib/testdollars/config";
import { grantSignup, type Deps } from "../src/lib/testdollars/grant";
import { storeOver, type Rpc } from "../src/lib/testdollars/store";

const MIGRATIONS = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));

/** Postgres with Supabase's auth schema and roles stubbed, then every migration in order. */
export async function freshDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_app_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
  `);
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(MIGRATIONS + f, "utf8"));
  }
  return db;
}

/** Empties every table the tests touch, so one database serves a whole file. */
export async function clearDb(db: PGlite): Promise<void> {
  await db.exec("truncate public.test_dollar_grants, public.test_dollar_released, public.invoices, public.wallets, auth.users cascade");
}

/** The same call PostgREST makes: named arguments, scalar functions return a bare value, table functions rows. */
export function pgRpc(db: PGlite, role = "service_role"): Rpc {
  return async (fn, args) => {
    const keys = Object.keys(args);
    const sql = `select * from public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`;
    await db.exec(`set role ${role}`);
    try {
      const { rows } = await db.query<Record<string, unknown>>(sql, keys.map((k) => args[k]));
      if (rows.length === 1 && Object.keys(rows[0]).length === 1 && fn in rows[0]) return rows[0][fn];
      return rows;
    } finally {
      await db.exec("reset role");
    }
  };
}

export async function addUser(db: PGlite, wallet?: string, email: string | null = `${crypto.randomUUID()}@example.com`): Promise<string> {
  const { rows } = await db.query<{ id: string }>("insert into auth.users (email) values ($1) returning id", [email]);
  if (wallet) await linkWallet(db, rows[0].id, wallet);
  return rows[0].id;
}

/** The account's linked wallet, as the server's link writes it (walletlink): the vault, and its wallet account (any
 *  other key for an address newWallet did not make). Replaces the account's earlier link. */
export async function linkWallet(db: PGlite, userId: string, address: string, account = walletAccountOf(address) ?? Keypair.generate().publicKey.toBase58()): Promise<void> {
  await db.query(
    "insert into public.wallets (user_id, address, account) values ($1, $2, $3) on conflict (user_id) do update set address = excluded.address, account = excluded.account",
    [userId, address, account],
  );
}

export async function addInvoice(db: PGlite, o: { total?: string; currency?: string; status?: string } = {}): Promise<string> {
  const userId = await addUser(db);
  const status = o.status ?? "waiting";
  const { rows } = await db.query<{ id: string }>(
    `insert into public.invoices (user_id, number, client_name, client_email, line_items, currency, total, due_date, status, issued_at)
     values ($1, 'INV-0001', 'Client', 'c@example.com', '[]', $2, $3, current_date + 7, $4, $5) returning id`,
    [userId, o.currency ?? "USD", o.total ?? "100", status, status === "draft" ? null : new Date().toISOString()],
  );
  return rows[0].id;
}

export class Rig {
  readonly svm = new LiteSVM().withDefaultPrograms();
  readonly authority = Keypair.generate();
  genesis = DEVNET_GENESIS_HASH;
  /** FINALIZED block height, as the rig's chain reports it (and the slot it was read at) */
  height = 1;
  /** whether what landed is final yet: false models a transaction that is in a block but not finalized (its marker reads absent at finalized) */
  finalized = true;
  /** a lagging node: when set, finalized reads report this context slot instead of the current one */
  readSlot: number | null = null;
  /** every call to markerAt (finalized reads of a marker account) */
  reads: { marker: string; minSlot: number }[] = [];
  /** every call to sendAndConfirm, successful or not */
  sends = 0;
  /** make the next send fail this way */
  failNextSend: Error | null = null;

  constructor(readonly db: PGlite) {
    this.svm.airdrop(address(this.authority.publicKey.toBase58()), lamports(BigInt(10_000_000_000)));
    // the test-dollar mint: classic SPL Token, 6 decimals, no freeze authority, our authority mints
    const data = Buffer.alloc(MintLayout.span);
    MintLayout.encode(
      { mintAuthorityOption: 1, mintAuthority: this.authority.publicKey, supply: BigInt(0), decimals: 6, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default },
      data,
    );
    this.svm.setAccount({
      address: address(TEST_DOLLAR_MINT.toBase58()),
      data: new Uint8Array(data),
      executable: false,
      lamports: lamports(BigInt(10_000_000)),
      programAddress: address(TOKEN_PROGRAM_ID.toBase58()),
      space: BigInt(MintLayout.span),
    });
  }

  chain: Chain = {
    genesisHash: async () => this.genesis,
    // LiteSVM accepts only its latest blockhash, so asking for a new one expires every earlier one:
    // the height moves past the earlier blockhash's last valid height.
    latestBlockhash: async () => {
      const lastValidBlockHeight = this.height + 150;
      this.height += 151;
      return { blockhash: this.svm.latestBlockhash(), lastValidBlockHeight };
    },
    // the rent-exempt minimum for a 1-byte account, from the SVM's own rent rules
    markerRent: async () => Number(this.svm.minimumBalanceForRentExemption(BigInt(1))),
    // the wallet accounts newWallet made exist; nothing else is one
    passkeyWallet: async (wallet) => ACCOUNTS.has(wallet.toBase58()),
    // the SVM is always current, so its slot is its height
    finalizedHeight: async () => ({ height: this.height, slot: this.height }),
    // the marker account at finalized commitment: it exists once the transaction ran, and only once that is final
    markerAt: async (marker, minSlot) => {
      this.reads.push({ marker: marker.toBase58(), minSlot });
      const acct = this.svm.getAccount(address(marker.toBase58()) as Address);
      const exists = this.finalized && acct.exists && acct.data.length === 1 && acct.programAddress === address(SystemProgram.programId.toBase58());
      return { exists, slot: this.readSlot ?? this.height };
    },
    sendAndConfirm: async (tx: Transaction) => {
      this.sends++;
      if (this.failNextSend) {
        const e = this.failNextSend;
        this.failNextSend = null;
        throw e;
      }
      const res = this.svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()));
      if (res instanceof FailedTransactionMetadata) throw new NotSentError("rejected by the token program");
      this.svm.expireBlockhash(); // the next transaction gets a new blockhash, as it would on a live network
      // in a block, but not final: the answer is "not known yet", as the real chain gives after its deadline
      if (!this.finalized) throw new Error("not final yet; the outcome is not known");
    },
  };

  /** The marker account's address for an entitlement, under this rig's authority. */
  async markerOf(e: Entitlement): Promise<string> {
    return (await markerFor(this.authority.publicKey, e)).address.toBase58();
  }

  /** Whether the marker account exists in the SVM (at any commitment: the SVM has only one state). */
  markerExists(marker: string): boolean {
    const a = this.svm.getAccount(address(marker) as Address);
    return a.exists && a.data.length === 1;
  }

  deps(rpc: Rpc = pgRpc(this.db)): Deps {
    return { chain: this.chain, store: storeOver(rpc), authority: this.authority };
  }

  /** Token balance of `owner`'s associated token account, in base units, or null if that account does not exist. */
  balance(owner: string): bigint | null {
    const ata = getAssociatedTokenAddressSync(TEST_DOLLAR_MINT, new PublicKey(owner), true, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
    const acct = this.svm.getAccount(address(ata.toBase58()) as Address);
    if (!acct.exists) return null;
    return AccountLayout.decode(Buffer.from(acct.data)).amount;
  }

  supply(): bigint {
    const acct = this.svm.getAccount(address(TEST_DOLLAR_MINT.toBase58()));
    if (!acct.exists) throw new Error("no mint");
    return MintLayout.decode(Buffer.from(acct.data)).supply;
  }
}

/** The LazorKit wallet accounts newWallet made, by their vault. The rig's chain and the stub node say these exist. */
const WALLET_ACCOUNTS = new Map<string, string>();
const ACCOUNTS = new Set<string>();

/** A fresh wallet address: the vault of a new LazorKit wallet account (a program address), as Pawket's passkey wallets
 *  are and as a sign-up grant requires. */
export function newWallet(): string {
  const account = Keypair.generate().publicKey;
  const vault = lazorkitVault(account).toBase58();
  WALLET_ACCOUNTS.set(vault, account.toBase58());
  ACCOUNTS.add(account.toBase58());
  return vault;
}

/** The wallet account behind a vault newWallet made, or null. */
export const walletAccountOf = (vault: string | null): string | null => (vault ? (WALLET_ACCOUNTS.get(vault) ?? null) : null);

/** A node's answer to a read of a wallet account newWallet made (a LazorKit v2 wallet: 8 bytes, the first its wallet
 *  discriminator), for RPC doubles; undefined for any other request. */
export function walletAccountRead(method: string, params: unknown[], slot = 1): unknown {
  // the vault of such a wallet, before anything funded it: not made yet (CHANGED, Codex deposit r3 P1: the vault is read too)
  if (method === "getAccountInfo" && WALLET_ACCOUNTS.has(params[0] as string)) return { context: { slot }, value: null };
  if (method !== "getAccountInfo" || !ACCOUNTS.has(params[0] as string)) return undefined;
  const data = Buffer.from([LAZORKIT_WALLET_ACCOUNT, 0xff, 1, 0xfe, 1, 0, 0, 0]).toString("base64");
  return { context: { slot }, value: { data: [data, "base64"], executable: false, lamports: 690880, owner: LAZORKIT_PROGRAM.toBase58(), rentEpoch: 0, space: 8 } };
}

/** A sign-up grant as the browser asks for it (the wallet is the account's link, read by the grant itself). */
export const grantSignupFor = (deps: Deps, userId: string) => grantSignup(deps, userId);

export type NodeOptions = {
  /** finalized block height, or null when the node does not answer for it */
  height?: () => number | null;
  /** the node's current finalized slot: what getEpochInfo and account reads are answered at (default: the height) */
  slot?: () => number;
  /** lastValidBlockHeight in every getLatestBlockhash answer (default 1000) */
  lastValid?: () => number;
  /** whether a landed transaction's marker is finalized yet (default true) */
  finalized?: () => boolean;
  /** the context slot account reads claim (a lagging replica); the node does not enforce minContextSlot when this is set */
  readSlot?: () => number | null;
  /** accept the transaction but do not put it in a block (it may land later through `queued`) */
  hold?: boolean;
  /** the signature sendTransaction answers with (default: the transaction's own) */
  sendAnswer?: string;
};

/**
 * An offline JSON-RPC node over the rig's SVM, for the real rpcChain: the globals' fetch is replaced by it.
 * Understands exactly what the grant code asks: genesis hash, rent minimum, latest blockhash, sendTransaction, finalized
 * epoch info and finalized account reads (with minContextSlot). Anything else is an error, so a call to history is noticed.
 */
export function stubNode(rig: Rig, o: NodeOptions = {}) {
  const calls: { method: string; params: unknown[] }[] = [];
  const queued: Uint8Array[] = [];
  const height = o.height ?? (() => 5000);
  const slotNow = () => o.slot?.() ?? height() ?? 0;
  const answer = (method: string, params: unknown[]): unknown => {
    calls.push({ method, params });
    if (method === "getGenesisHash") return DEVNET_GENESIS_HASH;
    if (method === "getMinimumBalanceForRentExemption") return Number(rig.svm.minimumBalanceForRentExemption(BigInt(params[0] as number)));
    if (method === "getLatestBlockhash") return { context: { slot: 1 }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: (o.lastValid ?? (() => 1000))() } };
    if (method === "sendTransaction") {
      const raw = new Uint8Array(Buffer.from(params[0] as string, "base64"));
      const sig = bs58.encode(Transaction.from(raw).signature as Uint8Array);
      if (o.hold) queued.push(raw);
      else {
        rig.svm.sendTransaction(getTransactionDecoder().decode(raw));
        rig.svm.expireBlockhash();
      }
      return o.sendAnswer ?? sig;
    }
    if (method === "getEpochInfo") {
      const h = height();
      if (h === null) throw new Error("down");
      return { epoch: 0, slotIndex: slotNow(), slotsInEpoch: 432000, absoluteSlot: slotNow(), blockHeight: h, transactionCount: 1 };
    }
    if (method === "getAccountInfo") {
      const cfg = (params[1] ?? {}) as { commitment?: string };
      // a wallet's vault, read at confirmed commitment before a sign-up grant (is it one the wallet can spend from?)
      if (cfg.commitment === "confirmed" && WALLET_ACCOUNTS.has(params[0] as string)) {
        const v = rig.svm.getAccount(address(params[0] as string) as Address);
        return {
          context: { slot: slotNow() },
          value: v.exists
            ? { data: [Buffer.from(v.data).toString("base64"), "base64"], executable: false, lamports: Number(v.lamports), owner: v.programAddress, rentEpoch: 0, space: v.data.length }
            : null,
        };
      }
    }
    const wallet = walletAccountRead(method, params, slotNow());
    if (wallet) return wallet;
    if (method === "getAccountInfo") {
      const cfg = (params[1] ?? {}) as { commitment?: string; minContextSlot?: number };
      if (cfg.commitment !== "finalized") throw new Error("only finalized reads are acceptable");
      const lag = o.readSlot?.() ?? null;
      const slot = lag ?? slotNow();
      if (lag === null && typeof cfg.minContextSlot === "number" && cfg.minContextSlot > slot) throw new Error("Minimum context slot has not been reached");
      const a = rig.svm.getAccount(address(params[0] as string) as Address);
      const visible = (o.finalized ?? (() => true))() && a.exists;
      return {
        context: { slot },
        value: visible
          ? { data: [Buffer.from(a.data).toString("base64"), "base64"], executable: false, lamports: Number(a.lamports), owner: a.programAddress, rentEpoch: 0, space: a.data.length }
          : null,
      };
    }
    throw new Error(`unexpected ${method}`);
  };
  vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
    const req = JSON.parse(String(init?.body));
    const one = (r: { id: number; method: string; params?: unknown[] }) => {
      try {
        return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) };
      } catch {
        return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } };
      }
    };
    return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
  });
  return { calls, queued };
}
