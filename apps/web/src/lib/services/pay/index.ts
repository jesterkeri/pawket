// The public pay page, wired. A payer with any Solana browser wallet pays an invoice; Pawket's sponsor pays the network fee.
// Runs in the browser: the wallet signs. The server side (reads, and the transaction from the pay API) is in actions.ts.
import { ComputeBudgetProgram, Connection, Transaction } from "@solana/web3.js";
import { discriminator, PROGRAM_ID } from "@pawket/pockets-client";
import type { CctpChain, PayResult, PayToken } from "@/lib/mock";
import { buildPayment, type BuiltPayment } from "./actions";
import { PAY_MESSAGES } from "./messages";
import { base58, connect, installedWallets, signAndSend, type Connected } from "./wallets";

export { getPayLink, getPublicInvoice } from "./actions";
export type { PublicInvoiceView } from "./core";

const RPC_URL = () => process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

/* ------------------------------------------------------------- the payer's wallet */

let current: Connected | null = null;

/** Names of the Solana wallets installed in this browser that can pay on devnet. Empty when there are none. */
export function listPayerWallets(): string[] {
  // two wallets under one name cannot be told apart by the payer: the name is offered once, for the first
  return [...new Set(installedWallets().map((w) => w.name))];
}

export type PayerWallet = { name: string; address: string; evm: false };
export type ConnectResult = { ok: true; wallet: PayerWallet } | { ok: false; reason: string; cancelled?: boolean };

/** Asks the named wallet to connect. The page keeps the result for showing "Paying from ...". */
export async function connectPayerWallet(name: string): Promise<ConnectResult> {
  const wallet = installedWallets().find((w) => w.name === name);
  if (!wallet) return { ok: false, reason: PAY_MESSAGES.noWalletInstalled };
  try {
    // a wallet that never answers (a closed popup, a sleeping extension) must not leave every wallet button waiting
    let c: Awaited<ReturnType<typeof connect>>;
    try {
      c = await within(connect(wallet), WALLET_MS);
    } catch (e) {
      if (e instanceof TimedOut) return { ok: false, reason: PAY_MESSAGES.connectSlow };
      throw e;
    }
    if (c === "no-devnet") return { ok: false, reason: PAY_MESSAGES.walletNoDevnet };
    if (!c) return { ok: false, reason: PAY_MESSAGES.walletNoAccount };
    current = c;
    return { ok: true, wallet: { name: wallet.name, address: c.account.address, evm: false } };
  } catch (e) {
    return rejected(e) ? { ok: false, cancelled: true, reason: PAY_MESSAGES.rejected } : { ok: false, reason: PAY_MESSAGES.connectFailed };
  }
}

export function disconnectPayerWallet(): void {
  current = null;
}

/** Test dollars for the connected wallet so it can pay this invoice (devnet only; exactly the invoice's amount, once). */
export async function requestTestDollars(invoiceId: string, address?: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const wallet = address ?? current?.account.address;
  if (!wallet) return { ok: false, reason: PAY_MESSAGES.noWallet };
  try {
    // the route sends and confirms on the chain, so it may take a while, but never for ever: Pay and Change wait on it
    const body = (await within(
      fetch("/api/test-dollars/pay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ invoiceId, wallet }) }).then((res) => res.json()),
      FUND_MS,
    )) as { ok?: unknown; message?: unknown } | null;
    if (body?.ok === true) return { ok: true };
    return { ok: false, reason: typeof body?.message === "string" && body.message ? body.message : PAY_MESSAGES.testDollarsUnknown };
  } catch {
    // the answer was lost, not necessarily the request: Pawket may have sent them
    return { ok: false, reason: PAY_MESSAGES.testDollarsUnknown };
  }
}

/* ------------------------------------------------------------- paying */

function rejected(e: unknown): boolean {
  // a wallet's error can be anything, even an object that cannot be turned into text: then it is not a refusal
  try {
    const x = e as { code?: unknown; message?: unknown; name?: unknown } | null;
    if (x?.code === 4001) return true;
    // only the payer's own "no": a refused connection or an "access denied" from a node is not one, and the payment may have gone
    if (/reject/i.test(String(x?.name ?? ""))) return true;
    const m = String(x?.message ?? "");
    return /\b(user|you)\b[^.]*\b(reject|declin|denied|cancel)/i.test(m) || /\brequest (was |has been )?(rejected|declined|denied|cancell?ed)\b/i.test(m);
  } catch {
    return false;
  }
}

export type SignatureState = { err: unknown; confirmationStatus?: string } | null;
export type PayDeps = {
  wallet: Connected | null;
  build: (id: string, account: string) => Promise<BuiltPayment>;
  /** `history`: search the node's whole history, not only its last couple of minutes (slower; for the final looks). */
  status: (signature: string, history?: boolean) => Promise<SignatureState>;
  blockhashValid: (blockhash: string) => Promise<boolean>;
  sendRaw: (bytes: Uint8Array) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** how long to watch for confirmation, and between looks */
  waitMs: number;
  pollMs: number;
};

/** Sending the signed bytes threw: the node may still have taken them, so the caller follows their signature. */
/** One network read that never answers must not hold the payer past the wait the page promises. */
const READ_MS = 10_000;
/** Building checks the chain and the limits on the server: longer, but never for ever, and longer than the server may
 *  take (the pay routes stop at 60 s), so a transaction it builds in time is never dropped here. */
const BUILD_MS = 62_000;
/** Test dollars are sent and confirmed by the server before it answers. */
const FUND_MS = 90_000;
/** The wallet's own prompt. The built transaction's blockhash is dead well before this, so it can no longer land. */
const WALLET_MS = 120_000;
class TimedOut extends Error {
  constructor() {
    super("timed out");
  }
}
/** Ends a wait that may never answer: rejects with TimedOut after `ms`. */
function within<T>(p: Promise<T>, ms = READ_MS): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new TimedOut()), ms)))]).finally(() => clearTimeout(t));
}

