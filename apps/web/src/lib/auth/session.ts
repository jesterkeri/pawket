"use client";
// Browser-side sign-in, session and sign-out, on Supabase Auth. The return
// types are the existing contracts in @/lib/mock, so a page can swap a mock
// call for one of these without other changes.
import type { SessionUser, SignInResult } from "@/lib/mock";
import { supabaseBrowser } from "@/lib/supabase/client";
import { supabaseEnvOrNull } from "@/lib/supabase/env";
import { readSignInState } from "./account";
import { SIGNIN_ERRORS } from "./signin-errors";

const CALLBACK_PATH = "/auth/callback";
const redirectTo = () => `${window.location.origin}${CALLBACK_PATH}`;

const NOT_SET_UP: SignInResult = { ok: false, reason: SIGNIN_ERRORS.config };
const UNREACHABLE = "We could not reach the sign-in service. Check your connection and try again.";

/**
 * Starts Google sign-in. On success the browser leaves for Google, so the
 * returned promise then never settles (the page is going away). It resolves
 * only with a failure: settings missing, or Supabase refused to start.
 */
export async function signInWithGoogle(): Promise<SignInResult> {
  if (!supabaseEnvOrNull()) return NOT_SET_UP;
  try {
    const { error } = await supabaseBrowser().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: redirectTo() },
    });
    if (error) {
      console.error("could not start Google sign-in:", error.code ?? error.message);
      return { ok: false, reason: "Google sign-in could not start. Try again." };
    }
  } catch (e) {
    console.error("could not start Google sign-in:", e instanceof Error ? e.message : String(e));
    return { ok: false, reason: UNREACHABLE };
  }
  return new Promise<SignInResult>(() => {});
}

/** Emails a sign-in link. The link lands on /auth/callback, which completes the sign-in. */
export async function sendEmailLink(email: string): Promise<SignInResult> {
  const address = email.trim();
  if (!address) return { ok: false, reason: "Enter your email address." };
  if (!supabaseEnvOrNull()) return NOT_SET_UP;
  try {
    const { error } = await supabaseBrowser().auth.signInWithOtp({
      email: address,
      options: { emailRedirectTo: redirectTo() },
    });
    if (error) {
      console.error("could not send the sign-in link:", error.code ?? error.message);
      return { ok: false, reason: "We couldn't send the link. Check the address and try again." };
    }
    return { ok: true, email: address };
  } catch (e) {
    console.error("could not send the sign-in link:", e instanceof Error ? e.message : String(e));
    return { ok: false, reason: UNREACHABLE };
  }
}

/** Signs in with an email and password: the demo accounts the sign-in page makes for judges (no one else has one). */
export async function signInWithPassword(email: string, password: string): Promise<SignInResult> {
  // a demo password never holds a space, so one pasted before or after it is not part of it
  const address = email.trim();
  password = password.trim();
  if (!address || !password) return { ok: false, reason: "Enter the demo email and password." };
  if (!supabaseEnvOrNull()) return NOT_SET_UP;
  try {
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email: address, password });
    if (error) {
      console.error("password sign-in failed:", error.code ?? error.name);
      return {
        ok: false,
        reason: error.code === "invalid_credentials" ? "That email and password don’t match a demo account." : "Sign-in didn’t work. Try again.",
      };
    }
    return { ok: true, email: address };
  } catch (e) {
    console.error("password sign-in failed:", e instanceof Error ? e.name : String(e));
    return { ok: false, reason: UNREACHABLE };
  }
}

/** The signed-in user as Supabase confirms it now, or null (signed out, not set up, or not confirmable). */
export async function getSessionUser(): Promise<SessionUser | null> {
  if (!supabaseEnvOrNull()) return null;
  try {
    const state = await readSignInState(supabaseBrowser().auth);
    if (state.kind !== "verified") return null;
    const email = state.email ?? "";
    return { name: state.name ?? (email.split("@")[0] || "You"), email };
  } catch (e) {
    console.error("could not read the session:", e instanceof Error ? e.message : String(e));
    return null;
  }
}

/**
 * Signs out. Supabase may not answer (offline), so the local session is
 * always cleared too: scope "local" removes this browser's cookies without
 * needing the network.
 */
export async function signOut(): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!supabaseEnvOrNull()) return { ok: true };
  try {
    const auth = supabaseBrowser().auth;
    const { error } = await auth.signOut();
    if (error) {
      console.error("sign-out could not reach Supabase:", error.code ?? error.message);
      await auth.signOut({ scope: "local" });
    }
    return { ok: true };
  } catch (e) {
    console.error("sign-out failed:", e instanceof Error ? e.message : String(e));
    try {
      await supabaseBrowser().auth.signOut({ scope: "local" });
      return { ok: true };
    } catch {
      return { ok: false, reason: "We could not sign you out. Try again." };
    }
  }
}
