// Adversary round 1 against the demo accounts. Each test quotes the rule it holds the code to
// (apps/web/src/lib/demo/AGENTS.md). The route runs over the real supabase client with a fake admin API: no network.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/demo-account/route";
import { createDemoAccount, type DemoStore } from "../src/lib/demo/account";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const REQ = () => new Request("https://pawket.test/api/demo-account", { method: "POST", headers: { origin: "https://pawket.test", "x-real-ip": "203.0.113.5" } });
const USER_ID = "7d4c1a52-6a2a-4c9e-9a51-6f0f6b9f2d11";

/** The route over the real supabase client; the slot call succeeds, the admin API answers `admin`. */
function routeWithAdminAnswer(admin: unknown) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-sentinel");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-sentinel");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("demo_take_slot")) return json([{ outcome: "ok", slot: 5, retry_after: 0 }]);
    if (url.includes("/auth/v1/admin/users")) return json(admin);
    return json(true);
  });
  return POST(REQ());
}

describe("a demo account is a real account", () => {
  // AGENTS.md: "Each demo account is a real Supabase user, created by the server with the admin API"; "If the database
  // or the admin API cannot answer, the answer is 'Demo accounts aren’t available right now...' and no credentials are shown."
  it("control: an admin answer carrying the user's id gives the credentials", async () => {
    const r = await routeWithAdminAnswer({ id: USER_ID, email: "x" });
    expect(r.status).toBe(200);
  });

  it("an admin API that answers 200 with no user in the body shows no credentials", async () => {
    const r = await routeWithAdminAnswer({});
    const body = await r.json();
    expect(body).not.toHaveProperty("password");
    expect(r.status).toBe(503);
  });
});

describe("every answer is true for the person's situation", () => {
  const refusing = (outcome: "client" | "day", retryAfter: number): DemoStore => ({
    takeSlot: async () => ({ outcome, retryAfter }),
    createUser: async () => { throw new Error("must not be called"); },
    setUser: async () => { throw new Error("must not be called"); },
    reap: async () => 0, // added with DemoStore.reap (Codex demo r2)
    deleteUser: async () => { throw new Error("must not be called"); }, // added with DemoStore.deleteUser (Codex demo r1)
  });

  // The client key is an address (or /64, or the shared unknown client), so a first-time visitor behind a shared
  // address is refused for accounts other people made.
  it("the per-client refusal does not claim the person made the accounts", async () => {
    const r = await createDemoAccount(refusing("client", 1800), "203.0.113.5");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).not.toMatch(/You’ve made|one you made/);
  });

  it("the day refusal does not say 'tomorrow' when the wait is ten minutes", async () => {
    const r = await createDemoAccount(refusing("day", 600), "203.0.113.5");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).not.toMatch(/tomorrow/i);
  });
});

describe("comments describe the code as it is", () => {
  // AGENTS.md: "Comments describe the code as it is."
  it("every apps/web path the migration's comments point to exists", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const sql = readFileSync(`${root}supabase/migrations/20261209130000_demo_accounts.sql`, "utf8");
    const paths = [...sql.matchAll(/apps\/web\/[\w./-]+?\.(?:ts|tsx|md|sql)/g)].map((m) => m[0]);
    expect(paths.length).toBeGreaterThan(0);
    for (const p of paths) expect(existsSync(`${root}${p}`), p).toBe(true);
  });
});
