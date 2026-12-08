// Test dollar grants. Server only. Order of every grant:
//   1. refuse unless the RPC is devnet (genesis hash), then settle old reservations (sweep);
//   2. build and sign the transaction, so its signature is known;
//   3. reserve the grant in the database with that signature (unique indexes
//      decide "once"; this is the step that can say no);
//   4. send it; give the reservation back only if it certainly minted nothing;
//   5. mark it confirmed.
// A send that fails in a way that might still land keeps its reservation, so a
// retry can never pay twice. The authority's key is only ever used to sign; it
// is never logged, returned or put in an error.
import { Keypair, PublicKey } from "@solana/web3.js";
import { NotSentError, buildMintTransaction, type Chain } from "./chain";
import { DEVNET_GENESIS_HASH, GLOBAL_DAILY_CAP, MAX_PAY_GRANT, SIGNUP_GRANT } from "./config";
import { MESSAGES } from "./messages";
import type { Claim, Store } from "./store";

export type Deps = { chain: Chain; store: Store; authority: Keypair };
export type GrantResult =
  | { ok: true; amount: string; signature: string }
  | { ok: false; status: number; message: string };

const refuse = (status: number, message: string): GrantResult => ({ ok: false, status, message });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The authority keypair from its secret: a JSON array of 64 bytes (the Solana CLI keypair format). Null if it isn't one. */
export function parseAuthority(secret: string): Keypair | null {
  try {
    const arr: unknown = JSON.parse(secret);
    if (!Array.isArray(arr) || arr.length !== 64 || !arr.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return null;
    return Keypair.fromSecretKey(Uint8Array.from(arr as number[]));
  } catch {
    return null;
  }
}

/** Only the kind of error is logged: messages from an RPC can carry its URL, which can carry a key. */
function logFailure(what: string, e: unknown) {
  console.error(`test dollars: ${what} (${e instanceof Error ? e.name : "unknown error"})`);
}

/** The wallet as Solana's canonical text, or null. Canonical, so one wallet cannot pass as two. */
function canonicalWallet(address: unknown): PublicKey | null {
  if (typeof address !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return null;
  try {
    const key = new PublicKey(address);
    return key.toBase58() === address ? key : null;
  } catch {
    return null;
  }
}

async function onDevnet(chain: Chain): Promise<boolean> {
  try {
    return (await chain.genesisHash()) === DEVNET_GENESIS_HASH;
  } catch (e) {
    logFailure("could not check the network", e);
    return false;
  }
}

/**
 * Settles reservations left unconfirmed for over 5 minutes (a confirm or release that never reached the
 * database), from the network itself: a signature that landed is confirmed; one that ran and failed, or that
 * has no trace (from a node not behind the one that gave the height) once the chain is past the last block height its blockhash was valid for, is given back,
 * since it can never land. Everything else stays reserved, however long, so a stalled or lagging network
 * cannot cause a second mint. Best effort: it never fails a request.
 */
async function sweep(deps: Deps): Promise<void> {
  try {
    const stale = await deps.store.staleGrants();
    if (stale.length === 0) return;
    // The height first, then the history from a node at least that recent (see Chain.outcomes).
    const { height, slot } = await deps.chain.tip();
    const seen = await deps.chain.outcomes(stale.map((g) => g.signature), slot);
    for (const [i, g] of stale.entries()) {
      if (seen[i] === "landed") await deps.store.confirm(g.grantId);
      else if (seen[i] === "failed" || (seen[i] === "none" && height > g.lastValid)) await deps.store.release(g.requestId);
    }
  } catch (e) {
    logFailure("could not settle old reservations", e);
  }
}

async function mint(
  deps: Deps,
  owner: PublicKey,
  amount: bigint,
  reserve: (signature: string, request: string, lastValid: number) => Promise<Claim>,
  refusals: Record<string, string>,
): Promise<GrantResult> {
  let built: ReturnType<typeof buildMintTransaction>;
  let lastValidBlockHeight: number;
  let claim: Claim;
  // This request's own id: the only handle that can give its reservation back.
  const request = crypto.randomUUID();
  const giveBack = async () => {
    // Twice, for a database blip; if both fail, the sweep settles it from the chain later.
    for (let i = 0; i < 2; i++) {
      try {
        return await deps.store.release(request);
      } catch (e) {
        logFailure("could not release an unsent grant", e);
      }
    }
  };
  await sweep(deps);
  try {
    const latest = await deps.chain.latestBlockhash();
    lastValidBlockHeight = latest.lastValidBlockHeight;
    built = buildMintTransaction(deps.authority, owner, amount, latest.blockhash);
  } catch (e) {
    logFailure("could not build the grant", e);
    return refuse(503, MESSAGES.busy);
  }
  try {
    claim = await reserve(built.signature, request, lastValidBlockHeight);
  } catch (e) {
    // The reservation may have been written before the answer was lost; nothing was sent, so give it back.
    logFailure("could not reserve the grant", e);
    await giveBack();
    return refuse(503, MESSAGES.busy);
  }
  if (claim.outcome !== "ok" || !claim.grantId) {
    return refuse(409, refusals[claim.outcome] ?? MESSAGES.busy);
  }
  try {
    await deps.chain.sendAndConfirm(built.tx, lastValidBlockHeight);
  } catch (e) {
    if (e instanceof NotSentError) {
      await giveBack();
      return refuse(503, MESSAGES.busy);
    }
    // It may still land, so the reservation stays and nothing is sent twice.
    logFailure("could not confirm a grant", e);
    return refuse(502, MESSAGES.unconfirmed);
  }
  try {
    await deps.store.confirm(claim.grantId);
  } catch (e) {
    logFailure("could not mark a grant confirmed", e);
  }
  return { ok: true, amount: amount.toString(), signature: built.signature };
}

/** The one-time 50 test dollars for a signed-in account, sent to the wallet recorded for it. */
export async function grantSignup(deps: Deps, userId: string): Promise<GrantResult> {
  if (!(await onDevnet(deps.chain))) return refuse(503, MESSAGES.unavailable);
  let address: string | null;
  try {
    address = await deps.store.walletOf(userId);
  } catch (e) {
    logFailure("could not read the wallet", e);
    return refuse(503, MESSAGES.busy);
  }
  if (!address) return refuse(409, MESSAGES.noWallet);
  const owner = canonicalWallet(address);
  if (!owner) return refuse(409, MESSAGES.badWallet);
  return mint(deps, owner, SIGNUP_GRANT, (sig, request, lastValid) => deps.store.claimSignup(userId, address, SIGNUP_GRANT, sig, request, lastValid), {
    already_granted: MESSAGES.alreadySignup,
    pending: MESSAGES.pending,
    no_wallet: MESSAGES.noWallet,
    wallet_changed: MESSAGES.walletChanged,
    no_email: MESSAGES.noEmail,
  });
}

/** Test dollars for a client opening an open invoice: exactly its amount, once per invoice. No account needed. */
export async function grantForInvoice(deps: Deps, invoiceId: unknown, wallet: unknown): Promise<GrantResult> {
  if (typeof invoiceId !== "string" || !UUID.test(invoiceId)) return refuse(400, MESSAGES.badRequest);
  const owner = canonicalWallet(wallet);
  if (!owner) return refuse(400, MESSAGES.badWallet);
  if (!(await onDevnet(deps.chain))) return refuse(503, MESSAGES.unavailable);
  const id = invoiceId.toLowerCase();
  const address = owner.toBase58();
  const refusals: Record<string, string> = {
    invoice_not_open: MESSAGES.invoiceNotOpen,
    invoice_not_dollars: MESSAGES.invoiceNotDollars,
    invoice_amount_invalid: MESSAGES.invoiceAmount,
    over_cap: MESSAGES.overCap,
    invoice_changed: MESSAGES.invoiceChanged,
    already_granted: MESSAGES.alreadyInvoice,
    pending: MESSAGES.pending,
    wallet_limit: MESSAGES.walletLimit,
    global_cap: MESSAGES.globalCap,
    cap_pending: MESSAGES.capPending,
  };
  let quote: { outcome: string; amount: bigint | null };
  try {
    quote = await deps.store.payAmount(id, MAX_PAY_GRANT);
  } catch (e) {
    logFailure("could not read the invoice", e);
    return refuse(503, MESSAGES.busy);
  }
  const amount = quote.amount;
  if (quote.outcome !== "ok" || amount === null || amount <= BigInt(0) || amount > MAX_PAY_GRANT) {
    return refuse(409, refusals[quote.outcome] ?? MESSAGES.busy);
  }
  return mint(deps, owner, amount, (sig, request, lastValid) => deps.store.claimPay(id, address, amount, sig, MAX_PAY_GRANT, GLOBAL_DAILY_CAP, request, lastValid), refusals);
}
