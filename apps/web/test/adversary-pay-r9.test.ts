// Adversary round 9 against the pay routes (unit 36ed7aa). Each test names the spec rule it checks.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, initProfile, openInvoice, payInvoice } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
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
/** A token account of the mint at `address`, whose SPL authority is `authority`. */
function tokenAt(chain: Chain, address: PublicKey, authority: PublicKey, amount: bigint) {
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  authority.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(amount, 64);
  d[108] = 1;
  put(chain, address, TOKEN_PROGRAM_ID, d);
}
function world(amount = 500n * USDC) {
  const chain = new Chain();
  chain.svm.airdrop(sponsor.publicKey.toBase58() as never, 10_000_000_000n as never);
  const owner = Keypair.generate();
  chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(UUID), amount }), [owner]);
  const tokens: PublicKey[] = [];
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
    // As getTokenAccountsByOwner does: every registered token account of the mint whose authority is `o`, in the order registered.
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
const payIx = (w: ReturnType<typeof world>, payer: PublicKey, payerToken: PublicKey) =>
  payInvoice({ payer, payerToken, profileOwner: w.owner.publicKey, cluster: "devnet", goalIds: [], amount: 500n * USDC, id: onchainInvoiceId(UUID) });

describe("adversary round 9", () => {
  // Spec: "Anything the program would accept is not refused, except the documented bounds on goal history."
  // PayIn takes any token account of the mint whose SPL authority is the payer. A keypair's own address can be
  // initialised as a token account that names itself as authority; the program takes that payment (ground truth
  // below). The route puts the payer's address in twice (signer, and writable token account), the account merges
  // into one writable signer, and assertSponsorSafe's `numReadonlySignedAccounts !== 1` throws, so the payer is
  // told "can't reach the network".
  it("a payer whose only dollars sit in a token account at their own address is not refused", async () => {
    const payer = Keypair.generate();
    const truth = world(500n * USDC);
    tokenAt(truth.chain, payer.publicKey, payer.publicKey, 900n * USDC);
    expect(truth.chain.trySend(payIx(truth, payer.publicKey, payer.publicKey), [payer]).error).toBeUndefined();

    const w = world(500n * USDC);
    tokenAt(w.chain, payer.publicKey, payer.publicKey, 900n * USDC);
    w.tokens.push(payer.publicKey);
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "198.51.100.20"), deps(w, record(w.owner.publicKey.toBase58())));
    expect(res.status).toBe(200);
  });

  // Same rule. build.ts looks only at the first MAX_PAYER_ACCOUNTS (50) token accounts the node lists, and the
  // spec's only documented bound is on goal history. A payer with 50 empty accounts listed ahead of the one that
  // holds the dollars is told they hold nothing, although the program takes the payment from that account.
  it("a payer with more than 50 token accounts of the mint is not refused when a later one can pay", async () => {
    const payer = Keypair.generate();
    const fill = (w: ReturnType<typeof world>) => {
      for (let i = 0; i < 50; i++) w.tokens.push(w.chain.tokenAccount(payer.publicKey, 0n));
      const rich = w.chain.tokenAccount(payer.publicKey, 900n * USDC);
      w.tokens.push(rich);
      return rich;
    };
    const truth = world(500n * USDC);
    const richTruth = fill(truth);
    expect(truth.chain.trySend(payIx(truth, payer.publicKey, richTruth), [payer]).error).toBeUndefined();

    const w = world(500n * USDC);
    fill(w);
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "198.51.100.21"), deps(w, record(w.owner.publicKey.toBase58())));
    expect(res.status).toBe(200);
  });
});
