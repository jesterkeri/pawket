// The browser side of the wired pay page: a fake Wallet Standard wallet and a fake node, no network.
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

describe("what is refused without touching a wallet", () => {
  it.each(["USDT", "SOL"] as const)("%s", async (t) => {
    const build = vi.fn();
    const r = await payWith(deps({ build }), "id", t);
    expect(r).toEqual({ ok: false, reason: PAY_MESSAGES.tokenNotTaken(t) });
    expect(build).not.toHaveBeenCalled();
  });
  it("USDC from another chain", async () => {
    const build = vi.fn();
    expect(await payWith(deps({ build }), "id", { cctp: "Base" })).toEqual({ ok: false, reason: PAY_MESSAGES.chainNotTaken });
    expect(build).not.toHaveBeenCalled();
  });
  it("no connected wallet", async () => {
    expect(await payWith(deps({ wallet: null }), "id", "USDC")).toEqual({ ok: false, reason: PAY_MESSAGES.noWallet });
  });
});

describe("paying", () => {
  it("the wallet gets the API's transaction byte for byte, and a confirmed payment is a receipt", async () => {
    const w = wallet();
    const b64 = txBase64();
    const r = await payWith(deps({ wallet: w.c, build: async () => ({ ok: true, transaction: b64 }) }), "id", "USDC");
    expect(Buffer.from(w.seen[0]!).toString("base64")).toBe(b64);
    // CHANGED (adversary pay page r3): the receipt names the built transaction's own id (its first signature, the
    // sponsor's), never a signature the wallet returns, which could be any other confirmed transaction's
    expect(r).toMatchObject({ ok: true, txUrl: `https://explorer.solana.com/tx/${ownSig(b64)}?cluster=devnet` });
    if (r.ok) expect(new Date(r.paidAt).toISOString()).toBe(r.paidAt);
  });
  it("asks the API for the connected wallet's own address", async () => {
    const build = vi.fn(async () => ({ ok: true as const, transaction: txBase64() }));
    await payWith(deps({ build }), "inv-1", "USDC");
    expect(build).toHaveBeenCalledWith("inv-1", payer.publicKey.toBase58());
  });
  it("the API's reason (already paid, cancelled, no dollars) is shown as is and no wallet is asked", async () => {
    const w = wallet();
    const r = await payWith(deps({ wallet: w.c, build: async () => ({ ok: false, reason: "This invoice has already been paid." }) }), "id", "USDC");
    expect(r).toEqual({ ok: false, reason: "This invoice has already been paid." });
    expect(w.seen).toEqual([]);
  });
  // CHANGED (Codex Pay r2): only the standard user-rejected code (4001) is a cancellation; a refusal-shaped message alone
  // can come after the send (signAndSend spans both), so it is followed, and confirmed it is a receipt
  it("a wallet that refuses is a cancellation, nothing left the wallet", async () => {
    const w = wallet({ sign: async () => Promise.reject(Object.assign(new Error("User rejected the request."), { code: 4001 })) });
    expect(await payWith(deps({ wallet: w.c }), "id", "USDC")).toEqual({ ok: false, cancelled: true, reason: PAY_MESSAGES.rejected });
  });
  it("a refusal-shaped wallet error without the code is followed: a receipt once it confirms, else check your wallet", async () => {
    const err = () => Promise.reject(Object.assign(new Error("User rejected the request."), { name: "WalletSignTransactionError" }));
    const paid = await payWith(deps({ wallet: wallet({ sign: err }).c, status: async () => ({ err: null, confirmationStatus: "confirmed" }) }), "id", "USDC");
    expect(paid.ok).toBe(true);
    const unknown = await payWith(deps({ wallet: wallet({ sign: err }).c, status: async () => null, blockhashValid: async () => false }), "id", "USDC");
    expect(unknown).toEqual({ ok: false, reason: PAY_MESSAGES.sendUnknown });
  });
  // CHANGED (adversary pay page r2, then Codex Pay r2): a wallet that throws may already have sent, so its payment is
  // followed before anything is said; never seen, it is "we couldn't tell", never "nothing was taken"
  it("a wallet that breaks is followed, and never seen it says check your wallet", async () => {
    const w = wallet({ sign: async () => Promise.reject(new Error("kaboom")) });
    expect(await payWith(deps({ wallet: w.c, status: async () => null, blockhashValid: async () => false }), "id", "USDC")).toEqual({ ok: false, reason: PAY_MESSAGES.sendUnknown });
  });
  it("a wallet that only signs: the signed bytes are sent by the page", async () => {
    const signed = Uint8Array.of(1, 2, 3);
    const w = wallet({ sendOnly: true, sign: async () => [{ signedTransaction: signed }] });
    const sendRaw = vi.fn(async () => "SigFromNode");
    const r = await payWith(deps({ wallet: w.c, sendRaw }), "id", "USDC");
    expect(sendRaw).toHaveBeenCalledWith(signed);
    // CHANGED (adversary pay page r3): the built transaction's own id, not the one the node answered with
    expect(r).toMatchObject({ ok: true, txUrl: `https://explorer.solana.com/tx/${ownSig(txBase64())}?cluster=devnet` });
  });
  // CHANGED (adversary pay page r1): a send that threw may still have reached the node, so "nothing was sent" was not
  // true; with signed bytes it cannot read, the payer is told to check their wallet before paying again
  it("a node that refuses the signed bytes is not called 'nothing was sent'", async () => {
    const w = wallet({ sendOnly: true, sign: async () => [{ signedTransaction: Uint8Array.of(1) }] });
    expect(await payWith(deps({ wallet: w.c, sendRaw: async () => Promise.reject(new Error("x")) }), "id", "USDC")).toEqual({ ok: false, reason: PAY_MESSAGES.sendUnknown });
  });
  it("a payment that fails on chain", async () => {
    const status = async (): Promise<SignatureState> => ({ err: { InstructionError: [0, "Custom"] } });
    expect(await payWith(deps({ status }), "id", "USDC")).toEqual({ ok: false, reason: PAY_MESSAGES.failedOnChain });
  });
  it("waits through a few empty looks, then confirms", async () => {
    let n = 0;
    const status = async (): Promise<SignatureState> => (++n < 4 ? null : { err: null, confirmationStatus: "finalized" });
    expect((await payWith(deps({ status }), "id", "USDC")).ok).toBe(true);
  });
  // CHANGED (Codex Pay r2): a dead blockhash on the browser's node proves nothing (it can lag), so never "expired"
  it("a transaction never seen after the whole wait says check your wallet", async () => {
    const r = await payWith(deps({ status: async () => null, blockhashValid: async () => false }), "id", "USDC");
    expect(r).toEqual({ ok: false, reason: PAY_MESSAGES.unconfirmed });
  });
  it("a transaction that landed right as it expired is a payment, not an expiry", async () => {
    let n = 0;
    const status = async (): Promise<SignatureState> => (++n < 2 ? null : { err: null, confirmationStatus: "confirmed" });
    expect((await payWith(deps({ status, blockhashValid: async () => false }), "id", "USDC")).ok).toBe(true);
  });
  it("never confirmed in time: honest, not a success and not a plain failure", async () => {
    const r = await payWith(deps({ status: async () => null }), "id", "USDC");
    expect(r).toEqual({ ok: false, reason: PAY_MESSAGES.unconfirmed });
  });
  it("a node that cannot be asked while waiting is not a failure yet", async () => {
    let n = 0;
    const status = async (): Promise<SignatureState> => {
      if (++n < 3) throw new Error("down");
      return { err: null, confirmationStatus: "confirmed" };
    };
    expect((await payWith(deps({ status }), "id", "USDC")).ok).toBe(true);
  });
  it("the API unreachable is the network message", async () => {
    expect(await payWith(deps({ build: async () => Promise.reject(new Error("x")) }), "id", "USDC")).toEqual({ ok: false, reason: PAY_MESSAGES.network });
  });
  it("garbage instead of a transaction is never handed to a wallet", async () => {
    const w = wallet();
    const r = await payWith(deps({ wallet: w.c, build: async () => ({ ok: true, transaction: "@@@" }) }), "id", "USDC");
    expect(r).toEqual({ ok: false, reason: PAY_MESSAGES.badTransaction });
    expect(w.seen).toEqual([]);
  });
});

