import { PublicKey } from "@solana/web3.js";
import { getPublicInvoiceRecord, type PublicInvoiceRecord } from "@/lib/data/invoices";
import type { Result } from "@/lib/data/shared";
import { amountsAgree, buildPayTransaction, checkInvoice, dollars, invoiceAddresses, invoiceTitle, payerKey, REASONS, recipientOf } from "./build";
import { rpcReader, type ChainReader } from "./chain";
import { NetworkMismatch, onCluster } from "./network";
import { ATTEMPT_LIMIT, CLIENT_LIMIT, INFO_LIMIT, INVOICE_LIMIT, LIMIT_CALL_MS, loadPayConfig, OWNER_LIMIT, PAYER_LIMIT, PayConfigError, SPONSOR_BUDGET, WINDOW_S, type Limit, type PayConfig } from "./config";
import { defaultLimits, type LimitStore } from "./limits";

/**
 * Both public endpoints for paying an invoice share this file:
 *   /api/pay/<invoice id>            Solana Pay transaction request
 *   /api/actions/pay/<invoice id>    Solana Actions (Blink)
 * They differ only in the JSON they wrap around the same buildPayTransaction.
 */
export type Kind = "pay" | "action";

export type PayDeps = {
  lookup: (id: string) => Promise<Result<PublicInvoiceRecord>>;
  config: () => PayConfig;
  reader: (cfg: PayConfig) => ChainReader;
  /** Limits shared by every instance, counted in the database (see limits.ts). */
  limits: LimitStore;
};

export const defaultDeps: PayDeps = {
  lookup: getPublicInvoiceRecord,
  config: () => loadPayConfig(),
  // Nothing the node says is used until it reports the configured cluster's genesis hash (see onCluster).
  reader: (cfg) => onCluster(rpcReader(cfg.rpcUrl), cfg.cluster, cfg.rpcUrl),
  limits: defaultLimits,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Wallets read these from any website, so every response allows any origin (the Solana Actions rule). */
const SOLANA_DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const MAX_BODY_BYTES = 2048;
/** A wallet's POST body is a few dozen bytes: one that has not arrived by then is not coming. */
export const BODY_DEADLINE_MS = 1_500;

export function corsHeaders(chain?: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
    "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
    "Cache-Control": "no-store",
    "X-Action-Version": "2.4",
    ...(chain ? { "X-Blockchain-Ids": chain } : {}),
  };
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...corsHeaders(clusterChain()), ...extra } });
}

/** The chain id header needs the cluster; without valid settings it is left out. */
function clusterChain(): string | undefined {
  const c = process.env.PAWKET_SOLANA_CLUSTER?.trim();
  return c === "devnet" ? SOLANA_DEVNET : c === "mainnet" ? SOLANA_MAINNET : undefined;
}

export function optionsResponse(): Response {
  return new Response(null, { status: 204, headers: corsHeaders(clusterChain()) });
}

const errorBody = (_kind: Kind, message: string) => ({ message });

/**
 * The client's address as the host reports it (Vercel sets x-real-ip and overwrites x-forwarded-for), or
 * null when there is none. A request with no address is counted against one shared "unknown" client (see
 * UNKNOWN_CLIENT), never exempt.
 */
export function clientOf(request: Request): string | null {
  const ip = request.headers.get("x-real-ip")?.trim() || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (!ip) return null;
  if (!ip.includes(":")) return ip.slice(0, 64);
  // One IPv6 network (/64) is one client: a single host is usually given a whole /64 to pick addresses from.
  // An IPv4 address written as IPv6 (::ffff:a.b.c.d, in any spelling) is that IPv4 client, not one shared /64.
  const g = ipv6Groups(ip);
  if (!g) return `v6:${ip.slice(0, 64).toLowerCase()}`;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return `${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`;
  return `v6:${g.slice(0, 4).map((x) => x.toString(16)).join(":")}`;
}

