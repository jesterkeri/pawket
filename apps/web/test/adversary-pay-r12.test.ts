// Adversary round 12 against the pay routes (unit 1667449). Each test fails against that commit for a real defect.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, initProfile, openInvoice, payInvoice } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import { shortAddress } from "../src/lib/pay/build";
import type { ChainReader } from "../src/lib/pay/chain";
import { loadPayConfig } from "../src/lib/pay/config";
import { handleBuild, type PayDeps } from "../src/lib/pay/handlers";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { limitsFor, testDb, testLimits } from "./pay-limits-env";

const sponsor = Keypair.generate();
const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };

type Put = (a: PublicKey, o: PublicKey, d: Uint8Array) => void;
function fund(chain: Chain, wallet: PublicKey, amount: bigint) {
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  wallet.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(amount, 64);
  d[108] = 1;
  (chain as unknown as { put: Put }).put(associatedTokenAddress(wallet, DEVNET_MINT), TOKEN_PROGRAM_ID, d);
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
  const record = (o: { name?: string | null; state?: "open" | "cancelled" } = {}): PublicInvoiceRecord => ({
    state: o.state ?? "open", id: UUID, number: "INV-0001", clientName: "Okoro Ltd", lineItems: [], currency: "NGN", total: 1, dueDate: "2026-12-20",
    issuedAt: "2026-12-01T00:00:00Z", note: null, from: { name: o.name === undefined ? "Ada" : o.name, city: null, wallet: owner.publicKey.toBase58() },
  });
  return { chain, owner, reader, record };
}
const post = (account: string, ip = "203.0.113.9") => new Request(`https://pawket.test/api/pay/${UUID}`, { method: "POST", body: JSON.stringify({ account }), headers: { "x-real-ip": ip } });
const deps = (reader: ChainReader, rec: PublicInvoiceRecord): PayDeps => ({ lookup: async () => ({ ok: true, data: rec }), config: () => loadPayConfig(env), reader: () => reader, limits: testLimits() });
const json = async (r: Response) => (await r.json()) as { transaction?: string; message?: string };
const rows = async () => Number((await testDb.query<{ n: number }>("select count(*)::int as n from public.pay_limit_counters")).rows[0]!.n);

describe("adversary round 12", () => {
  // Spec (AGENTS.md): "Expired windows are deleted by the same functions, so the counter table stays bounded." and goal 3:
  // the counter table must not grow without bound. Once the global attempt limit is full, a request from a client the table
  // has never seen is refused as "global", yet pay_take_attempt has already inserted that client's own row. Rotating client
  // keys (every IPv6 /64 is a client) then adds one row per refused request for the rest of the window.
  it("requests refused by the full global limit do not add a counter row each", async () => {
    const store = limitsFor(testDb);
    for (let i = 0; i < 3; i++) expect((await store.attempt(`client:seed${i}`, 60, 3, 600)).ok).toBe(true);
    const before = await rows();
    for (let i = 0; i < 200; i++) expect((await store.attempt(`client:v6:flood${i}`, 60, 3, 600)).ok).toBe(false);
    expect((await rows()) - before).toBeLessThan(10);
  });

  // Spec: "Cancellation: an invoice is cancelled once its on-chain cancel is finalized; a payment that lands first shows
  // paid." An invoice already paid on chain, whose database row says cancelled (the owner's cancel never landed), is answered
  // "cancelled" because invoiceAddresses reads the database state before the chain is consulted.
  it("an invoice paid on chain while the database says cancelled shows paid, not cancelled", async () => {
    const w = world();
    const payer = Keypair.generate();
    fund(w.chain, payer.publicKey, 500n * USDC);
    w.chain.send(payInvoice({ payer: payer.publicKey, payerToken: associatedTokenAddress(payer.publicKey, DEVNET_MINT), profileOwner: w.owner.publicKey, cluster: "devnet", goalIds: [], amount: 100n * USDC, id: onchainInvoiceId(UUID) }), [payer]);
    const other = Keypair.generate();
    fund(w.chain, other.publicKey, 500n * USDC);
    const res = await handleBuild("pay", UUID, post(other.publicKey.toBase58()), deps(w.reader, w.record({ state: "cancelled" })));
    const body = await json(res);
    expect(body.transaction).toBeUndefined();
    expect(body.message).toBe("This invoice has already been paid.");
  });

  // Spec: "The recipient is always shown: display name, or shortened wallet address when there is no name." A name made only
  // of characters that draw nothing (Braille blank, Hangul filler) survives shownName, so the message reads: to “⠀”.
  for (const [label, name] of [["a Braille blank", "⠀"], ["a Hangul filler", "ㅤ"]] as const) {
    it(`a name that is only ${label} does not hide the recipient`, async () => {
      const w = world();
      const payer = Keypair.generate();
      fund(w.chain, payer.publicKey, 500n * USDC);
      const res = await handleBuild("pay", UUID, post(payer.publicKey.toBase58()), deps(w.reader, w.record({ name })));
      const body = await json(res);
      expect(body.transaction).toBeTruthy();
      expect(body.message).toContain(shortAddress(w.owner.publicKey.toBase58()));
    });
  }
});
