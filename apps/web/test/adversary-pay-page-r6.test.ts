// Adversary round 6 on the public pay page (12c8f39). Each test states what must be true and fails on the defect.
import { ComputeBudgetProgram, Keypair, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { deposit, payInvoice as payInvoiceInstruction, TOKEN_PROGRAM_ID } from "@pawket/pockets-client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = "0e5b9c5e-3b0e-4c53-9a5e-7d2f9c1d4b66";
const OWNER_WALLET = Keypair.generate().publicKey.toBase58();

// The pay API's own handlers are replaced by one that answers like handleInfo does for an open invoice; the record is what
// the database function public_invoice returns. getPublicInvoice (the server action the page calls) is the real one.
const db = vi.hoisted(() => ({ record: null as unknown }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/pay/handlers", () => {
  const defaultDeps = { lookup: async () => ({ ok: true, data: db.record }) };
  return {
    defaultDeps,
    clientOf: () => null,
    handleBuild: async () => Response.json({}, { status: 500 }),
    handleInfo: async (_k: string, _id: string, _o: string, deps: { lookup: (id: string) => Promise<unknown> }) => {
      await deps.lookup(ID);
      return Response.json({ type: "action", description: "Invoice INV-0042: 25.00 dollars, to “Ada Obi”. You pay in dollars." }, { status: 200 });
    },
  };
});

const { getPublicInvoice } = await import("../src/lib/services/pay/actions");
const { payWith } = await import("../src/lib/services/pay/index");
const { base58 } = await import("../src/lib/services/pay/wallets");

const record = {
  state: "open" as const, id: ID, number: "INV-0042", clientName: "Halden Studio", lineItems: [{ label: "Logo", qty: 1, unitPrice: 25 }], currency: "USD" as const, total: 25,
  dueDate: "2026-12-20", issuedAt: "2026-12-06", note: null, from: { name: "Ada Obi", city: "Lagos", wallet: OWNER_WALLET },
};

beforeEach(() => {
  db.record = record;
});

/* ------------------------------------------------------------- no private data of the owner */

describe("the public invoice does not carry the owner's wallet address", () => {
  it("the answer the page's server action sends to every visitor holds no full owner wallet (the pay API itself only ever shortens it)", async () => {
    // PayView never shows from.wallet, yet getPublicInvoice returns it in the payload any visitor (or anyone calling the
    // server action with the invoice id) can read. /api/pay and /api/actions/pay name the owner by name or by
    // shortAddress (first 4 and last 4) only, so the full address links the invoice to the owner's on-chain wallet.
    const view = await getPublicInvoice(ID);
    expect(view.state).toBe("open");
    expect(JSON.stringify(view)).not.toContain(OWNER_WALLET);
  });
});

/* ------------------------------------------------------------- only the amount the page showed is moved */

const BLOCKHASH = "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k";
const clock = () => {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
};

/** A built transaction as the pay API hands it out (sponsor first), plus whatever `extra` adds after the pay_invoice. */
function built(extra: (payer: Keypair, token: Keypair, owner: Keypair) => TransactionInstruction[]) {
  const payer = Keypair.generate();
  const sponsor = Keypair.generate();
  const owner = Keypair.generate();
  const token = Keypair.generate();
  const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH });
  // the invoice's own pay_invoice, for exactly the 25.00 the page showed
  tx.add(payInvoiceInstruction({ payer: payer.publicKey, payerToken: token.publicKey, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [], amount: 25_000_000n, id: new Uint8Array(16) }));
  tx.add(...extra(payer, token, owner));
  tx.partialSign(sponsor);
  const unsigned = Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64");
  return { payer, unsigned, signature: base58(tx.signature!) };
}

const tokenTransfer = (source: Keypair, to: Keypair, owner: Keypair, amount: bigint) => {
  const data = Buffer.alloc(9);
  data[0] = 3; // spl-token Transfer
  data.writeBigUInt64LE(amount, 1);
  return new TransactionInstruction({
    programId: TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: source.publicKey, isSigner: false, isWritable: true },
      { pubkey: to.publicKey, isSigner: false, isWritable: true },
      { pubkey: owner.publicKey, isSigner: true, isWritable: false },
    ],
    data,
  });
};

describe("the payer signs only a transaction that moves exactly the amount the page showed", () => {
  it.each([
    [
      "a second instruction that moves 1,000 more dollars from the payer into the owner's profile (deposit)",
      (payer: Keypair, token: Keypair, owner: Keypair) => [
        deposit({ payer: payer.publicKey, payerToken: token.publicKey, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [], amount: 1_000_000_000n, useSplit: true }),
      ],
    ],
    [
      "a plain token transfer of 1,000 dollars from the payer's token account to a stranger",
      (payer: Keypair, token: Keypair) => [tokenTransfer(token, Keypair.generate(), payer, 1_000_000_000n)],
    ],
    [
      "a transfer of the payer's SOL to a stranger",
      (payer: Keypair) => [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1_000_000_000 })],
    ],
  ])("is never handed to the wallet: %s", async (_name, extra) => {
    // the page showed 25.00 USDC and checks the one pay_invoice for 25.00; anything else in the transaction goes unchecked
    const b = built(extra);
    const c = clock();
    const asked: Uint8Array[] = [];
    const wallet = {
      wallet: { features: { "solana:signAndSendTransaction": { signAndSendTransaction: async (i: { transaction: Uint8Array }) => (asked.push(i.transaction), [{ signature: Uint8Array.from({ length: 64 }, (_, k) => k + 1) }]) } } },
      account: { address: b.payer.publicKey.toBase58() },
    } as never;
    const r = await payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b.unsigned }),
        sendRaw: async () => b.signature,
        status: async (s: string) => (s === b.signature ? { err: null, confirmationStatus: "confirmed" } : null),
        blockhashValid: async () => true,
        ...c,
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
      25,
    );
    expect(asked.length, "the wallet was asked to sign more than the 25.00 USDC the page showed").toBe(0);
    expect(r.ok).toBe(false);
  });

  it("control: the transaction the pay API really builds (compute limit and the one pay_invoice) is handed to the wallet", async () => {
    const b = built(() => [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })]);
    const c = clock();
    const asked: Uint8Array[] = [];
    const wallet = {
      wallet: { features: { "solana:signAndSendTransaction": { signAndSendTransaction: async (i: { transaction: Uint8Array }) => (asked.push(i.transaction), [{ signature: Uint8Array.from({ length: 64 }, (_, k) => k + 1) }]) } } },
      account: { address: b.payer.publicKey.toBase58() },
    } as never;
    const r = await payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b.unsigned }),
        sendRaw: async () => b.signature,
        status: async (s: string) => (s === b.signature ? { err: null, confirmationStatus: "confirmed" } : null),
        blockhashValid: async () => true,
        ...c,
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
      25,
    );
    expect(asked.length).toBe(1);
    expect(r.ok).toBe(true);
  });
});
