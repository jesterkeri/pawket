// Adversary round 3 against the demo accounts. Each test quotes the rule it holds the code to
// (apps/web/src/lib/demo/AGENTS.md). A fake environment, no network.
//
// Provenance of the request shape: run against `next dev -p 3999` on 2026-12-09 (Next 16.5.0), a POST to
// /api/demo-account with Host and Origin both http://127.0.0.1:3999 answered 403 "Demo accounts can only be made from
// Pawket’s sign-in page.", while the same request with Host and Origin http://localhost:3999 answered normally. Next
// builds request.url from the server's own configured host name and port, not from the Host the browser used.
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/demo-account/route";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

/** What a Next server answers for a page opened at http://192.168.1.20:3000: request.url says localhost, the browser said otherwise.
 *  CHANGED (Codex demo r1, which found Host and forwarded-host untrustworthy): the request also carries the
 *  Sec-Fetch-Site header every current browser sets, same-origin from the page itself and cross-site from another site. */
const lanRequest = (origin: string) =>
  new Request("http://localhost:3000/api/demo-account", {
    method: "POST",
    headers: {
      host: "192.168.1.20:3000", "x-forwarded-host": "192.168.1.20:3000", "x-forwarded-proto": "http", origin,
      "sec-fetch-site": origin === "http://192.168.1.20:3000" ? "same-origin" : "cross-site",
    },
  });

describe("only Pawket's own sign-in page can ask, and it is not refused", () => {
  // AGENTS.md: "Only Pawket's own sign-in page can ask for an account: a request whose `Origin` is another site is
  // refused." and "Every answer is plain English that is true for the person's situation." A judge on the sign-in
  // page itself, reached by an address other than the one the server was started with, is told the page is not Pawket's.
  it("a request from the page's own origin (the Host the browser used) is not refused as another site", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const r = await POST(lanRequest("http://192.168.1.20:3000"));
    expect(r.status).not.toBe(403);
  });

  it("control: another site is still refused", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const r = await POST(lanRequest("https://elsewhere.test"));
    expect(r.status).toBe(403);
  });
});
