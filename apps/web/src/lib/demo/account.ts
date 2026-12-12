// Demo accounts for hackathon judges, who should not have to type their own email into an app they don't know.
// Each one is a real, confirmed Supabase user with a random password, made by the server (the admin API, with the
// service role key) after the limits in supabase/migrations/20261209130000_demo_accounts.sql allow it. The judge then
// signs in with it on the normal form. Server only. supabase/migrations/20261212120000_demo_accounts_r2.sql keeps
// each slot's address, so a user that was made but never recorded is removed later (demo_reap).
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { UNKNOWN_CLIENT } from "@/lib/pay/handlers";
import { fetchWithDeadline } from "@/lib/supabase/deadline";
import { supabaseEnvOrNull } from "@/lib/supabase/env";

/** Demo accounts a day overall: below the 300 a day sign-up test dollar cap, so demo traffic leaves room for others. */
export const DEMO_DAY_MAX = 100;
/** Demo accounts one client (one IP address, or one IPv6 /64) may make per window. */
export const DEMO_CLIENT_MAX = 3;
export const DEMO_CLIENT_WINDOW_S = 3600;
/** The demo addresses' domain. No mail is ever sent to them: the accounts are created already confirmed. */
export const DEMO_EMAIL_DOMAIN = "demo.pawket.app";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Longest wait for one database or admin call. One request makes them one after another (the slot, the user, its
 *  record, asked again only while two more calls still fit in BUDGET_MS, and removing a user that could not be
 *  recorded), so it ends within BUDGET_MS, inside the route's 30 s; removing abandoned users runs alongside. */
const CALL_MS = 7_000;
const BUDGET_MS = 28_000;
/** A slot this old has no request still making its user (the route ends within 30 s). */
const REAP_AFTER_S = 120;

export const DEMO_MESSAGES = {
  // the client is an address, which several people can share, and a request that failed still counts: so it is told
  // only that its network asked too often, not that it made accounts
  client: "Too many demo accounts were asked for from your network just now. Try again in a little while, or continue with Google.",
  // the wait may be minutes or hours (Retry-After says which)
  day: "Demo accounts have reached their daily limit. Try again later, or continue with Google.",
  unavailable: "Demo accounts aren’t available right now. Try again in a few minutes.",
} as const;

export type Slot = { outcome: "ok"; slot: number } | { outcome: "client" | "day"; retryAfter: number };
export type DemoStore = {
  /** Takes one slot if both limits have room, keeping the address its user will be made with. Never given back.
   *  Throws if the database cannot answer. */
  takeSlot(client: string, email: string): Promise<Slot>;
  /** Creates a confirmed user marked as a demo account and returns its id. Throws on any failure. */
  createUser(email: string, password: string): Promise<string>;
  /** Records the user made for a slot. Throws on failure, and when the slot recorded nothing. */
  setUser(slot: number, user: string): Promise<void>;
  /** Removes a user. Throws on failure. */
  deleteUser(user: string): Promise<void>;
  /** Removes the demo users of older slots that never recorded one, and answers how many. Throws on failure. */
  reap(): Promise<number>;
};
export type DemoResult =
  | { ok: true; email: string; password: string }
  | { ok: false; status: number; message: string; retryAfter?: number };

/** A fresh address and password: 48 random bits name the address. The password is 28 characters: 24 random base64url
 *  characters (144 bits), then "-7Kq", so it holds a symbol, a digit, a lower and an upper case letter (Supabase's
 *  character requirement, at its strictest). Length and leaked-password settings are the project's own. */
export function newCredentials(random: (n: number) => Buffer = randomBytes) {
  return { email: `judge-${random(6).toString("hex")}@${DEMO_EMAIL_DOMAIN}`, password: `${random(18).toString("base64url")}-7Kq` };
}

/** setUser's certain refusal: the slot does not record this user (it records another, or there is no such slot). */
export class NotRecorded extends Error {
  override name = "NotRecorded";
}
/** How many times a slot is asked to record its user before the account is given up as unrecorded. */
const SET_USER_TRIES = 3;

/** Never logs the address or the password: only what kind of failure it was. */
const logFailure = (what: string, e: unknown) =>
  console.error(`demo account: ${what}:`, e instanceof Error ? e.name : typeof e);

export async function createDemoAccount(store: DemoStore, client: string | null, random?: (n: number) => Buffer): Promise<DemoResult> {
  const start = performance.now(); // a monotonic clock: a wall clock stepped back cannot stretch the budget
  const { email, password } = newCredentials(random);
  let slot: number;
  try {
    const t = await store.takeSlot(client ?? UNKNOWN_CLIENT, email);
    if (t.outcome !== "ok") return { ok: false, status: 429, message: DEMO_MESSAGES[t.outcome], retryAfter: t.retryAfter };
    slot = t.slot;
  } catch (e) {
    logFailure("could not take a slot", e);
    return { ok: false, status: 503, message: DEMO_MESSAGES.unavailable };
  }
  // users earlier requests made but never recorded: only once the limits allowed this one, alongside making its user,
  // so it adds no time, and its failure only logs
  const reaping = store.reap().then(
    () => {},
    (e) => logFailure("could not remove abandoned users", e),
  );
  try {
    return await make(store, slot, email, password, start);
  } finally {
    await reaping;
  }
}

