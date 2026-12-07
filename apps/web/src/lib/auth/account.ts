// Which account is signed in. Pure apart from the injected Supabase auth
// client, so it can be tested with a fake.

type User = { id: string; email?: string | null; user_metadata?: Record<string, unknown> | null };

/** The parts of the Supabase auth client used here. */
export type AccountAuth = {
  getUser(): Promise<{ data: { user: User | null }; error: unknown }>;
  getSession(): Promise<{ data: { session: unknown }; error?: unknown }>;
};

/**
 * verified: Supabase confirmed this account just now.
 * unverified: a session is stored in this browser, but Supabase could not
 *   confirm it (unreachable, or it refused the session). It is not shown as
 *   signed in; it can only be signed out.
 * signed-out: no session in this browser.
 */
export type SignInState =
  | { kind: "verified"; id: string; email: string | null; name: string | null }
  | { kind: "unverified" }
  | { kind: "signed-out" };

function metaName(user: User): string | null {
  const m = user.user_metadata;
  for (const key of ["full_name", "name"]) {
    const v = m?.[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

export async function readSignInState(auth: AccountAuth): Promise<SignInState> {
  try {
    const { data, error } = await auth.getUser();
    if (data.user) return { kind: "verified", id: data.user.id, email: data.user.email ?? null, name: metaName(data.user) };
    if (!error) return { kind: "signed-out" };
    console.error("could not verify the session:", errorText(error));
  } catch (e) {
    console.error("could not verify the session:", errorText(e));
  }
  // Not verified. A session still stored here keeps its sign-out control.
  try {
    // With an expired access token and Supabase unreachable, supabase-js
    // returns { session: null, error } while the session and its refresh token
    // stay stored. That is not "signed out".
    const { data, error } = await auth.getSession();
    if (error) console.error("could not read the stored session:", errorText(error));
    return data.session || error ? { kind: "unverified" } : { kind: "signed-out" };
  } catch (e) {
    console.error("could not read the stored session:", errorText(e));
    return { kind: "unverified" };
  }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
