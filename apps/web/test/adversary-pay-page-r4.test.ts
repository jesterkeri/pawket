// Adversary round 4 on the public pay page (050296d). Each test states what must be true for the payer and fails on the defect.
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = "0e5b9c5e-3b0e-4c53-9a5e-7d2f9c1d4b66";

const { payWith, requestTestDollars } = await vi.importActual<typeof import("../src/lib/services/pay/index")>("../src/lib/services/pay/index");
const { base58 } = await import("../src/lib/services/pay/wallets");

const BLOCKHASH = "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k";
/** A transaction the way the pay API hands it out: the sponsor (fee payer) has signed, the payer has not. */
function built() {
  const payer = Keypair.generate();
  const sponsor = Keypair.generate();
  const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH });
  tx.add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }));
  tx.partialSign(sponsor);
  const unsigned = Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64");
  return { payer, sponsor, tx, unsigned, signature: base58(tx.signature!) };
}
function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------- "not sent" only when it was not sent */

describe("a wallet error is called a refusal only when it is one", () => {
  it.each([
    // a wallet that broadcast the payment and then lost its own connection while waiting for confirmation
    "connect ECONNREFUSED 127.0.0.1:8899",
    "Failed to fetch (net::ERR_CONNECTION_REFUSED)",
    // an RPC that answered the wallet's confirmation poll with a 403
    "403 Forbidden: access denied",
  ])("does not tell the payer 'nothing left your wallet' for %j when the payment is confirmed on the network", async (message) => {
    const b = built();
    const c = clock();
    const wallet = {
      wallet: { features: { "solana:signAndSendTransaction": { signAndSendTransaction: async () => { throw new Error(message); } } } },
      account: { address: b.payer.publicKey.toBase58() },
    } as never;
    const r = await payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b.unsigned }),
        sendRaw: async () => b.signature,
        // the payment did land: this invoice's own transaction is confirmed
        status: async (s: string) => (s === b.signature ? { err: null, confirmationStatus: "confirmed" } : null),
        blockhashValid: async () => true,
        ...c,
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
    );
    // only a payer's own "no" (code 4001, or a wallet that names its error a rejection) means nothing was sent
    if (!r.ok) {
      expect(r.cancelled).not.toBe(true);
      expect(r.reason).not.toMatch(/nothing left your wallet|not sent/i);
    }
  });
});

/* ------------------------------------------------------------- a send that never answers ends */

describe("a send that never answers ends", () => {
  it("settles when the wallet signs but the network send (sendRaw) never answers", async () => {
    const b = built();
    const wallet = {
      wallet: { features: { "solana:signTransaction": { signTransaction: async () => [{ signedTransaction: b.tx.serialize({ requireAllSignatures: false, verifySignatures: false }) }] } } },
      account: { address: b.payer.publicKey.toBase58() },
    } as never;
    let done = false;
    const c = clock();
    void payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b.unsigned }),
        // the browser's fetch to the node never gets an answer
        sendRaw: () => new Promise<never>(() => {}),
        status: async () => null,
        blockhashValid: async () => true,
        ...c,
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
    ).then(() => (done = true));
    // the page says "Approve it in your wallet. This page updates once the network confirms it." for ever
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(done).toBe(true);
  });
});

describe("a test dollar request that never answers does not lock the payer out", () => {
  it("requestTestDollars settles when the route never answers (it holds Pay and Change disabled while it is pending)", async () => {
    vi.stubGlobal("fetch", () => new Promise<never>(() => {}));
    let r: { ok: boolean; reason?: string } | null = null;
    void requestTestDollars(ID, Keypair.generate().publicKey.toBase58()).then((x) => (r = x));
    // the page keeps "Get test dollars" loading, the Change link and the Pay button disabled until this settles
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(r).not.toBeNull();
    expect(r!.ok).toBe(false);
  });
});
