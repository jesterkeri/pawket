// POST: Pawket's fee relayer for its passkey wallets (LazorKit's SDK calls it as its paymaster). Devnet only, signed-in
// users only, and only from Pawket's own pages. See lib/relay.
import { Connection, VersionedTransaction } from "@solana/web3.js";
import { UNREACHABLE, session } from "@/lib/data/shared";
import { LIMIT_CALL_MS, SPONSOR_BUDGET, WINDOW_S, loadPayConfig, DEVNET_GENESIS_HASH } from "@/lib/pay/config";
import { UNKNOWN_CLIENT, clientOf } from "@/lib/pay/handlers";
import { defaultLimits } from "@/lib/pay/limits";
import { readBody } from "@/lib/read-body";
import { fetchWithin } from "@/lib/supabase/deadline";
import { RELAY_ALL_MAX, RELAY_USER_MAX, handleRelay, parseRpc, type RelayDeps, type Simulated } from "@/lib/relay/relay";

export const maxDuration = 60;

const SESSION_DEADLINE_MS = 8_000;
/** Why: every request from one address, counted before anything is read; a wallet action is about three, a script thousands. */
const RELAY_CLIENT_MAX = 300;
/** Why: every relay request together, on a counter of the relay's own, so relay traffic never fills the pay routes' attempt limit. */
const RELAY_ATTEMPT_MAX = 3_000;
/** Why: a released signature can land until its blockhash expires (about 60 to 90 s), so the spend count looks back at least this far. */
const SPEND_BUCKET_S = 150;
/**
 * Why: each bucket has a key of its own, so its counter row must not turn over while the bucket is counted (pay_hit's
 * windows are aligned to multiples of their length): one window, ending in 2033.
 * shortcut: these rows are not deleted (one per bucket, at most 576 a day), a cleanup if the relay outlives the hackathon.
 */
const SPEND_ROW_S = 2_000_000_000;
/** Why: LazorKit's SDK waits 30 s for one request, then treats a send as maybe sent with no signature; the network's share of that. */
const BUDGET_MS = 20_000;
/** Why: every database wait ends by then too, leaving 5 s of the SDK's 30 for the answer to travel. */
const FINISH_MS = 25_000;
const CALL_MS = 10_000;

let devnetChecked = false;

const busy = (status: number, message: string, retryAfterSec = 5) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }, { status, headers: { "Cache-Control": "no-store", ...(status === 429 ? { "Retry-After": String(retryAfterSec) } : {}) } });

