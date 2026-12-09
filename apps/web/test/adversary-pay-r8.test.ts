// Adversary round 8 against the pay routes (unit ed1b9b5). Each test names the spec rule it checks.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, initProfile, openInvoice, payInvoice } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, handleInfo, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";

const record = (wallet: string, number: string): PublicInvoiceRecord => ({
  state: "open", id: UUID, number, clientName: "Okoro Ltd", lineItems: [], currency: "NGN", total: 1, dueDate: "2026-12-20",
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
function world(amount = 500n * USDC) {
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
    // Setup change (pay r8 fix): the reader can list a payer's token accounts, as getTokenAccountsByOwner does.
    // LiteSVM has no index, so it answers from the accounts a test registers in `tokens`, read from the SVM itself.
    async tokenAccountsOf(o, mint) {
      const all = await reader.getAccounts(tokens);
      return tokens.flatMap((address, i) => {
        const a = all[i];
        if (!a || !a.owner.equals(TOKEN_PROGRAM_ID)) return [];
        const d = Buffer.from(a.data);
        return new PublicKey(d.subarray(0, 32)).equals(mint) && new PublicKey(d.subarray(32, 64)).equals(o) ? [{ address, account: a }] : [];
      });
    },
  };
  const tokens: PublicKey[] = [];
  return { chain, owner, reader, tokens };
}

const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
const post = (account: string, ip: string) => new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account }), headers: { "x-real-ip": ip } });
const deps = (w: ReturnType<typeof world>, rec: PublicInvoiceRecord): PayDeps => ({
  lookup: async () => ({ ok: true, data: rec }),
  config: () => loadPayConfig(env),
  reader: () => w.reader,
  limits: testLimits(), // setup change: limits are counted in the database now, shared by every deps
});

describe("adversary round 8", () => {
  // Spec: "Nothing in an invoice's text can make the wallet's message read otherwise than the real amount and
  // recipient." The message is `Pay invoice ${record.number}: ${amount} dollars, to "name".` The name is cut to 40
  // characters (shownName), but record.number is put in as it is, BEFORE the amount. The invoices table only checks
  // number ~ '^INV-[0-9]{4,}$' (supabase/migrations/20261207100000_pawket_tables.sql line 76: no upper bound), the
  // database assigns it on INSERT only (the trigger is `before insert`), and the owner's RLS policy lets them UPDATE
  // their own rows, so a freelancer can set it to INV- followed by thousands of digits. A wallet shows the start of a
  // long message: it reads "Pay invoice INV-777777777..." and the amount and the recipient are pushed out of view.
  const LONG = "INV-" + "7".repeat(5_000);

  it("the wallet's message states the amount near its start, however long the invoice number is", async () => {
    const w = world(500n * USDC);
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 900n * USDC);
    const rec = record(w.owner.publicKey.toBase58(), LONG);
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "198.51.100.7"), deps(w, rec));
    const body = await res.json();
    expect(res.status).toBe(200);
    const at = (body.message as string).indexOf("500.00 dollars");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThanOrEqual(80);
  });

  it("the Action card does not push the amount out of view either", async () => {
    const w = world(500n * USDC);
    const rec = record(w.owner.publicKey.toBase58(), LONG);
    const res = await handleInfo("action", UUID, "https://pawket.test", deps(w, rec), "198.51.100.8");
    const body = await res.json();
    expect(res.status).toBe(200);
    expect((body.title as string).length).toBeLessThanOrEqual(80);
    const at = (body.description as string).indexOf("500.00 dollars");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThanOrEqual(80);
  });

  // Spec: "Anything the program would accept is not refused, except the documented bounds on goal history." PayIn
  // (programs/pockets/src/lib.rs) takes ANY token account of the mint whose SPL authority is the payer
  // (`token::mint = mint, token::authority = payer`), not only the associated one. build.ts reads only
  // associatedTokenAddress(payer, mint) and answers "doesn't hold any of the dollars" for a payer whose dollars sit in
  // another account (every account opened before associated accounts, or by a tool that makes a fresh account).
  // Ground truth first: the program takes this very payment from that account.
  it("a payer whose dollars are in a token account that is not the associated one is not told they hold none", async () => {
    const w = world(500n * USDC);
    const payer = Keypair.generate();
    const plain = w.chain.tokenAccount(payer.publicKey, 900n * USDC);
    expect(plain.equals(associatedTokenAddress(payer.publicKey, DEVNET_MINT))).toBe(false);
    const ix = payInvoice({ payer: payer.publicKey, payerToken: plain, profileOwner: w.owner.publicKey, cluster: "devnet", goalIds: [], amount: 500n * USDC, id: onchainInvoiceId(UUID) });
    const truth = w.chain.trySend(ix, [payer]);
    expect(truth.error).toBeUndefined();

    const w2 = world(500n * USDC);
    const plain2 = w2.chain.tokenAccount(payer.publicKey, 900n * USDC);
    expect(plain2).toBeDefined();
    w2.tokens.push(plain2); // setup change (pay r8 fix): see tokenAccountsOf above
    const rec = record(w2.owner.publicKey.toBase58(), "INV-0001");
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "198.51.100.9"), deps(w2, rec));
    expect(res.status).toBe(200);
  });
});
