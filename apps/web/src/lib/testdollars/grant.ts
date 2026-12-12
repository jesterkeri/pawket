// Test dollar grants. Server only. Order of every grant:
//   1. refuse unless the RPC is devnet (genesis hash), then settle old reservations (sweep);
//   2. build and sign the transaction, so its signature is known. It also creates the entitlement's once-only
//      marker account on chain, in the same transaction as the mint (see markerFor in chain.ts);
//   3. reserve the grant in the database with that signature and marker (unique indexes
//      decide "once"; this is the step that can say no);
//   4. send it and wait until the marker is FINALIZED; give the reservation back only on proof that it can never land;
//   5. mark it confirmed. Until the marker is final, the answer is "not confirmed yet", never "sent".
// A send that fails in a way that might still land keeps its reservation, so a
// retry can never pay twice. The authority's key is only ever used to sign; it
// is never logged, returned or put in an error.
import { Keypair, PublicKey } from "@solana/web3.js";
import { NotSentError, buildMintTransaction, isHeight, lazorkitVault, markerFor, proveMarker, type Chain, type Entitlement } from "./chain";
import { DEVNET_GENESIS_HASH, GLOBAL_DAILY_CAP, MAX_PAY_GRANT, SIGNUP_DEPOSIT_LAMPORTS, SIGNUP_GRANT } from "./config";
import { MESSAGES } from "./messages";
import type { Claim, Store } from "./store";

export type Deps = { chain: Chain; store: Store; authority: Keypair };
/** What settling old reservations needs: no mint key, so it works while new grants are switched off. */
export type SettleDeps = Pick<Deps, "chain" | "store">;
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

/** True only when the RPC reports devnet's genesis hash. False when it cannot be asked. */
export async function onDevnet(chain: Chain): Promise<boolean> {
  try {
    return (await chain.genesisHash()) === DEVNET_GENESIS_HASH;
  } catch (e) {
    logFailure("could not check the network", e);
    return false;
  }
}

/** Settles old reservations on devnet (see sweep), for a request that is not a grant: a wallet link held back by one. */
export async function settleStale(deps: SettleDeps): Promise<void> {
  if (await onDevnet(deps.chain)) await sweep(deps);
}

/** The longest one request spends settling each old reservation; they are settled side by side, so the whole sweep too. */
const SWEEP_MAX_MS = 8_000;

/**
 * Settles reservations left unconfirmed for over 5 minutes (a confirm or release that never reached the
 * database), from each one's marker account on the network (see proveMarker): a marker that is final means it was
 * minted, so it is confirmed; a finalized block height past the transaction's last valid height with the marker
 * absent from finalized state (read at a slot at least where that height was seen) means it can never land, so it
 * is given back. Everything else stays reserved, however long, so a stalled or lagging network cannot cause a
 * second mint. The database hands out the rows checked longest ago and marks them checked, so unsettled ones
 * cannot hide the rest. Every row handed out is tried, side by side, each within its own time limit: one that is
 * slow or fails never stops the others. Best effort: it never fails a request.
 */