/** `work`, or "late" once `ms` have passed. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// as app/api/demo-account: Sec-Fetch-Site when the browser sends it, else an Origin that is this site's own
function fromOwnPage(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin";
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}

export async function POST(request: Request): Promise<Response> {
  const start = performance.now();
  const by = (ms: number) => Math.min(ms, start + FINISH_MS - performance.now());
  // a page of Pawket's own, in a browser (another site cannot spend a signed-in visitor's share)
  if (!fromOwnPage(request)) return busy(403, "Forbidden: the relayer only answers Pawket's own pages.");
  let config;
  // a refusal that nothing will change, and nothing was signed: 400, which LazorKit's SDK reports at once and never
  // treats as a send that may have landed (it reads any 5xx on a send that way)
  try {
    config = loadPayConfig();
  } catch {
    return busy(400, "The relayer is not switched on.");
  }
  if (config.cluster !== "devnet") return busy(400, "The relayer runs on devnet only.");
  // counted first, as the pay routes do: before the body, the session (a Supabase call) or the network is used
  // (the address's own count first, so one address over its limit adds nothing to the relay's total)
  for (const [key, max] of [[`relayip:${clientOf(request) ?? UNKNOWN_CLIENT}`, RELAY_CLIENT_MAX], ["relay-attempts", RELAY_ATTEMPT_MAX]] as const) {
    try {
      const taken = await within(defaultLimits.hit(key, max, WINDOW_S), by(LIMIT_CALL_MS));
      if (taken === "late") return busy(429, "Pawket's limits can't be checked right now. Try again in a moment.");
      if (!taken.ok) return busy(429, "Too many requests: try again later.", taken.retryAfterSec);
    } catch {
      return busy(429, "Pawket's limits can't be checked right now. Try again in a moment.");
    }
  }
  let connection: Connection;
  try {
    connection = new Connection(config.rpcUrl, { commitment: "confirmed", fetch: fetchWithin(start + BUDGET_MS, CALL_MS), disableRetryOnRateLimit: true });
  } catch {
    return busy(400, "The relayer is not switched on.");
  }
  try {
    if (!devnetChecked) {
      if ((await connection.getGenesisHash()) !== DEVNET_GENESIS_HASH) return busy(400, "The relayer runs on devnet only.");
      devnetChecked = true;
    }
  } catch {
    return busy(429, "The network is busy. Try again in a moment.");
  }
  const rpc = parseRpc(await readBody(request, 8192, 1_500).catch(() => null));
  if (!rpc) return busy(400, "Invalid request.");

  const sponsor = config.sponsor;
  const deps: RelayDeps = {
    sponsor,
    user: async () => {
      const s = await within(session(), by(SESSION_DEADLINE_MS));
      if (s === "late" || (!s.ok && s.reason === UNREACHABLE)) return "unreachable";
      return s.ok ? { userId: s.data.userId } : "signed-out";
    },
    take: async (userId) => {
      const t = await within(defaultLimits.sponsor(SPONSOR_BUDGET.max, WINDOW_S, [[`relay:${userId}`, RELAY_USER_MAX], ["relay", RELAY_ALL_MAX]]), by(LIMIT_CALL_MS));
      if (t === "late") throw new Error("late");
      return t;
    },
    // each signature counts in its own bucket and the next one, so every count covers at least the last SPEND_BUCKET_S
    spend: async (userId, max) => {
      // one user's requests, released or not, are at most RELAY_USER_MAX of the count per SPEND_BUCKET_S
      const own = await within(defaultLimits.hit(`relay-spend-user:${userId}`, RELAY_USER_MAX, SPEND_BUCKET_S), by(LIMIT_CALL_MS));
      if (own === "late") throw new Error("late");
      if (!own.ok) return own;
      const b = Math.floor(Date.now() / 1000 / SPEND_BUCKET_S);
      const t = await within(defaultLimits.hit(`relay-spend:${b}`, max, SPEND_ROW_S), by(LIMIT_CALL_MS));
      if (t === "late") throw new Error("late");
      // the count clears once the next bucket starts too (it holds this one's signatures); pay_hit's own wait is its row's, in 2033
      if (!t.ok) return { ok: false, retryAfterSec: Math.max(1, Math.ceil((b + 2) * SPEND_BUCKET_S - Date.now() / 1000)) };
      const next = await within(defaultLimits.hit(`relay-spend:${b + 1}`, 1_000_000, SPEND_ROW_S), by(LIMIT_CALL_MS));
      if (next === "late" || !next.ok) throw new Error("the next bucket was not counted");
      return t;
    },
    blockhash: async () => (await connection.getLatestBlockhash("confirmed")).blockhash,
    simulate: async (tx: VersionedTransaction): Promise<Simulated> => {
      const r = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed", accounts: { encoding: "base64", addresses: [sponsor.publicKey.toBase58()] } });
      const a = r.value.accounts?.[0];
      return {
        err: r.value.err,
        logs: r.value.logs ?? [],
        // the node's pre-transaction balances (Agave 2.3 and later; devnet answers them): the fee payer's is first
        sponsorBefore: (r.value as { preBalances?: number[] | null }).preBalances?.[0] ?? null,
        sponsorAfter: a ? { lamports: a.lamports, owner: a.owner, dataLength: Buffer.from(a.data[0] ?? "", "base64").length, executable: a.executable } : null,
      };
    },
    landed: async (signature) => (await connection.getSignatureStatuses([signature])).value[0] != null,
    send: (raw) => connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 5 }),
  };
  try {
    return await handleRelay(rpc, deps);
  } catch {
    // a read or simulation the node did not answer: nothing was sent (a send's own failure is answered inside)
    return busy(429, "The network is busy. Try again in a moment.");
  }
}