async function make(store: DemoStore, slot: number, email: string, password: string, start: number): Promise<DemoResult> {
  let user: string;
  try {
    user = await store.createUser(email, password);
  } catch (e) {
    // the slot stays taken: a failure is never a way around the limits. A user made despite the failure is reaped.
    logFailure("could not create the user", e);
    return { ok: false, status: 503, message: DEMO_MESSAGES.unavailable };
  }
  // A failed answer may hide a record that was made: asking again gives the same answer for the same user (the
  // slot records it: true; it does not: refused), so a lost reply is settled before the credentials are withheld.
  let recorded = false;
  // asked again only while it and a removal still fit in the request's time
  for (let i = 0; i < SET_USER_TRIES && !recorded && (i === 0 || performance.now() - start + 2 * CALL_MS <= BUDGET_MS); i++) {
    try {
      await store.setUser(slot, user);
      recorded = true;
    } catch (e) {
      logFailure("could not record the user on its slot", e);
      if (e instanceof NotRecorded) break;
    }
  }
  if (!recorded) {
    // no credentials for an account its slot does not record: the user is removed, and the slot stays taken. If the
    // removal fails too, a later request's reap removes it. Left over only if every try went unanswered, one of them
    // recorded the user anyway, and the removal failed as well (each failure is logged).
    try {
      await store.deleteUser(user);
    } catch (e2) {
      logFailure("could not remove the unrecorded user", e2);
    }
    return { ok: false, status: 503, message: DEMO_MESSAGES.unavailable };
  }
  return { ok: true, email, password };
}

/** The store over the server's own database client. Null without SUPABASE_SERVICE_ROLE_KEY (server only, never NEXT_PUBLIC_). */
export function serviceDemoStore(): DemoStore | null {
  const env = supabaseEnvOrNull();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!env || !key) return null;
  const db = createClient(env.url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: fetchWithDeadline(CALL_MS) } });
  return {
    async takeSlot(client, email) {
      const { data, error } = await db.rpc("demo_take_slot", {
        p_client_key: client, p_email: email, p_client_max: DEMO_CLIENT_MAX, p_client_window_s: DEMO_CLIENT_WINDOW_S, p_day_max: DEMO_DAY_MAX,
      });
      if (error) throw new Error(`demo_take_slot failed: ${error.code ?? "error"}`);
      return slotOf((data as unknown[] | null)?.[0]);
    },
    async createUser(email, password) {
      const { data, error } = await db.auth.admin.createUser({
        email, password, email_confirm: true, app_metadata: { demo: true }, user_metadata: { full_name: "Demo judge" },
      });
      // only an answer naming the new user is a user: anything else shows no credentials
      const id: unknown = data?.user?.id;
      if (error || typeof id !== "string" || !UUID.test(id)) throw new Error(`createUser failed: ${error?.code ?? "no user"}`);
      return id;
    },
    async setUser(slot, user) {
      const { data, error } = await db.rpc("demo_set_user", { p_slot: slot, p_user: user });
      if (error) throw new Error(`demo_set_user failed: ${error.code ?? "error"}`);
      // the function answers true only when it recorded the user; null means no row took it
      if (data !== true) throw new NotRecorded("demo_set_user recorded nothing");
    },
    async deleteUser(user) {
      const { error } = await db.auth.admin.deleteUser(user);
      if (error) throw new Error(`deleteUser failed: ${error.code ?? "error"}`);
    },
    async reap() {
      const { data, error } = await db.rpc("demo_reap", { p_after_s: REAP_AFTER_S });
      if (error) throw new Error(`demo_reap failed: ${error.code ?? "error"}`);
      return Number(data);
    },
  };
}

/** One row of demo_take_slot, checked: anything else is an error, never a slot. */
export function slotOf(row: unknown): Slot {
  const r = row as { outcome?: unknown; slot?: unknown; retry_after?: unknown } | undefined;
  if (r?.outcome === "ok" && (typeof r.slot === "number" || typeof r.slot === "string") && /^\d+$/.test(String(r.slot))) {
    return { outcome: "ok", slot: Number(r.slot) };
  }
  if ((r?.outcome === "client" || r?.outcome === "day") && Number.isInteger(Number(r.retry_after)) && Number(r.retry_after) > 0) {
    return { outcome: r.outcome, retryAfter: Number(r.retry_after) };
  }
  throw new Error("unexpected answer from demo_take_slot");
}
