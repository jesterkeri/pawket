// Shared by the data files. Server only: it uses the cookie-backed Supabase client.
import { supabaseServer } from "@/lib/supabase/server";

/** Every function here returns this: real data, or a plain-English reason. Never a fake success. */
export type Result<T> = { ok: true; data: T } | { ok: false; reason: string };

export const ok = <T>(data: T): Result<T> => ({ ok: true, data });
export const fail = (reason: string): Result<never> => ({ ok: false, reason });

type Db = Awaited<ReturnType<typeof supabaseServer>>;

/** An auth service that could not be reached, timed out or is rate-limiting (408, 429): not a signed-out user. */
export const authUnreachable = (error: { name?: string; status?: number }) =>
  error.name === "AuthRetryableFetchError" || !error.status || error.status === 408 || error.status === 429 || error.status >= 500;

/** The signed-in user's id and a client, or the reason there is none. */
export async function session(): Promise<Result<{ db: Db; userId: string }>> {
  try {
    const db = await supabaseServer();
    const { data, error } = await db.auth.getUser();
    if (error && authUnreachable(error)) return fail(UNREACHABLE);
    if (error || !data.user) return fail(SIGNED_OUT);
    return ok({ db, userId: data.user.id });
  } catch {
    return fail(UNREACHABLE);
  }
}
/** session()'s reason when nobody is signed in. */
export const SIGNED_OUT = "You're signed out. Sign in again to continue.";
/** session()'s reason when the auth or data service could not be reached, so callers can tell it from signed out. */
export const UNREACHABLE = "Pawket can't reach its data service right now. Try again in a moment.";

/** A database error in words a person can act on. `doing` is "saved" or "loaded". */
export function dbReason(error: { code?: string; message?: string } | null | undefined, doing: "saved" | "loaded"): string {
  if (error?.code === "23514" || error?.code === "22P02" || error?.code === "23502") return `That doesn't look right, so it wasn't ${doing}. Check the details and try again.`;
  if (error?.code === "42501") return "You can't change that.";
  if (error?.code === "23505") return `That already exists, so it wasn't ${doing}.`;
  return `We couldn't ${doing === "saved" ? "save" : "load"} that. Try again in a moment.`;
}

export const isIsoDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const isMoney = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
