// Adversary round 11 on the public pay page's browser side (baa4e05). Each test states what must be true and fails on the defect.
// Setup copied from pay-r1-codex.test.ts.
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));

import { payWith, type PayDeps, type SignatureState } from "../src/lib/services/pay";
import { PAY_MESSAGES } from "../src/lib/services/pay/messages";
import { base58, type Connected } from "../src/lib/services/pay/wallets";

const payer = Keypair.generate();
const sponsor = Keypair.generate();
const BLOCKHASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
function txBase64(signed = true): string {
  const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH }).add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: sponsor.publicKey, lamports: 1 }));
  if (signed) tx.partialSign(sponsor);
  return Buffer.from(tx.serialize({ requireAllSignatures: false })).toString("base64");
}

const SIG = Uint8Array.from({ length: 64 }, (_, i) => i + 1);
function wallet(): Connected {
  const account = { address: payer.publicKey.toBase58(), publicKey: payer.publicKey.toBytes(), chains: ["solana:devnet"], features: [] };
  const features = { "solana:signAndSendTransaction": { signAndSendTransaction: async () => [{ signature: SIG }] } };
  return { wallet: { name: "Test", features, accounts: [account], chains: ["solana:devnet"], icon: "", version: "1.0.0" } as never, account: account as never };
}

let clock = 0;
function deps(over: Partial<PayDeps> = {}): () => PayDeps {
  return () => ({
    wallet: wallet(),
    build: async () => ({ ok: true, transaction: txBase64() }),
    status: async () => ({ err: null, confirmationStatus: "confirmed" }),
    blockhashValid: async () => true,
    sendRaw: async () => "sent",
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
    waitMs: 10_000,
    pollMs: 1_000,
    ...over,
  });
}
beforeEach(() => (clock = 0));

describe("'nothing was taken' is only said when the payment can no longer land", () => {
  it("a payment that lands between the last look and the blockhash check is not called expired", async () => {
    // The last look finds nothing while the blockhash is still alive. The blockhash then dies (that is what the next read says),
    // and the transaction was taken into a block in between: the code never looks at the signature again after the blockhash read.
    let blockhashRead = false;
    const status = async (): Promise<SignatureState> => (blockhashRead ? { err: null, confirmationStatus: "confirmed" } : null);
    const blockhashValid = async () => ((blockhashRead = true), false);
    const r = await payWith(deps({ status, blockhashValid }), "id", "USDC");
    // CHANGED (Codex Pay r2): "expired" no longer exists; the rule still holds as "never told nothing was taken"
    expect(r.ok || r.reason !== PAY_MESSAGES.rejected).toBe(true);
    expect(r).not.toMatchObject({ ok: false, reason: expect.stringMatching(/nothing was taken/i) });
  });
});

describe("a receipt is only for the transaction the pay API built", () => {
  it("a built transaction with no sponsor signature does not let the wallet's own signature name the receipt", async () => {
    // The page watches the built transaction's first signature so that a signature the wallet names (any other transaction's)
    // is never trusted. When that first signature is absent the code falls back to the wallet's: here a confirmed foreign transaction.
    const foreign = base58(SIG);
    const status = vi.fn(async (sig: string): Promise<SignatureState> => (sig === foreign ? { err: null, confirmationStatus: "confirmed" } : null));
    const r = await payWith(deps({ build: async () => ({ ok: true, transaction: txBase64(false) }), status }), "id", "USDC");
    expect(r.ok).toBe(false);
  });
});

describe("the wait ends when the payer's clock steps backwards", () => {
  it("an hour back (a clock correction after waking) does not turn a 60 s wait into an hour", async () => {
    let looks = 0;
    const status = async (): Promise<SignatureState> => {
      looks++;
      if (looks === 1) clock -= 3_600_000;
      if (looks > 5_000) throw new Error("the wait never ended");
      return null;
    };
    await payWith(deps({ status, waitMs: 60_000, pollMs: 1_500 }), "id", "USDC");
    // 60 s at one look per 1.5 s is 40 looks; a few more for the last look
    expect(looks).toBeLessThanOrEqual(100);
  });
});
