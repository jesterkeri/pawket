// Test rig for test dollars: a real Postgres (PGlite, in process, offline) with the
// project's own migrations applied, and a real SPL Token program (LiteSVM, offline).
// Not a test file itself.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { address, getTransactionDecoder, lamports, type Address, type Signature } from "@solana/kit";
import { AccountLayout, ASSOCIATED_TOKEN_PROGRAM_ID, MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Keypair, PublicKey, type Transaction } from "@solana/web3.js";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { NotSentError, type Chain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH, TEST_DOLLAR_MINT } from "../src/lib/testdollars/config";
import type { Deps } from "../src/lib/testdollars/grant";
import { storeOver, type Rpc } from "../src/lib/testdollars/store";

const MIGRATIONS = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));

/** Postgres with Supabase's auth schema and roles stubbed, then every migration in order. */
export async function freshDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text);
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
  if (wallet) await db.query("insert into public.wallets (user_id, address) values ($1, $2)", [rows[0].id, wallet]);
  return rows[0].id;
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
  /** block height, as the rig's chain reports it */
  height = 1;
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
    // (setup, changed with the round-10 fix) the SVM is always current, so its slot is its height
    tip: async () => ({ height: this.height, slot: this.height }),
    // what the SVM's own history says of each signature
    outcomes: async (signatures: string[]) =>
      signatures.map((sig) => {
        const t = this.svm.getTransaction(sig as Signature);
        return t === null ? "none" : t instanceof FailedTransactionMetadata ? "failed" : "landed";
      }),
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
    },
  };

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

/** A fresh wallet address. `offCurve` gives a program address, like a smart wallet's. */
export function newWallet(offCurve = false): string {
  if (!offCurve) return Keypair.generate().publicKey.toBase58();
  const [pda] = PublicKey.findProgramAddressSync([Buffer.from("smart-wallet"), Keypair.generate().publicKey.toBuffer()], Keypair.generate().publicKey);
  return pda.toBase58();
}
