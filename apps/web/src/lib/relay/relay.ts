// Pawket's fee relayer: the four JSON-RPC methods LazorKit's SDK asks a relayer (Kora's API) for, answered with
// Pawket's sponsor key on devnet. Only a signed-in Pawket user may use it; every signature counts against the sponsor
// budget the pay routes share, and the user's own share of it. See check.ts for what is signed.
import { SendTransactionError, SystemProgram, VersionedTransaction, type Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import type { Take } from "@/lib/pay/limits";
import { UnsafeToRelay, assertRelaySafe } from "./check";

/**
 * The most the sponsor may lose to one transaction, fee included, in lamports: one passkey wallet (1,140,575 in a devnet
 * simulation on 15 Dec) plus the largest priority fee check.ts allows, and never two wallets' rent in one signature.
 */
export const MAX_SPEND_LAMPORTS = 1_500_000;
/**
 * What the sponsor keeps for the pay routes' fees (about 4,000 payments at 5,000 lamports): the relay signs nothing that
 * would leave it less. The relay's own share of the signature budget is RELAY_ALL_MAX of the 300, so 100 stay for Pay.
 */
export const RELAY_RESERVE_LAMPORTS = 20_000_000;
/** Each user's signatures in one sponsor window (10 minutes), and everyone's: setting up a wallet takes two or three. */
export const RELAY_USER_MAX = 20;
export const RELAY_ALL_MAX = 200;
/** A LazorKit transaction is at most 1232 bytes; its base64 is under 1700 characters. */
export const MAX_TX_BASE64 = 1700;

/** One simulation: `sponsorBefore` and `sponsorAfter` are the sponsor's lamports before and after it, read from the same bank. */
export type Simulated = { err: unknown; logs: string[]; sponsorBefore: number | null; sponsorAfter: { lamports: number; owner: string; dataLength: number; executable: boolean } | null };

export type RelayDeps = {
  sponsor: Keypair;
  /** The signed-in user's id, or why there is none. */
  user: () => Promise<{ userId: string } | "signed-out" | "unreachable">;
  /** Counts one signature for `userId`; throws when the limits cannot be read. */
  take: (userId: string) => Promise<Take>;
  blockhash: () => Promise<string>;
  simulate: (tx: VersionedTransaction) => Promise<Simulated>;
  /**
   * Counts one signature against what the relay released recently, refused past `max`. A sent transaction takes a
   * moment to land, so a simulation does not yet show it in the sponsor's balance; this count stands in for those.
   * A refusal's retryAfterSec is when the count may next drop. Each user's own counts are capped first, so requests
   * `take` then refuses (one user past its share) cannot fill it for everyone.
   */
  spend: (userId: string, max: number) => Promise<Take>;
  /** Whether the network already has this signature (a resend of a transaction whose answer was lost). */
  landed: (signature: string) => Promise<boolean>;
  send: (raw: Uint8Array) => Promise<string>;
};

type Rpc = { id: unknown; method: string; params: unknown };

const reply = (id: unknown, result: unknown) => Response.json({ jsonrpc: "2.0", id, result }, { headers: { "Cache-Control": "no-store" } });
const refuse = (id: unknown, status: number, message: string, data?: Record<string, unknown>, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: "2.0", id, error: { code: -32000, message, ...(data ? { data } : {}) } }, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** The request's method and params, or null when it is not one JSON-RPC call. */
export function parseRpc(text: string | null): Rpc | null {
  if (text === null) return null;
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
    const o = v as Record<string, unknown>;
    if (typeof o.method !== "string") return null;
    return { id: o.id ?? null, method: o.method, params: o.params };
  } catch {
    return null;
  }
}

/**
 * fetch's error when the request was never written: no connection (refused, unreachable, name not resolved, connect
 * timeout) or a TLS handshake that failed. A reset or timeout after connecting is not one of these: the request may have gone.
 */
const neverConnected = (e: unknown): boolean => {
  for (let c: unknown = e, i = 0; c && i < 4; c = (c as { cause?: unknown }).cause, i++) {
    const code = String((c as { code?: unknown }).code);
    // connect() failing (no listener, no route, no name, no answer to the handshake) or TLS refusing the node's certificate
    if (/^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EADDRNOTAVAIL|UND_ERR_CONNECT_TIMEOUT)$/.test(code)) return true;
    if (/CERT|SIGNATURE|^UNABLE_TO_|SELF_SIGNED|^DEPTH_ZERO|^ERR_TLS|^ERR_SSL|^HOSTNAME_MISMATCH$/.test(code)) return true;
  }
  return false;
};

