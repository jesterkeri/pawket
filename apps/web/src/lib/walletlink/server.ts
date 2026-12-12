// The real dependencies of a wallet link, from server environment variables. Server only.
import { verifyWalletMessage } from "@lazorkit/wallet/core";
import { Connection, PublicKey } from "@solana/web3.js";
import { UNREACHABLE, session } from "@/lib/data/shared";
import { readBody } from "@/lib/read-body";
import { fetchWithin } from "@/lib/supabase/deadline";
import { DEFAULT_RPC_URL, LAZORKIT_PROGRAM, LAZORKIT_WALLET_ACCOUNT } from "@/lib/testdollars/config";
import { serviceRpc } from "@/lib/testdollars/store";
import { LINK_MESSAGES, linkStoreOver, type LinkResult, type LinkStore, type Verify } from "./link";

/** All of one request's database and RPC calls end within this of its start, inside the platform's 60 s. */
const BUDGET_MS = 45_000;
/** One RPC or database call's longest wait. */
const CALL_MS = 15_000;
/** Longest the sign-in check may take. */
const SESSION_DEADLINE_MS = 8_000;
/** A link request is a few hundred bytes of base64; one larger, or not here by then, is not from Pawket. */
const MAX_BODY = 8192;
const BODY_DEADLINE_MS = 1_500;

/** Null unless the database key and the passkey relying party (NEXT_PUBLIC_WALLET_RP_ID, Pawket's own host) are set. */
export function linkDeps(start: number): { store: LinkStore; verify: Verify } | null {
  const rpId = process.env.NEXT_PUBLIC_WALLET_RP_ID?.trim();
  const rpc = serviceRpc(start + BUDGET_MS);
  if (!rpId || !rpc) return null;
  let connection: Connection;
  try {
    connection = new Connection(process.env.SOLANA_RPC_URL?.trim() || DEFAULT_RPC_URL, { commitment: "confirmed", fetch: fetchWithin(start + BUDGET_MS, CALL_MS), disableRetryOnRateLimit: true });
  } catch {
    return null;
  }
  // The page that asked for the signature must be Pawket's own (https on its host); a local build has no fixed port.
  const origin = rpId === "localhost" ? undefined : `https://${rpId}`;
  const verify: Verify = async ({ message, account, credentialId, signed }) => {
    if (!(await verifyWalletMessage({ connection, wallet: account, credentialId, rpId, origin, cluster: "devnet", message, ...signed }))) return false;
    // LazorKit also accepts a wallet of its older v1 program, whose vault is not the v2 one Pawket links: only a v2
    // wallet account (owned by that program, its wallet discriminator first), as the grant requires too
    const a = await connection.getAccountInfo(new PublicKey(account), "confirmed");
    return a !== null && a.owner.equals(LAZORKIT_PROGRAM) && a.data.length > 0 && a.data[0] === LAZORKIT_WALLET_ACCOUNT;
  };
  return { store: linkStoreOver(rpc), verify };
}

/** A route's answer: the signed-in user's id and their JSON object body, or the answer that refuses them. */
export async function signedInBody(request: Request): Promise<{ userId: string; body: Record<string, unknown> } | LinkResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), SESSION_DEADLINE_MS)));
  const s = await Promise.race([session(), late]).finally(() => clearTimeout(timer));
  if (s === "late") return { ok: false, status: 503, message: LINK_MESSAGES.busy };
  if (!s.ok && s.reason === UNREACHABLE) return { ok: false, status: 503, message: LINK_MESSAGES.unreachable };
  if (!s.ok) return { ok: false, status: 401, message: LINK_MESSAGES.signedOut };
  try {
    const text = await readBody(request, MAX_BODY, BODY_DEADLINE_MS);
    const body: unknown = text === null ? null : JSON.parse(text);
    if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, status: 400, message: LINK_MESSAGES.badRequest };
    return { userId: s.data.userId, body: body as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, message: LINK_MESSAGES.badRequest };
  }
}

export const answer = (r: LinkResult) => (r.ok ? Response.json({ ok: true, ...r.data }) : Response.json({ ok: false, message: r.message }, { status: r.status }));
