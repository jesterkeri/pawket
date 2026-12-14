// Adversary round 14 on the public pay page's browser side (44a72af). Each test states what must be true for the payer and fails on the defect.
// Transactions are built with the repo's own encoder (pockets-client payInvoice), as the pay API builds them.
import { ComputeBudgetProgram, Keypair, Transaction } from "@solana/web3.js";
import { DEVNET_MINT, associatedTokenAddress, payInvoice } from "@pawket/pockets-client";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));

import { amountFromDescription } from "../src/lib/services/pay/core";
import { payWith, type PayDeps, type SignatureState } from "../src/lib/services/pay";
import { PAY_MESSAGES } from "../src/lib/services/pay/messages";
import { dollars } from "../src/lib/pay/build";
import { type Connected } from "../src/lib/services/pay/wallets";

const payer = Keypair.generate();
const sponsor = Keypair.generate();
const owner = Keypair.generate();
const BLOCKHASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

/** The transaction as the pay API builds it: a compute limit and one pay_invoice, the sponsor the fee payer and signed. */
function txFor(units: bigint): string {
  const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH });
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }));
  tx.add(payInvoice({ payer: payer.publicKey, payerToken: associatedTokenAddress(payer.publicKey, DEVNET_MINT), profileOwner: owner.publicKey, cluster: "devnet", goalIds: [0, 2], amount: units, id: new Uint8Array(16) }));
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
    build: async () => ({ ok: true, transaction: txFor(1_000_000n) }),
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

describe("the payer signs only the amount the page showed", () => {
  // the page's number is what the info answer's description says, parsed back (amountFromDescription), shown with exact()
  const amounts = [1n, 10_000n, 1_000_000n, 1_999_999n, 2_000_000n, 1_234_500_000n, 123_456_789_012n, 987_654_321_098_765n, 9_007_199_254_740_991n];
  for (const units of amounts) {
    it(`${units} units: the page's own number is accepted, and a transaction for one unit more or less is not`, async () => {
      const shown = amountFromDescription(`Invoice INV-0042: ${dollars(units)} dollars, to \u201cAda\u201d. You pay in dollars.`);
      expect(shown).not.toBeNull();
      const mk = (u: bigint) => deps({ build: async () => ({ ok: true, transaction: txFor(u) }) });
      const same = await payWith(mk(units), "id", "USDC", shown!);
      expect(same.ok, `the amount the page showed was refused: ${!same.ok ? same.reason : ""}`).toBe(true);
      // past a double's exactness the page's own number cannot tell one unit from the next (known limit in pay/AGENTS.md)
      if (units < 1_000_000_000_000n) {
        expect(await payWith(mk(units + 1n), "id", "USDC", shown!)).toEqual({ ok: false, reason: PAY_MESSAGES.amountChanged });
        if (units > 1n) expect(await payWith(mk(units - 1n), "id", "USDC", shown!)).toEqual({ ok: false, reason: PAY_MESSAGES.amountChanged });
      }
    });
  }
});

const saidNothingTaken = (r: { ok: boolean; reason?: string }) => !r.ok && /nothing was taken|nothing was sent|nothing left your wallet/i.test(r.reason ?? "");

describe("timing guards (real timers faked)", () => {
  beforeEach(() => vi.useFakeTimers());

  it("a transaction the server builds at 61 s is not dropped", async () => {
    const build = () => new Promise<{ ok: true; transaction: string }>((res) => setTimeout(() => res({ ok: true, transaction: txFor(1_000_000n) }), 61_000));
    const p = payWith(deps({ build }), "id", "USDC", 1);
    await vi.advanceTimersByTimeAsync(61_500);
    expect((await p).ok).toBe(true);
  });

  it("a wallet that never answers ends, and with a live blockhash never says nothing was taken", async () => {
    const hung = { ...wallet() };
    (hung.wallet.features as Record<string, unknown>)["solana:signAndSendTransaction"] = { signAndSendTransaction: () => new Promise(() => {}) };
    let ended = false;
    const p = payWith(deps({ wallet: hung, sleep: (ms) => new Promise((r) => setTimeout(() => ((clock += ms), r()), ms)), status: async () => null }), "id", "USDC").then((r) => ((ended = true), r));
    await vi.advanceTimersByTimeAsync(400_000);
    const r = await p;
    expect(ended).toBe(true);
    expect(saidNothingTaken(r), `told the payer: ${r.ok ? "(receipt)" : r.reason}`).toBe(false);
  });

  it("a send that never answers (sign-only wallet) is followed, not called failed", async () => {
    const w = wallet();
    (w.wallet as { features: Record<string, unknown> }).features = {
      "solana:signTransaction": { signTransaction: async (i: { transaction: Uint8Array }) => [{ signedTransaction: i.transaction }] },
    };
    const sendRaw = () => new Promise<string>(() => {});
    const p = payWith(deps({ wallet: w, sendRaw, sleep: (ms) => new Promise((r) => setTimeout(() => ((clock += ms), r()), ms)), status: async () => null }), "id", "USDC");
    await vi.advanceTimersByTimeAsync(400_000);
    const r = await p;
    expect(saidNothingTaken(r), `told the payer: ${r.ok ? "(receipt)" : r.reason}`).toBe(false);
  });
});