async function sweep(deps: SettleDeps): Promise<void> {
  let stale: Awaited<ReturnType<Store["staleGrants"]>>;
  try {
    stale = await deps.store.staleGrants();
  } catch (e) {
    logFailure("could not list old reservations", e);
    return;
  }
  const settle = async (g: (typeof stale)[number]) => {
    const proof = await proveMarker(deps.chain, new PublicKey(g.marker), g.lastValid);
    if (proof === "landed") await deps.store.confirm(g.grantId);
    else if (proof === "expired") await deps.store.release(g.requestId);
  };
  await Promise.all(
    stale.map(async (g) => {
      // A settle still under way when time is up finishes or not on its own (either is a true state, and a failure
      // is still logged); the row comes round again in a later sweep.
      const done = settle(g).catch((e) => logFailure("could not settle an old reservation", e));
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([done, new Promise<void>((r) => (timer = setTimeout(r, SWEEP_MAX_MS)))]);
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

type Refusals = Record<string, string | ((c: Claim) => string)>;

async function mint(
  deps: Deps,
  owner: PublicKey,
  amount: bigint,
  entitlement: Entitlement,
  reserve: (signature: string, marker: string, request: string, lastValid: number) => Promise<Claim>,
  refusals: Refusals,
  depositLamports = 0,
): Promise<GrantResult> {
  let built: ReturnType<typeof buildMintTransaction>;
  let marker: Awaited<ReturnType<typeof markerFor>>;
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
  try {
    marker = await markerFor(deps.authority.publicKey, entitlement);
    // The rent comes from the network, never a constant; then the blockhash, so it is as fresh as possible.
    const rent = await deps.chain.markerRent();
    // web3.js answers 0 when the node returns an error: no quote, so nothing is signed or reserved.
    if (!Number.isSafeInteger(rent) || rent <= 0) throw new Error("the node gave no rent quote");
    const latest = await deps.chain.latestBlockhash();
    lastValidBlockHeight = latest.lastValidBlockHeight;
    // A last valid height that is not a real one is no blockhash to sign with (it would prove expiry too soon later).
    if (!isHeight(lastValidBlockHeight) || lastValidBlockHeight <= 0) throw new Error("the node gave no usable blockhash");
    built = buildMintTransaction(deps.authority, owner, amount, latest.blockhash, marker, rent, depositLamports);
  } catch (e) {
    logFailure("could not build the grant", e);
    return refuse(503, MESSAGES.busy);
  }
  try {
    claim = await reserve(built.signature, marker.address.toBase58(), request, lastValidBlockHeight);
  } catch (e) {
    // The reservation may have been written before the answer was lost; nothing was sent, so give it back.
    logFailure("could not reserve the grant", e);
    await giveBack();
    return refuse(503, MESSAGES.busy);
  }
  if (claim.outcome !== "ok" || !claim.grantId) {
    const r = refusals[claim.outcome];
    return refuse(409, r === undefined ? MESSAGES.busy : typeof r === "function" ? r(claim) : r);
  }
  try {
    // Returns only once the marker is final: that, and nothing weaker, is what "sent" means.
    await deps.chain.sendAndConfirm(built.tx, lastValidBlockHeight, marker.address);
  } catch (e) {
    if (e instanceof NotSentError) {
      await giveBack();
      return refuse(503, MESSAGES.busy);
    }
    // It may still land (or not be final yet), so the reservation stays, nothing is sent twice, and the sweep settles it.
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

/** The one-time 50 test dollars for a signed-in account, with its deposit of devnet SOL, to the wallet linked to it: a
 *  passkey wallet's vault whose control the account proved (src/lib/walletlink), read by the account's id. Nothing the
 *  request sends chooses where it goes. */
export async function grantSignup(deps: Deps, userId: string): Promise<GrantResult> {
  if (!(await onDevnet(deps.chain))) return refuse(503, MESSAGES.unavailable);
  await sweep(deps);
  let link: { address: string; account: string } | null;
  try {
    link = await deps.store.linkOf(userId);
  } catch (e) {
    logFailure("could not read the wallet", e);
    return refuse(503, MESSAGES.busy);
  }
  if (!link) return refuse(409, MESSAGES.noWallet);
  const { address } = link;
  const owner = canonicalWallet(address);
  if (!owner) return refuse(409, MESSAGES.badWallet);
  // Still a passkey wallet's vault, and nothing else (a marker, the authority, any other account): checked before
  // anything is reserved, so an address that is not one costs the account nothing. The address itself is checked again
  // against the wallet row under the reservation's lock.
  const account = canonicalWallet(link.account);
  if (!account || !lazorkitVault(account).equals(owner)) return refuse(409, MESSAGES.notPasskeyWallet);
  try {
    if (!(await deps.chain.passkeyWallet(account))) return refuse(409, MESSAGES.notPasskeyWallet);
  } catch (e) {
    logFailure("could not read the wallet account", e);
    return refuse(503, MESSAGES.busy);
  }
  return mint(deps, owner, SIGNUP_GRANT, { kind: "signup", id: userId }, (sig, marker, request, lastValid) => deps.store.claimSignup(userId, address, SIGNUP_GRANT, sig, marker, request, lastValid), {
    already_granted: MESSAGES.alreadySignup,
    pending: MESSAGES.pending,
    held: MESSAGES.held,
    no_wallet: MESSAGES.noWallet,
    wallet_changed: MESSAGES.walletChanged,
    no_email: MESSAGES.noEmail,
    signup_cap: (c) => MESSAGES.signupCap(c.retrySeconds),
  }, SIGNUP_DEPOSIT_LAMPORTS);
}

/** Test dollars for a client opening an open invoice: exactly its amount, once per invoice. No account needed. */
export async function grantForInvoice(deps: Deps, invoiceId: unknown, wallet: unknown): Promise<GrantResult> {
  // Availability first: on another network (or an RPC that cannot be asked) every request answers unavailable, whatever its input.
  if (!(await onDevnet(deps.chain))) return refuse(503, MESSAGES.unavailable);
  await sweep(deps);
  if (typeof invoiceId !== "string" || !UUID.test(invoiceId)) return refuse(400, MESSAGES.badRequest);
  const owner = canonicalWallet(wallet);
  if (!owner) return refuse(400, MESSAGES.badWallet);
  const id = invoiceId.toLowerCase();
  const address = owner.toBase58();
  const refusals: Refusals = {
    invoice_not_open: MESSAGES.invoiceNotOpen,
    invoice_not_dollars: MESSAGES.invoiceNotDollars,
    invoice_amount_invalid: MESSAGES.invoiceAmount,
    over_cap: MESSAGES.overCap,
    invoice_changed: MESSAGES.invoiceChanged,
    already_granted: MESSAGES.alreadyInvoice,
    pending: MESSAGES.pending,
    invoice_held: MESSAGES.invoiceHeld,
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
    const why = refusals[quote.outcome];
    return refuse(409, typeof why === "string" ? why : MESSAGES.busy);
  }
  return mint(deps, owner, amount, { kind: "invoice", id }, (sig, marker, request, lastValid) => deps.store.claimPay(id, address, amount, sig, marker, MAX_PAY_GRANT, GLOBAL_DAILY_CAP, request, lastValid), refusals);
}
