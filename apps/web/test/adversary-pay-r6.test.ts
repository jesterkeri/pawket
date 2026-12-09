// Adversary round 6 against the pay routes (unit 12e9db5). Each test names the spec rule it checks.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, createGoal, initProfile, openInvoice, payInvoice, profilePda } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { INVOICE_LIMIT, PAYER_LIMIT } from "../src/lib/pay/ratelimit";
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

describe("adversary round 6", () => {
  // Spec: "Requests from other clients cannot stop a real payer from paying an invoice, except the residual documented
  // in ratelimit.ts", and "a stranger, without spending money, stopping a real payer from paying". ratelimit.ts
  // documents the cost of an invoice as bounded by "a wallet that holds at least the invoice's amount"; it names only
  // the global and owner ceilings as the residual. The wallet address in a POST is not proved: a stranger names four
  // public wallets that already hold the amount (not theirs, none signed for), from one client address, five builds
  // each (PAYER_LIMIT) = INVOICE_LIMIT builds. The real payer, from another client, is then refused for ten minutes,
  // and the stranger can repeat it forever. The stranger holds nothing and spends nothing.
  it("a stranger naming four other people's funded wallets cannot use up an invoice's limit against its real payer", async () => {
    const w = world();
    const bystanders = Array.from({ length: INVOICE_LIMIT.max / PAYER_LIMIT.max }, () => Keypair.generate());
    for (const b of bystanders) fund(w.chain, b.publicKey, 500n * USDC);
    const d = deps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: record(w.owner.publicKey.toBase58()) }) });
    for (const b of bystanders) {
      for (let i = 0; i < PAYER_LIMIT.max; i++) expect((await handleBuild("pay", UUID, post(b.publicKey.toBase58(), "203.0.113.5"), d)).status).toBe(200);
    }
    const real = Keypair.generate();
    fund(w.chain, real.publicKey, 500n * USDC);
    const res = await handleBuild("pay", UUID, post(real.publicKey.toBase58(), "198.51.100.7"), d);
    expect(res.status).toBe(200);
  }, 120_000);

  // Spec: "Anything the program would accept is not refused." The program has no limit on how many goal ids a profile
  // has ever used (16 alive at once; next_goal_id is a u32). build.ts reads only the newest MAX_GOAL_IDS (10,000) ids
  // and refuses everything older as "network". A profile that has created and closed 10,000 goals after its goal 0
  // is a state a user can reach, written here straight into the profile (10,000 create/close pairs would take far
  // longer): the program takes the payment, the route does not.
  it("an owner whose one live goal is more than 10,000 ids old can still be paid", async () => {
    const w = world();
    w.chain.setTime(1_000_000n);
    w.chain.send(createGoal({ payer: w.chain.sponsor.publicKey, owner: w.owner.publicKey, goalId: 0, target: 50n * USDC, unlockAt: 0n }), [w.owner]);
    const profileAddr = profilePda(w.owner.publicKey)[0];
    const acct = w.chain.svm.getAccount(profileAddr.toBase58() as never) as unknown as { data: Uint8Array; programAddress: string };
    const data = Buffer.from(acct.data);
    // layout: 8 discriminator, 3 keys, 4 u16 shares, 4 u8 order, 4 u64 targets, 5 u64 balances, then next_goal_id, goal_count
    const at = 8 + 96 + 8 + 4 + 32 + 40;
    expect(data.readUInt32LE(at + 4)).toBe(1);
    data.writeUInt32LE(10_001, at);
    put(w.chain, profileAddr, new PublicKey(acct.programAddress), data);

    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    const d = deps({ reader: () => w.reader, lookup: async () => ({ ok: true, data: record(w.owner.publicKey.toBase58()) }) });
    const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58(), "198.51.100.7"), d);
    const body = await res.json();
    // ground truth: the program takes the payment naming goal 0
    const ix = payInvoice({ payer: payer.publicKey, payerToken: associatedTokenAddress(payer.publicKey, DEVNET_MINT), profileOwner: w.owner.publicKey, cluster: "devnet", goalIds: [0], amount: 100n * USDC, id: onchainInvoiceId(UUID) });
    expect(w.chain.trySend(ix, [payer]).error).toBeUndefined();
    expect(body.message).toBeTypeOf("string");
    expect(res.status).toBe(200);
  }, 120_000);
});
