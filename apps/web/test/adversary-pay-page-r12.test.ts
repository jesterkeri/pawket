// Adversary round 12 on the public pay page's browser side (3f993a5). Each test states what must be true for the payer and fails on the defect.
// The live path is used (payInvoice with the real Connection wiring), with the RPC connection replaced by a node model.
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const BLOCKHASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const payer = Keypair.generate();
const sponsor = Keypair.generate();

const low = vi.hoisted(() => ({
  buildPayment: vi.fn(),
  connect: vi.fn(),
  signAndSend: vi.fn(),
  /** the node as the payer's browser asks it */
  node: { statusCalls: [] as { history: boolean | undefined; at: number }[], landedAt: 0, firstCallAt: -1 },
}));
vi.mock("@/lib/services/pay/actions", () => ({ getPublicInvoice: vi.fn(), getPayLink: vi.fn(), buildPayment: low.buildPayment }));
vi.mock("@/lib/services/pay/wallets", async (orig) => ({
  ...(await orig<typeof import("@/lib/services/pay/wallets")>()),
  installedWallets: () => [{ name: "Phantom", features: {}, chains: ["solana:devnet"], accounts: [] }],
  connect: low.connect,
  signAndSend: low.signAndSend,
}));
vi.mock("@solana/web3.js", async (orig) => ({
  ...(await orig<typeof import("@solana/web3.js")>()),
  Connection: class {
    // Solana's recent status cache holds about 300 slots (2 minutes); older signatures are found only with searchTransactionHistory.
    async getSignatureStatuses(_sigs: string[], cfg?: { searchTransactionHistory?: boolean }) {
      const now = Date.now();
      low.node.statusCalls.push({ history: cfg?.searchTransactionHistory, at: now });
      if (low.node.firstCallAt < 0) {
        // the first look, right after the send: not in a block yet. Then the lid is closed for ten minutes.
        low.node.firstCallAt = now;
        low.node.landedAt = now + 2_000;
        vi.setSystemTime(now + 600_000);
        return { value: [null] };
      }
      const age = now - low.node.landedAt;
      if (!cfg?.searchTransactionHistory && age > 150_000) return { value: [null] };
      return { value: [{ err: null, confirmationStatus: "finalized" }] };
    }
    // its blockhash is long dead by then
    async isBlockhashValid() {
      return { value: false };
    }
    async sendRawTransaction() {
      return "unused";
    }
  },
}));

const { payInvoice, connectPayerWallet } = await import("../src/lib/services/pay");

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  low.node.statusCalls = [];
  low.node.firstCallAt = -1;
});

describe("'nothing was taken' is only said when the payment can no longer have landed", () => {
  it("a payment that lands while the page sleeps (a closed lid) is not called 'expired, nothing was taken'", async () => {
    // The wallet sent the payment; it was taken into a block two seconds later; the payer's laptop slept for ten minutes. On waking, the
    // page's wait is over, so it takes its last look. That look (and the one after the blockhash is found dead) asks the node with
    // searchTransactionHistory false, which no longer knows a signature older than the status cache: it answers "not seen", the blockhash
    // is dead, and the page says nothing was taken. The payment is on chain; the payer pays again and pays twice.
    const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH }).add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: sponsor.publicKey, lamports: 1 }),
    );
    tx.partialSign(sponsor);
    const b64 = Buffer.from(tx.serialize({ requireAllSignatures: false })).toString("base64");
    low.buildPayment.mockResolvedValue({ ok: true, transaction: b64 });
    low.connect.mockResolvedValue({ wallet: {}, account: { address: payer.publicKey.toBase58() } });
    low.signAndSend.mockResolvedValue("ignored");

    const connected = connectPayerWallet("Phantom");
    await vi.runAllTimersAsync();
    expect((await connected).ok).toBe(true);

    const paying = payInvoice("0e5b9c5e-3b0e-4c53-9a5e-7d2f9c1d4b66", "USDC");
    await vi.runAllTimersAsync();
    const r = await paying;

    // the payment is on chain: it is a receipt, or at least never "nothing was taken"
    const saidNothingTaken = !r.ok && /nothing was taken|nothing was sent|nothing left your wallet/i.test(r.reason);
    expect(saidNothingTaken, `the page told the payer: ${r.ok ? "(receipt)" : r.reason}`).toBe(false);
  });
});
