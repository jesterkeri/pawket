// Adversary round 20 on the sign-in journey. Spec: src/lib/demo/AGENTS.md ("Every answer is plain English that is true
// for the person's situation"; Home's greeting and Me "show the confirmed account"), src/lib/testdollars/AGENTS.md
// ("never 'signed out' when signed in"), and src/lib/data/shared.ts, where session() tells an auth service that did not
// answer (UNREACHABLE: 408, 429, 5xx, no status) from a signed-out person (SIGNED_OUT).
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = { error: null as unknown, calls: 0, failFrom: Infinity, user: { id: "u1", email: "ada@gmail.com", created_at: "2026-12-01T00:00:00Z", user_metadata: {} } as unknown };

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: {
      getUser: async () => {
        const failing = fake.error && ++fake.calls >= fake.failFrom;
        return { data: { user: failing ? null : fake.user }, error: failing ? fake.error : null };
      },
    },
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) q[m] = () => q;
      q.maybeSingle = async () => ({ data: null, error: null });
      return q;
    },
  }),
}));
vi.mock("../src/lib/live/rates", () => ({ getRates: async () => ({ ok: true, data: { rate: { usdcToLocal: 1 } } }) }));

beforeEach(() => {
  fake.error = null;
  fake.calls = 0;
  fake.failFrom = Infinity;
});

/** Supabase's own shapes for an auth service that answered "slow down" or "timed out" (auth-js AuthApiError). */
const answer = (status: number, name = "AuthApiError") => Object.assign(new Error("auth said no"), { name, status });

describe("Home and Me read the account the same way every other server read does (src/lib/data/shared.ts session())", () => {
  for (const status of [408, 429]) {
    it(`control: session() says the auth service could not be reached on a ${status}`, async () => {
      fake.error = answer(status);
      fake.failFrom = 1;
      const { session, SIGNED_OUT } = await import("../src/lib/data/shared");
      const s = await session();
      expect(!s.ok && s.reason).not.toBe(SIGNED_OUT);
    });

    it(`the account name and email read for Me and Home do not say 'You're signed out' when the auth service answered ${status}`, async () => {
      fake.error = answer(status);
      fake.failFrom = 1;
      const { realDeps } = await import("../src/lib/services/read/deps");
      const r = await realDeps().user();
      expect(r.ok).toBe(false);
      // the person is signed in; Supabase is rate-limiting or slow. Telling them to sign in again is untrue.
      expect(!r.ok && r.reason).not.toMatch(/signed out|sign in again/i);
    });
  }
});

describe("Me, for a signed-in judge whose auth service rate-limits one of its reads", () => {
  it("getMe, when the auth service answers 429 to the third check of one load, does not tell the signed-in person they are signed out", async () => {
    // loadContext asks for the wallet, the settings (two checks), then the account (the third): Supabase starts
    // answering 429 (its rate limit) after the second
    fake.error = answer(429);
    fake.failFrom = 3;
    const { getMe } = await import("../src/lib/services/read/actions");
    const r = await getMe().then(
      () => "answered",
      (e: Error) => e.message,
    );
    expect(r, "a rate limit is not a sign-out").not.toMatch(/signed out|sign in again/i);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Setup is bound to the account it started for (src/lib/services/account/messages.ts ACCOUNT_CHANGED: "...so nothing
// was saved to it"; goal: "setup saves anything to an account other than the one it started for"). Another tab signs
// in as Bea just after setup (started as Ada) checked its account, while it is reading Ada's stored wallet.
describe("setup does not link the wallet to a different account than the one it started for", () => {
  it("an account change between setup's last check and the link request does not link Ada's new wallet to Bea", async () => {
    vi.resetModules();
    const st = { who: "ada", links: [] as { as: string; address: string }[], challenges: new Map<string, string>(), starts: [] as string[] };
    const WALLET = "11111111111111111111111111111111";
    const ACCOUNT = "SysvarC1ock11111111111111111111111111111111";
    vi.doMock("../src/lib/supabase/server", () => ({
      supabaseServer: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: st.who } }, error: null }) },
        from: (table: string) => {
          const q: Record<string, unknown> = {};
          for (const m of ["select", "eq"]) q[m] = () => q;
          // Ada's stored wallet is being read when the other tab's sign-in lands
          q.maybeSingle = async () => {
            if (table === "wallets" && st.who === "ada") st.who = "bea";
            return { data: null, error: null };
          };
          return q;
        },
      }),
    }));
    vi.doMock("../src/lib/wallet", () => ({
      createWallet: async () => ({ ok: true, address: WALLET, account: ACCOUNT, credentialId: "Y3JlZA==" }),
      connectWallet: async () => ({ ok: false, reason: "x" }),
      disconnectWallet: async () => {},
      signAndSend: async () => ({ ok: false, reason: "stop here" }),
      signMessage: async () => ({ ok: true, signed: { signature: "c2ln", clientDataJsonBase64: "Y2Q=", authenticatorDataBase64: "YWQ=" } }),
    }));
    vi.doMock("../src/lib/auth/session", () => ({ signOut: async () => ({ ok: true }) }));
    // the link routes as the server answers them: a challenge for whoever is signed in, which only that account can use
    vi.stubGlobal("fetch", async (url: string, init?: { body?: unknown }) => {
      const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body }) as Response;
      if (url === "/api/wallet/link/start") {
        st.starts.push(st.who);
        st.challenges.set("n1", st.who);
        return json(200, { ok: true, nonce: "n1", message: "words" });
      }
      if (url === "/api/wallet/link") {
        const body = JSON.parse(String(init?.body)) as { address: string; nonce: string };
        if (st.challenges.get(body.nonce) !== st.who) return json(409, { ok: false, message: "That link request expired or was already used. Try again." });
        st.links.push({ as: st.who, address: body.address });
        return json(200, { ok: true, address: body.address });
      }
      return json(200, { ok: false, message: "Test dollars aren't available right now. Try again later." });
    });
    const { createWallet } = await import("../src/lib/services/account");
    const r = await createWallet({ country: "NG", currency: "NGN", fundingOrder: ["bills", "tax", "goals", "buffer"] });
    vi.unstubAllGlobals();
    vi.doUnmock("../src/lib/supabase/server");
    vi.doUnmock("../src/lib/wallet");
    vi.doUnmock("../src/lib/auth/session");
    // setup says it stopped because the account changed and "nothing was saved to it" ...
    expect(r.ok).toBe(false);
    // ... so no link may have been made for the account that took over
    expect(st.links.filter((l) => l.as !== "ada"), "Ada's wallet was linked to Bea's account").toEqual([]);
  });
});