/** An IPv6 address as its eight 16-bit groups ("::" expanded, a trailing a.b.c.d as two groups), or null. */
function ipv6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase().split("%")[0]!;
  const quad = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (quad) {
    const b = quad.slice(1).map(Number);
    if (b.some((x) => x > 255)) return null;
    text = `${text.slice(0, quad.index)}${((b[0]! << 8) | b[1]!).toString(16)}:${((b[2]! << 8) | b[3]!).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const part = (s: string) => (s ? s.split(":") : []);
  const head = part(halves[0]!);
  const tail = halves.length === 2 ? part(halves[1]!) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const all = [...head, ...Array(Math.max(0, fill)).fill("0"), ...tail];
  if (!all.every((x) => /^[0-9a-f]{1,4}$/.test(x))) return null;
  return all.map((x) => parseInt(x, 16));
}

/** The client every request without a host-reported address is counted as. */
export const UNKNOWN_CLIENT = "unknown";

/**
 * Longest a pay request may spend on the database and the chain together. Both routes declare maxDuration = 60;
 * a whole request is the body wait, the attempt call, this, and the sponsor call, and stays under 55 s
 * (BODY_DEADLINE_MS + 2 * LIMIT_CALL_MS + this = 51.5 s).
 */
export const REQUEST_BUDGET_MS = 40_000;

class OutOfTime extends Error {
  override name = "OutOfTime";
}

/** `work`, or OutOfTime once `end` (a performance.now() time) passes. Late work is dropped unused. */
function within<T>(work: Promise<T>, end: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new OutOfTime()), Math.max(0, end - performance.now()));
  });
  work.catch(() => {}); // a late failure is not an unhandled rejection
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Whether a failure means the RPC is on the wrong network: answered as "unavailable", without naming the node. */
const isUnavailable = (e: unknown): boolean => e instanceof NetworkMismatch;

const tooBusy = (kind: Kind, retryAfterSec: number) => json(429, errorBody(kind, REASONS.tooBusy), { "Retry-After": String(retryAfterSec) });
const unavailable = (kind: Kind) => json(503, errorBody(kind, REASONS.unavailable));

/**
 * The first thing every request does, before any database or RPC read and before anything is signed: one atomic
 * call refuses while the global attempt limit is full, and otherwise counts the attempt against the client's own limit
 * and, only if that fits, against the global attempt limit.
 * An attempt is never given back, so a request that fails later still used it. A request with no address counts
 * against the one shared UNKNOWN_CLIENT. If the database cannot answer, the request is refused as unavailable.
 */
async function countAttempt(deps: PayDeps, kind: Kind, client: string | null, prefix: string, limit: Limit): Promise<Response | null> {
  try {
    const taken = await within(deps.limits.attempt(`${prefix}:${client ?? UNKNOWN_CLIENT}`, limit.max, ATTEMPT_LIMIT.max, WINDOW_S), performance.now() + LIMIT_CALL_MS);
    return taken.ok ? null : tooBusy(kind, taken.retryAfterSec);
  } catch (e) {
    console.error("counting a pay attempt failed:", e instanceof Error ? e.name : "unknown error");
    return unavailable(kind);
  }
}

/** GET: what a wallet shows before it asks for a transaction. */
export async function handleInfo(kind: Kind, id: string, origin: string, deps: PayDeps = defaultDeps, client: string | null = null): Promise<Response> {
  let cfg: PayConfig;
  try {
    cfg = deps.config();
  } catch (e) {
    console.error("pay routes are not configured:", e instanceof PayConfigError ? e.message : "unreadable settings");
    return json(503, errorBody(kind, REASONS.notOn));
  }
  // Counted next, before the database or the chain is read, so a client's reads are limited whatever they ask for.
  const busy = await countAttempt(deps, kind, client, "info", INFO_LIMIT);
  if (busy) return busy;
  if (!UUID.test(id)) return json(404, errorBody(kind, REASONS.missing));
  const end = performance.now() + REQUEST_BUDGET_MS;
  let found: Awaited<ReturnType<PayDeps["lookup"]>>;
  // The database not answering, or answering with an error, is "unavailable" on both routes; its own wording stays private.
  try {
    found = await within(deps.lookup(id.toLowerCase()), end);
  } catch {
    return unavailable(kind);
  }
  if (!found.ok) return unavailable(kind);
  const rec = found.data;
  if (rec.state === "missing") return json(404, errorBody(kind, REASONS.missing));

  // The chain, not the database, says whether the invoice can still be paid (it may be paid already).
  let amount: bigint;
  const where = invoiceAddresses(rec, cfg.cluster);
  if ("ok" in where) return json(where.status, errorBody(kind, where.reason));
  try {
    const [profileAcct, invoiceAcct, vaultAcct] = await within(deps.reader(cfg).getAccounts([where.profileAddr, where.invoiceAddr, where.vaultAddr]), end);
    const open = checkInvoice(where.owner, where.mint, where.profileAddr, profileAcct ?? null, invoiceAcct ?? null, vaultAcct ?? null, rec.state === "cancelled");
    if ("ok" in open) return json(open.status, errorBody(kind, open.reason));
    const stale = amountsAgree(rec, open.invoice.amount);
    if (stale) return json(stale.status, errorBody(kind, stale.reason));
    amount = open.invoice.amount;
  } catch (e) {
    console.error("reading an invoice failed:", e instanceof Error ? e.name : "unknown error");
    return json(503, errorBody(kind, isUnavailable(e) ? REASONS.unavailable : REASONS.network));
  }

  const icon = `${origin}/icon.svg`;
  // The recipient is always named: by their display name, or by their shortened wallet address when there is none.
  const who = recipientOf(rec);
  if (kind === "pay") return json(200, { label: `Pawket: ${who.replace(/[“”]/g, "")}`, icon });
  return json(200, {
    type: "action",
    icon,
    title: invoiceTitle(rec.number),
    // The amount comes first and the name is quoted, as in the wallet's message, so a name cannot read as part of it.
    description: `${invoiceTitle(rec.number).replace("Pay invoice", "Invoice")}: ${dollars(amount)} dollars, to ${who}. You pay in dollars, Pawket covers the network fee, and the money goes straight into their pockets.`,
    label: "Pay invoice",
  });
}

/** The body as text, read at most MAX_BODY_BYTES and BODY_DEADLINE_MS; null past either, and the rest is never read. */
async function readBody(request: Request): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), BODY_DEADLINE_MS)));
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), late]);
      if (next === "late") return null;
      if (next.done) break;
      size += next.value.length;
      if (size > MAX_BODY_BYTES) return null;
      chunks.push(next.value);
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(() => {});
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return new TextDecoder().decode(all);
}

async function readAccount(request: Request): Promise<string | null> {
  const raw = await readBody(request);
  if (raw === null) return null;
  try {
    const body: unknown = JSON.parse(raw);
    const account = (body as { account?: unknown } | null)?.account;
    return typeof account === "string" ? account : null;
  } catch {
    return null;
  }
}

/** POST: the signed-by-sponsor transaction for the payer's `account`. */
export async function handleBuild(kind: Kind, id: string, request: Request, deps: PayDeps = defaultDeps): Promise<Response> {
  let cfg: PayConfig;
  try {
    cfg = deps.config();
  } catch (e) {
    // The message names the setting, never its value.
    console.error("pay routes are not configured:", e instanceof PayConfigError ? e.message : "unreadable settings");
    return json(503, errorBody(kind, REASONS.notOn));
  }

  // Every POST is counted first, before its body is read and before any database or RPC read or signing, whatever
  // its outcome: a client sending bad requests uses up its own limit too.
  const client = clientOf(request);
  const busy = await countAttempt(deps, kind, client, "client", CLIENT_LIMIT);
  if (busy) return busy;

  if (!UUID.test(id)) return json(404, errorBody(kind, REASONS.missing));
  const account = await readAccount(request);
  if (account === null) return json(400, errorBody(kind, "Send the wallet address as {\"account\": \"...\"}."));
  try {
    new PublicKey(account);
  } catch {
    return json(400, errorBody(kind, REASONS.badWallet));
  }
  const payer = payerKey(account, cfg.sponsor);
  if (!(payer instanceof PublicKey)) return json(payer.status, errorBody(kind, payer.reason));
  const invoiceKey = id.toLowerCase();
  const who = client ?? UNKNOWN_CLIENT;

  // One budget over the database and the chain together; a transaction built too late is dropped unused.
  const end = performance.now() + REQUEST_BUDGET_MS;
  let found: Awaited<ReturnType<PayDeps["lookup"]>>;
  // as on the info route: a database that fails or does not answer is "unavailable", and nothing is built
  try {
    found = await within(deps.lookup(invoiceKey), end);
  } catch {
    return unavailable(kind);
  }
  if (!found.ok) return unavailable(kind);
  try {
    const built = await within(buildPayTransaction({ record: found.data, account, cluster: cfg.cluster, sponsor: cfg.sponsor, chain: deps.reader(cfg) }), end);
    if (!built.ok) return json(built.status, errorBody(kind, built.reason));
    // The signed transaction is only handed out if the shared sponsor budget has room for it. Payer, invoice and owner
    // limits are per client: wallet addresses are public and anyone holding the amount can be named, so a limit shared
    // across clients could be used up by a stranger who spends nothing. If the database cannot answer, nothing is handed out.
    let taken;
    try {
      taken = await within(
        deps.limits.sponsor(SPONSOR_BUDGET.max, WINDOW_S, [
          [`invoice:${who}:${invoiceKey}`, INVOICE_LIMIT.max],
          [`payer:${who}:${account}`, PAYER_LIMIT.max],
          [`owner:${who}:${built.ownerProfile}`, OWNER_LIMIT.max],
        ]),
        performance.now() + LIMIT_CALL_MS,
      );
    } catch (e) {
      console.error("counting against the sponsor budget failed:", e instanceof Error ? e.name : "unknown error");
      return unavailable(kind);
    }
    if (!taken.ok) return tooBusy(kind, taken.retryAfterSec);
    return json(200, kind === "action" ? { type: "transaction", transaction: built.transaction, message: built.message } : { transaction: built.transaction, message: built.message });
  } catch (e) {
    // Only the error's name: an RPC error's text can carry the RPC url, which may hold an API key.
    console.error("building a pay transaction failed:", e instanceof Error ? e.name : "unknown error");
    return json(503, errorBody(kind, isUnavailable(e) ? REASONS.unavailable : REASONS.network));
  }
}