export async function handleRelay(rpc: Rpc, deps: RelayDeps): Promise<Response> {
  const { id, method, params } = rpc;
  const who = await deps.user();
  // 429 for a passing failure: LazorKit waits a 429 out, and a 5xx on a send would read as "maybe sent"
  if (who === "unreachable") return refuse(id, 429, "Pawket couldn't check who you are. Try again in a moment.", undefined, { "Retry-After": "2" });
  if (who === "signed-out") return refuse(id, 401, "Unauthorized: sign in to Pawket first.");
  const sponsor = deps.sponsor.publicKey;

  if (method === "getPayerSigner") return reply(id, { signer_address: sponsor.toBase58(), payment_address: sponsor.toBase58() });
  if (method === "getBlockhash") return reply(id, { blockhash: await deps.blockhash() });
  if (method !== "signTransaction" && method !== "signAndSendTransaction") return refuse(id, 400, `Method ${method.slice(0, 40)} is not allowed.`);

  const p = (typeof params === "object" && params !== null && !Array.isArray(params) ? params : {}) as Record<string, unknown>;
  if (typeof p.transaction !== "string" || p.transaction.length > MAX_TX_BASE64) return refuse(id, 400, "Invalid params: transaction.");
  if (p.signer_key !== undefined && p.signer_key !== sponsor.toBase58()) return refuse(id, 400, "Invalid params: signer_key is not this relayer.");
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(p.transaction, "base64"));
    assertRelaySafe(tx, sponsor);
  } catch (e) {
    return refuse(id, 400, e instanceof UnsafeToRelay ? e.message : "Invalid transaction.");
  }

  tx.sign([deps.sponsor]);
  const signature = bs58.encode(tx.signatures[0]!);
  // the same bytes again (the SDK retries a send whose answer it lost): the sponsor's signature is deterministic, so
  // this is the first send's signature; answered with it, counted and sent once
  if (method === "signAndSendTransaction" && (await deps.landed(signature))) return reply(id, { signature });
  // what this exact transaction takes from the sponsor, both ends from the one simulation (a separate balance read can
  // come from a node at another slot): never more than the cap, and still a plain system account afterwards
  const sim = await deps.simulate(tx);
  // a resend of bytes that already landed, seen by the simulating node before the status one: the first send's signature
  if (method === "signAndSendTransaction" && sim.err === "AlreadyProcessed") return reply(id, { signature });
  if (sim.err) return refuse(id, 400, `Transaction simulation failed: ${JSON.stringify(sim.err)}`, { logs: sim.logs.slice(-40) });
  const after = sim.sponsorAfter;
  if (!after || after.owner !== SystemProgram.programId.toBase58() || after.dataLength !== 0 || after.executable) {
    return refuse(id, 400, "This transaction is not allowed: it would change the relayer's account.");
  }
  if (sim.sponsorBefore === null) return refuse(id, 400, "This transaction is not allowed: the relayer could not measure its cost.");
  if (after.lamports < RELAY_RESERVE_LAMPORTS) return refuse(id, 400, "This transaction is not allowed: the relayer is keeping what is left for payments.");
  if (sim.sponsorBefore - after.lamports > MAX_SPEND_LAMPORTS) return refuse(id, 400, "This transaction is not allowed: it costs the relayer too much.");

  // every signature released recently and not yet landed may still cost up to the cap: this one plus all of them must
  // leave the reserve, so the count may reach `room`. Checked before `take`, so waiting for it spends nobody's share;
  // a request `take` then refuses leaves one count behind, which spend's per-user cap bounds
  const room = Math.floor((after.lamports - RELAY_RESERVE_LAMPORTS) / MAX_SPEND_LAMPORTS) + 1;
  let spent: Take;
  try {
    spent = await deps.spend(who.userId, room);
  } catch {
    return refuse(id, 429, "Pawket's limits can't be checked right now. Try again in a moment.", undefined, { "Retry-After": "2" });
  }
  // passing: the count drops as the recent signatures age out, so the SDK waits it out
  if (!spent.ok) return refuse(id, 429, "The relayer is waiting for its recent transactions to land. Try again in a moment.", undefined, { "Retry-After": String(spent.retryAfterSec) });

  // counted only once a signature would be released: a node that is down spends nobody's share while the SDK retries
  let taken: Take;
  try {
    taken = await deps.take(who.userId);
  } catch {
    return refuse(id, 429, "Pawket's limits can't be checked right now. Try again in a moment.", undefined, { "Retry-After": "2" });
  }
  if (!taken.ok) return refuse(id, 429, "Too many requests: try again later.", undefined, { "Retry-After": String(taken.retryAfterSec) });

  const raw = tx.serialize();
  if (method === "signTransaction") return reply(id, { signed_transaction: Buffer.from(raw).toString("base64") });
  try {
    await deps.send(raw);
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    // never sent: the node did not know the blockhash yet, which LazorKit tries again
    if (/blockhash not found/i.test(text)) return refuse(id, 400, "Blockhash not found.");
    // never sent: the node turned the request away (an HTTP 4xx but 408, which may come after forwarding, or an error in its answer: with preflight skipped the node
    // answers one only before forwarding), the connection never opened, or the request's time ran out before the send began
    if (e instanceof SendTransactionError || neverConnected(e) || /^4(?!08)\d\d\b|out of time for this request/.test(text)) return refuse(id, 429, "The network is busy. Try again in a moment.", undefined, { "Retry-After": "2" });
    // it may have reached the network: the signature lets the wallet check before sending again
    return refuse(id, 502, "The relayer could not confirm the send.", { signature });
  }
  return reply(id, { signature });
}