const PAY_INVOICE = discriminator("global:pay_invoice");
/**
 * The amount (in millionths of a dollar) the built transaction moves: it must be one pay_invoice and nothing else that
 * could move money (compute budget settings only, as the pay API builds it). Null for anything else.
 */
function amountOf(tx: Transaction): bigint | null {
  const isPay = (ix: Transaction["instructions"][number]) => ix.programId.equals(PROGRAM_ID) && ix.data.length === 16 && PAY_INVOICE.every((x, i) => ix.data[i] === x);
  const pays = tx.instructions.filter(isPay);
  const others = tx.instructions.filter((ix) => !isPay(ix) && !ix.programId.equals(ComputeBudgetProgram.programId));
  return pays.length === 1 && others.length === 0 ? Buffer.from(pays[0].data).readBigUInt64LE(8) : null;
}

class SendFailed extends Error {
  constructor(readonly signed: Uint8Array) {
    super("send failed");
  }
}

/** A transaction's id is its first signature, already in the signed bytes; null if they cannot be read. */
function signatureOf(signed: Uint8Array): string | null {
  try {
    const sig = Transaction.from(signed).signature;
    return sig ? base58(sig) : null;
  } catch {
    return null;
  }
}

const live = (): PayDeps => {
  const conn = new Connection(RPC_URL(), "confirmed");
  return {
    wallet: current,
    build: buildPayment,
    status: async (sig, history) => (await conn.getSignatureStatuses([sig], { searchTransactionHistory: !!history })).value[0] ?? null,
    blockhashValid: async (bh) => (await conn.isBlockhashValid(bh, { commitment: "confirmed" })).value,
    sendRaw: (bytes) => conn.sendRawTransaction(bytes, { skipPreflight: false }),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    waitMs: 60_000,
    pollMs: 1_500,
  };
};

/**
 * The client pays from their own wallet. Only the invoice's own dollars (USDC on Solana here) are taken; any other token, or USDC
 * from another chain, answers a plain refusal and nothing is sent. The transaction is the one the pay API hands out, unchanged.
 */
export async function payInvoice(id: string, token: PayToken | { cctp: CctpChain }, expectUsdc?: number): Promise<PayResult> {
  return payWith(live, id, token, expectUsdc);
}

