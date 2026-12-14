// Conformance tests for Codex Pay page review round 1 (setup copied from services-pay-client.test.ts).
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));

import { payWith, type PayDeps, type SignatureState } from "../src/lib/services/pay";
import { PAY_MESSAGES } from "../src/lib/services/pay/messages";
import { base58, type Connected } from "../src/lib/services/pay/wallets";

const payer = Keypair.generate();
const sponsor = Keypair.generate();
const BLOCKHASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** A built transaction's id: its first signature, the sponsor's. */
const ownSig = (b64: string) => base58(Transaction.from(Buffer.from(b64, "base64")).signature!);
function txBase64(): string {
  const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH }).add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: sponsor.publicKey, lamports: 1 }));
  tx.partialSign(sponsor);
  return Buffer.from(tx.serialize({ requireAllSignatures: false })).toString("base64");
}

const SIG = Uint8Array.from({ length: 64 }, (_, i) => i + 1);
function wallet(over: { sign?: (tx: Uint8Array) => Promise<unknown>; sendOnly?: boolean } = {}): { c: Connected; seen: Uint8Array[] } {
  const seen: Uint8Array[] = [];
  const account = { address: payer.publicKey.toBase58(), publicKey: payer.publicKey.toBytes(), chains: ["solana:devnet"], features: [] };
  const sign = over.sign ?? (async () => [{ signature: SIG }]);
  const features: Record<string, unknown> = over.sendOnly
    ? { "solana:signTransaction": { signTransaction: async (i: { transaction: Uint8Array }) => (seen.push(i.transaction), sign(i.transaction)) } }
    : { "solana:signAndSendTransaction": { signAndSendTransaction: async (i: { transaction: Uint8Array }) => (seen.push(i.transaction), sign(i.transaction)) } };
  return { c: { wallet: { name: "Test", features, accounts: [account], chains: ["solana:devnet"], icon: "", version: "1.0.0" } as never, account: account as never }, seen };
}

let clock = 0;
function deps(over: Partial<PayDeps> & { wallet?: Connected | null } = {}): () => PayDeps {
  return () => ({
    wallet: wallet().c,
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

describe("a lagging node never makes the page say nothing was taken while the payment can still land (Codex pay r1 #2)", () => {
  it("not seen and the blockhash unknown to the node for a while, then confirmed: a receipt", async () => {
    let n = 0;
    // the node behind: it does not know the blockhash or the payment for the first looks
    const status = async (): Promise<SignatureState> => (++n < 5 ? null : { err: null, confirmationStatus: "confirmed" });
    const r = await payWith(deps({ status, blockhashValid: async () => n < 5 ? false : true }), "id", "USDC");
    expect(r.ok).toBe(true);
  });
  it("a failure seen only at 'processed', then confirmed without one: a receipt", async () => {
    let n = 0;
    const status = async (): Promise<SignatureState> =>
      ++n < 3 ? { err: { InstructionError: [0, "Custom"] }, confirmationStatus: "processed" } : { err: null, confirmationStatus: "confirmed" };
    expect((await payWith(deps({ status }), "id", "USDC")).ok).toBe(true);
  });
  it("a confirmed failure is still a failure", async () => {
    const status = async (): Promise<SignatureState> => ({ err: { InstructionError: [0, "Custom"] }, confirmationStatus: "confirmed" });
    expect(await payWith(deps({ status }), "id", "USDC")).toEqual({ ok: false, reason: PAY_MESSAGES.failedOnChain });
  });
  // CHANGED (Codex Pay r2): the browser's node can lag the one that took the payment, so a dead blockhash there proves
  // nothing: never seen for the whole wait is "check your wallet", never "expired, nothing taken"
  it("never seen for the whole wait and the blockhash dead: check your wallet", async () => {
    expect(await payWith(deps({ status: async () => null, blockhashValid: async () => false }), "id", "USDC")).toEqual({ ok: false, reason: PAY_MESSAGES.unconfirmed });
  });
  it("never seen, and the blockhash cannot be read at the end: check your wallet, never 'nothing taken'", async () => {
    const r = await payWith(deps({ status: async () => null, blockhashValid: async () => Promise.reject(new Error("down")) }), "id", "USDC");
    expect(r).toEqual({ ok: false, reason: PAY_MESSAGES.unconfirmed });
  });
});
