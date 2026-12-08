"use client";
import { createBrowserClient } from "@supabase/ssr";
import { fetchWithTimeout } from "./deadline";
import { supabaseEnv } from "./env";

/** Supabase client for the browser. Throws if the settings are missing; callers check supabaseEnvOrNull() first. */
export function supabaseBrowser() {
  const { url, anonKey } = supabaseEnv();
  return createBrowserClient(url, anonKey, { global: { fetch: fetchWithTimeout } });
}
