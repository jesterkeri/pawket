// Adversary round 1 against the pay routes (unit 85b73df). Each test names the spec rule it checks.
// Needs target/deploy/pockets.so (see pay-routes.test.ts). Nothing here edits production code.
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";

import { DEVNET_MINT, TOKEN_PROGRAM_ID, associatedTokenAddress, initProfile, openInvoice } from "@pawket/pockets-client";
import { Chain, USDC } from "../../../packages/pockets-client/test/harness";

vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => ({ data: [], error: null }) }) }));

import type { PublicInvoiceRecord } from "../src/lib/data/invoices";
import { buildPayTransaction } from "../src/lib/pay/build";
import { rpcReader, type ChainReader } from "../src/lib/pay/chain";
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

function world(amount: bigint, payerHolds: bigint) {
  const chain = new Chain();
  const owner = Keypair.generate();
  chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
  chain.send(openInvoice({ payer: chain.sponsor.publicKey, owner: owner.publicKey, id: onchainInvoiceId(UUID), amount }), [owner]);
  const payer = Keypair.generate();
  const ata = associatedTokenAddress(payer.publicKey, DEVNET_MINT);
  const d = Buffer.alloc(165);
  DEVNET_MINT.toBuffer().copy(d, 0);
  payer.publicKey.toBuffer().copy(d, 32);
  d.writeBigUInt64LE(payerHolds, 64);
  d[108] = 1;
  (chain as unknown as { put: (a: PublicKey, o: PublicKey, d: Uint8Array) => void }).put(ata, TOKEN_PROGRAM_ID, d);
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
  return { owner, payer, reader };
}

const env = { PAWKET_SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "https://rpc.example.test/", PAWKET_SPONSOR_SECRET_KEY: JSON.stringify(Array.from(sponsor.secretKey)) };
const deps = (over: Partial<PayDeps> = {}): PayDeps => ({
  lookup: async () => ({ ok: true, data: record(Keypair.generate().publicKey.toBase58()) }),
  config: () => loadPayConfig(env),
  reader: () => rpcReader("https://rpc.example.test/"),
  limits: testLimits(), // setup change: limits are counted in the database now, shared by every deps
  ...over,
});
const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | "HUNG"> => Promise.race([p, new Promise<"HUNG">((r) => setTimeout(() => r("HUNG"), ms))]);

describe("adversary round 1", () => {
  // Spec: "Every request ends in bounded time." readAccount awaits request.text() with no deadline.
  it("a POST whose body starts and then stalls is answered, not held open forever", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(enc.encode('{"account": "')) }); // never closes
    const req = new Request("https://pawket.test/api/pay/x", { method: "POST", body, duplex: "half" } as RequestInit);
    const res = await withTimeout(handleBuild("pay", UUID, req, deps()), 2000);
    expect(res).not.toBe("HUNG");
  }, 10_000);

  // Spec: "Every request ends in bounded time" and hostile large input. The 2 KB cap is applied only after the whole body is read.
  it("an oversized chunked body is cut off early instead of being read to the end", async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (pulled >= 64 * chunk.length) return c.close();
        pulled += chunk.length;
        c.enqueue(chunk);
      },
    });
    const req = new Request("https://pawket.test/api/pay/x", { method: "POST", body, duplex: "half" } as RequestInit);
    const res = await withTimeout(handleBuild("pay", UUID, req, deps()), 5000);
    expect(res).not.toBe("HUNG");
    expect(pulled).toBeLessThan(8 * chunk.length);
  }, 20_000);

  // Spec: "Settings that are missing or wrong give a plain 'not switched on' answer".
  it("a SOLANA_RPC_URL that is not a usable URL gets the 'not switched on' answer", async () => {
    const bad = { ...env, SOLANA_RPC_URL: "https://" }; // passes loadPayConfig's http(s) check
    const w = world(100n * USDC, 500n * USDC);
    const res = await handleBuild(
      "pay",
      UUID,
      new Request("https://pawket.test/api/pay/x", { method: "POST", body: JSON.stringify({ account: w.payer.publicKey.toBase58() }) }),
      deps({ config: () => loadPayConfig(bad), lookup: async () => ({ ok: true, data: record(w.owner.publicKey.toBase58()) }) }),
    );
    expect((await res.json()).message).toBe("Payments aren't switched on yet. Try again later.");
  });

  // Spec: "a payer without enough dollars is told so before signing" (told the true amounts), and the wallet's
  // message must say what is paid. dollars() truncates to cents.
  it("the 'not enough dollars' message does not say the payer has what the invoice needs", async () => {
    const w = world(1_999_999n, 1_995_000n);
    const r = await buildPayTransaction({ record: record(w.owner.publicKey.toBase58()), account: w.payer.publicKey.toBase58(), cluster: "devnet", sponsor, chain: w.reader });
    expect(r.ok).toBe(false);
    const m = (r as { reason: string }).reason.match(/needs ([\d,.]+) and has ([\d,.]+)/)!;
    expect(parseFloat(m[1]!.replace(/,/g, ""))).toBeGreaterThan(parseFloat(m[2]!.replace(/,/g, "")));
  });

  it("the wallet's message never shows less than the amount the transaction pays", async () => {
    const w = world(1_999_999n, 5n * USDC);
    const r = await buildPayTransaction({ record: record(w.owner.publicKey.toBase58()), account: w.payer.publicKey.toBase58(), cluster: "devnet", sponsor, chain: w.reader });
    expect(r.ok).toBe(true);
    const shown = parseFloat((r as { message: string }).message.match(/: ([\d,.]+) dollars/)![1]!.replace(/,/g, ""));
    expect(shown).toBeGreaterThanOrEqual(1.999999);
  });
});
