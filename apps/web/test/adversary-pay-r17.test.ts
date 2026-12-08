// Adversary round 17 against the pay routes (unit c491510). Each test fails against that commit for a real defect.
// Nothing here edits production code.
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "../src/proxy";

const UUID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("adversary round 17", () => {
  afterEach(() => vi.unstubAllGlobals());

  // AGENTS.md: "The first step of every request, after the configuration check (which reads no database or network), is one
  // atomic attempt count, before the body is read: bad input counts too." Product rule: "Each request is counted against
  // per-client and global attempt limits at the start, before any RPC read or signing."
  // src/proxy.ts runs on every path but static files, so also on /api/pay/*, /api/actions/pay/* and /actions.json. Before any pay
  // handler runs (so before any count), it calls supabase.auth.getUser(), which asks the Supabase auth service over the network
  // whenever the request carries a session cookie. The cookie is attacker-made (a well-formed session with a made-up token), so a
  // client can make Pawket call Supabase once per request, with nothing counted, on the public pay routes that need no account.
  it("a pay request with a made-up session cookie makes no network call before it is counted", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcdefghij.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-for-this-test-only");
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      calls.push(String(input instanceof Request ? input.url : input));
      return new Response(JSON.stringify({ message: "invalid JWT" }), { status: 401, headers: { "content-type": "application/json" } });
    });
    const jwt = `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: "00000000-0000-4000-8000-000000000000", exp: 4_102_444_800, role: "authenticated" })}.AAAA`;
    const session = { access_token: jwt, refresh_token: "made-up", expires_in: 3600, expires_at: 4_102_444_800, token_type: "bearer", user: { id: "00000000-0000-4000-8000-000000000000", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" } };
    const cookie = `sb-abcdefghij-auth-token=base64-${b64url(session)}`;
    for (const path of [`/api/pay/${UUID}`, `/api/actions/pay/${UUID}`, "/actions.json"]) {
      calls.length = 0;
      // The proxy only runs on paths its matcher takes (Next reads each pattern as an anchored path expression).
      if (!config.matcher.some((m) => new RegExp(`^${m}$`).test(path))) continue;
      await proxy(new NextRequest(`https://pawket.test${path}`, { method: "POST", headers: { cookie, "x-real-ip": "198.51.100.9" } }));
      expect(calls, path).toEqual([]);
    }
  });
});