/** `expectUsdc` is the amount the page showed the payer: a transaction that would move any other amount is never signed. */
export async function payWith(makeDeps: () => PayDeps, id: string, token: PayToken | { cctp: CctpChain }, expectUsdc?: number): Promise<PayResult> {
  if (typeof token === "object") return { ok: false, reason: PAY_MESSAGES.chainNotTaken };
  if (token !== "USDC") return { ok: false, reason: PAY_MESSAGES.tokenNotTaken(token) };
  let d: PayDeps;
  try {
    d = makeDeps();
  } catch {
    return { ok: false, reason: PAY_MESSAGES.network };
  }
  if (!d.wallet) return { ok: false, reason: PAY_MESSAGES.noWallet };

  let built: BuiltPayment;
  try {
    built = await within(d.build(id, d.wallet.account.address), BUILD_MS);
  } catch {
    return { ok: false, reason: PAY_MESSAGES.network };
  }
  // The API's own words: already paid, cancelled, not enough dollars, too many requests, and so on.
  if (!built.ok) return { ok: false, reason: built.reason };

  let bytes: Uint8Array;
  let blockhash: string;
  // The transaction's id is its first signature, the sponsor's, fixed in the built bytes: that is what is watched, never
  // a signature the wallet names, which could be any other transaction's. Built bytes without it are never signed.
  let own: string | null;
  try {
    bytes = Uint8Array.from(atob(built.transaction), (c) => c.charCodeAt(0));
    const tx = Transaction.from(bytes);
    blockhash = tx.recentBlockhash ?? "";
    own = signatureOf(bytes);
    if (!own) return { ok: false, reason: PAY_MESSAGES.badTransaction };
    if (expectUsdc !== undefined) {
      // the owner may have changed the amount since the page opened: the payer approves only what they were shown
      const amount = amountOf(tx);
      if (amount === null) return { ok: false, reason: PAY_MESSAGES.badTransaction };
      // compared as the page's own number: both sides are the nearest double to the same exact dollars, with no rounding of
      // dollars times a million in between (that drifts by a unit on large amounts)
      if (amount > BigInt(Number.MAX_SAFE_INTEGER) || Number(amount) / 1_000_000 !== expectUsdc) return { ok: false, reason: PAY_MESSAGES.amountChanged };
    }
  } catch {
    return { ok: false, reason: PAY_MESSAGES.badTransaction };
  }

  let signature: string;
  let sendFailed = false;
  try {
    signature = await within(signAndSend(d.wallet, bytes, async (signed) => {
      try {
        // a node that never answers is a send that may or may not have gone: followed like any failed send
        return await within(d.sendRaw(signed));
      } catch {
        throw new SendFailed(signed);
      }
    }), WALLET_MS);
  } catch (e) {
    if (!(e instanceof SendFailed) && rejected(e)) return { ok: false, cancelled: true, reason: PAY_MESSAGES.rejected };
    // The send threw, or the wallet failed after it may have sent (some wallets wait for confirmation and throw when
    // that wait runs out): watch the transaction's id like any other send. The id is its first signature, the
    // sponsor's, already in the built bytes.
    const sig = e instanceof SendFailed ? signatureOf(e.signed) : signatureOf(bytes);
    if (!sig && !(e instanceof SendFailed)) return { ok: false, reason: PAY_MESSAGES.walletFailed };
    if (!sig) return { ok: false, reason: PAY_MESSAGES.sendUnknown };
    signature = sig;
    sendFailed = true;
  }

  signature = own;

  // The wait ends by the clock or by count, whichever comes first: a clock set back cannot stretch it. A wait the clock
  // cut short (a clock set forward, a device that slept, reads that hung) never ends in "expired, nothing was taken":
  // only one that really made every look does.
  const full = Math.ceil(d.waitMs / Math.max(d.pollMs, 1));
  const end = d.now() + d.waitMs;
  let looks = full + 1;
  let made = 0;
  const settled = (s: SignatureState) => !!s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized");
  // a failure is final unless it was seen only at "processed" (that may be on a fork that is dropped)
  const turnedDown = (s: SignatureState) => !!s?.err && s.confirmationStatus !== "processed";
  while (d.now() < end && looks-- > 0) {
    made++;
    let s: SignatureState = null;
    try {
      s = await within(d.status(signature));
    } catch {
      // the network could not be asked: that is not "not seen", so it never counts towards "expired, nothing taken"
      sendFailed = true;
      await d.sleep(d.pollMs);
      continue;
    }
    if (turnedDown(s)) return { ok: false, reason: PAY_MESSAGES.failedOnChain };
    if (settled(s) && !s!.err) return { ok: true, txUrl: explorer(signature), paidAt: new Date(d.now()).toISOString() };
    // not seen yet, or seen only at "processed": a node behind the one that took it can say so for a while, so the
    // whole wait is given before anything is called expired
    await d.sleep(d.pollMs);
  }
  // one last look: the page may have slept past its deadline (a closed lid) while the payment landed
  let last: SignatureState | undefined;
  try {
    // with history: after a long sleep the payment can be older than the node's recent cache
    last = await within(d.status(signature, true));
    if (turnedDown(last)) return { ok: false, reason: PAY_MESSAGES.failedOnChain };
    if (settled(last) && !last!.err) return { ok: true, txUrl: explorer(signature), paidAt: new Date(d.now()).toISOString() };
  } catch {
    /* unread: the answer below stays honest ("check your wallet") */
  }
  // Not seen on the last look after the whole wait, and its blockhash is no longer valid: it can never land, so nothing
  // was taken. Anything less certain (the last look or the blockhash could not be read) stays "check your wallet".
  if (last === null && blockhash && made >= full) {
    try {
      // it may have landed just before its blockhash died: one more look after, and only then is it expired
      if (!(await within(d.blockhashValid(blockhash)))) {
        const after = await within(d.status(signature, true));
        if (after === null) return { ok: false, reason: PAY_MESSAGES.expired };
        if (turnedDown(after)) return { ok: false, reason: PAY_MESSAGES.failedOnChain };
        if (settled(after) && !after.err) return { ok: true, txUrl: explorer(signature), paidAt: new Date(d.now()).toISOString() };
      }
    } catch {
      /* unread: not known to be expired */
    }
  }
  return { ok: false, reason: sendFailed ? PAY_MESSAGES.sendUnknown : PAY_MESSAGES.unconfirmed };
}
