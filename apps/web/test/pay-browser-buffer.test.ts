// A browser's Buffer is Next's stand-in, which has none of Node's BigInt reads or writes. On 15 Dec every live payment
// failed because the amount check used one; Node has them, so the other tests could not see it.
import { ComputeBudgetProgram, Keypair, Transaction } from "@solana/web3.js";
import { DEVNET_MINT, associatedTokenAddress, payInvoice } from "@pawket/pockets-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../src/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));

import { payWith, type PayDeps } from "../src/lib/services/pay";
import { PAY_MESSAGES } from "../src/lib/services/pay/messages";

const payer = Keypair.generate();
const sponsor = Keypair.generate();
const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" });
tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }));
tx.add(payInvoice({ payer: payer.publicKey, payerToken: associatedTokenAddress(payer.publicKey, DEVNET_MINT), profileOwner: Keypair.generate().publicKey, cluster: "devnet", goalIds: [0], amount: 1_000_000_000n, id: new Uint8Array(16) }));
tx.partialSign(sponsor);
const transaction = tx.serialize({ requireAllSignatures: false }).toString("base64");

const proto = Buffer.prototype as unknown as Record<string, unknown>;
const bigint = Object.getOwnPropertyNames(proto).filter((k) => /^(read|write)Big/.test(k));
const saved = Object.fromEntries(bigint.map((k) => [k, proto[k]]));
beforeEach(() => bigint.forEach((k) => delete proto[k]));
afterEach(() => void Object.assign(proto, saved));

const account = { address: payer.publicKey.toBase58(), publicKey: payer.publicKey.toBytes(), chains: ["solana:devnet"], features: [] };
const features = { "solana:signAndSendTransaction": { signAndSendTransaction: async () => [{ signature: new Uint8Array(64).fill(1) }] } };
const deps = () =>
  ({
    wallet: { wallet: { name: "Test", features, accounts: [account], chains: ["solana:devnet"], icon: "", version: "1.0.0" }, account },
    build: async () => ({ ok: true, transaction }),
    status: async () => ({ err: null, confirmationStatus: "confirmed" }),
    sendRaw: async () => "sent",
    sleep: async () => {},
    now: () => 0,
    waitMs: 10_000,
    pollMs: 1_000,
  }) as unknown as PayDeps;

it("a $1,000 invoice is paid with the browser's Buffer, and another amount is still refused", async () => {
  expect(bigint.length).toBeGreaterThan(0);
  expect(await payWith(deps, "id", "USDC", 1000)).toMatchObject({ ok: true });
  expect(await payWith(deps, "id", "USDC", 999)).toEqual({ ok: false, reason: PAY_MESSAGES.amountChanged });
});