describe("base58", () => {
  it("matches web3.js", () => {
    const k = new PublicKey(Keypair.generate().publicKey);
    expect(base58(k.toBytes())).toBe(k.toBase58());
    expect(base58(Uint8Array.of(0, 0, 1))).toBe("112");
  });
});

describe("finding wallets (Wallet Standard handshake)", () => {
  it("one announced before and one after the app is ready are found; one without devnet signing is not", async () => {
    const { discoverWallets, installedWallets } = await import("../src/lib/services/pay/wallets");
    const win = new EventTarget();
    const mk = (name: string, features: Record<string, unknown>, chains: string[]) => ({ name, features, chains, accounts: [], icon: "", version: "1.0.0" });
    const good = mk("Good", { "standard:connect": {}, "solana:signAndSendTransaction": {} }, ["solana:devnet"]);
    const early = mk("Early", { "standard:connect": {}, "solana:signTransaction": {} }, ["solana:devnet"]);
    const mainnetOnly = mk("Main", { "standard:connect": {}, "solana:signTransaction": {} }, ["solana:mainnet"]);
    win.addEventListener("wallet-standard:app-ready", (e) => (e as CustomEvent).detail.register(early));
    discoverWallets(win as unknown as Window);
    win.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: (api: { register: (...w: unknown[]) => void }) => api.register(good, mainnetOnly) }));
    expect(installedWallets().map((w) => w.name).sort()).toEqual(["Early", "Good"]);
  });
});
