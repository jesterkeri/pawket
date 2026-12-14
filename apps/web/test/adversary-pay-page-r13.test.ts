// Adversary round 13 on the public pay page's browser side (e16845a). Each test states what must be true for the payer and fails on the defect.
// Setup copied from pay-r1-codex.test.ts.
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));

import { payWith, type PayDeps, type SignatureState } from "../src/lib/services/pay";
import { type Connected } from "../src/lib/services/pay/wallets";
import { PAY_MESSAGES } from "../src/lib/services/pay/messages";

const payer = Keypair.generate();
const sponsor = Keypair.generate();
const BLOCKHASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
function txBase64(): string {
  const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH }).add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: sponsor.publicKey, lamports: 1 }));
  tx.partialSign(sponsor);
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
    waitMs: 60_000,
    pollMs: 1_500,
    ...over,
  });
}
beforeEach(() => (clock = 0));

describe("'nothing was taken' is only said when the payment can no longer land, whatever the payer's clock does", () => {
  it("a clock stepped forward during the wait (a time sync) does not end it at once and call a payment still on its way 'expired'", async () => {
    // The wallet sent the payment. The node the page asks is a few seconds behind: it has not seen the payment, nor the
    // blockhash (so it calls that "not valid"). Three polls (4.5 s) later it has caught up and the payment is confirmed.
    // One second after the send the payer's clock is stepped forward an hour (a time sync after a bad clock, a VM resuming).
    // The wait is measured on that clock, so it is over at once: the last look and the one after the "dead" blockhash both
    // ask the node that is still behind, and the page says the payment expired and nothing was taken. It lands a moment later.
    let polls = 0;
    const caughtUp = () => polls >= 3;
    const status = async (): Promise<SignatureState> => (caughtUp() ? { err: null, confirmationStatus: "confirmed" } : null);
    const blockhashValid = async () => caughtUp();
    const sleep = async (ms: number) => {
      polls++;
      clock += ms;
      if (polls === 1) clock += 3_600_000;
    };
    const r = await payWith(deps({ status, blockhashValid, sleep }), "id", "USDC");
    const saidNothingTaken = !r.ok && /nothing was taken|nothing was sent|nothing left your wallet/i.test(r.reason);
    expect(saidNothingTaken, `the page told the payer: ${r.ok ? "(receipt)" : r.reason}`).toBe(false);
    // CHANGED (r13 fix): a receipt is not required here. A clock stepped forward looks the same to the page as a device
    // that slept past the wait, and adversary-pay-page-r10 requires that wait to end (within the wait plus one read). So
    // the wait ends, and the payer is told to check their wallet, never that nothing was taken.
    expect(r).toEqual({ ok: false, reason: PAY_MESSAGES.unconfirmed });
  });

  it("control: the same lagging node with the clock steady gives a receipt", async () => {
    let polls = 0;
    const caughtUp = () => polls >= 3;
    const status = async (): Promise<SignatureState> => (caughtUp() ? { err: null, confirmationStatus: "confirmed" } : null);
    const blockhashValid = async () => caughtUp();
    const sleep = async (ms: number) => {
      polls++;
      clock += ms;
    };
    expect((await payWith(deps({ status, blockhashValid, sleep }), "id", "USDC")).ok).toBe(true);
  });
});

describe("the page's server actions have the pay routes' time limit", () => {
  it("/pay/[id] declares maxDuration of at least 60 s, because buildPayment and getPublicInvoice run in its function", async () => {
    // The browser waits 62 s for a transaction or an invoice because the pay routes stop at 60 s. But the browser does not
    // call those routes: it calls server actions (services/pay/actions.ts), and a server action runs under the limit of the
    // page it is called from. Both pay routes export maxDuration = 60 (and the handlers budget 51.5 s against it); the page
    // exports nothing, so the platform's default limit can cut an action off before its own 51.5 s budget, and the payer is
    // told "the network didn't answer" for an answer the server would have sent in time.
    const page = (await import("../src/app/pay/[id]/page")) as { maxDuration?: number };
    expect(page.maxDuration ?? 0).toBeGreaterThanOrEqual(60);
  });
});
