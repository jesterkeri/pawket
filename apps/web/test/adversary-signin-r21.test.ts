// Adversary round 21 on the sign-in journey. Spec: src/lib/demo/AGENTS.md ("Every answer is plain English that is true
// for the person's situation"), src/lib/services/account/messages.ts (ACCOUNT_CHANGED is the answer for "the account
// you're signed in to changed ... so nothing was saved to it"), and the brief's goals: a message untrue for the person's
// situation, and setup that "saves or grants anything for an account other than the one it started for".
// Same harness as adversary-signin-r20.test.ts: the auth service and the passkey wallet are fakes, there is no network.
import { afterEach, describe, expect, it, vi } from "vitest";

const WALLET = "11111111111111111111111111111111";
const ACCOUNT = "SysvarC1ock11111111111111111111111111111111";
const ORDER = ["bills", "tax", "goals", "buffer"] as const;

/** Supabase's own shape for "no session" (auth-js AuthSessionMissingError, status 400). */
const NO_SESSION = Object.assign(new Error("Auth session missing!"), { name: "AuthSessionMissingError", status: 400 });

type Harness = { signedInAs: (call: number) => string | null; fetches: { url: string; as: string | null; body: string }[] };

/** Runs setup (src/lib/services/account createWallet) with `signedInAs(n)` answering the n-th check of who is signed in. */
async function runSetup(h: Harness, route: (url: string, as: string | null, body: Record<string, unknown>) => { status: number; body: unknown }) {
  vi.resetModules();
  let calls = 0;
  // who is signed in right now: the answer the next check would give (a fetch from the browser carries those cookies)
  const now = () => h.signedInAs(calls + 1);
  vi.doMock("../src/lib/supabase/server", () => ({
    supabaseServer: async () => ({
      auth: {
        getUser: async () => {
          const who = h.signedInAs(++calls);
          return who ? { data: { user: { id: who } }, error: null } : { data: { user: null }, error: NO_SESSION };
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
  vi.doMock("../src/lib/wallet", () => ({
    createWallet: async () => ({ ok: true, address: WALLET, account: ACCOUNT, credentialId: "Y3JlZA==" }),
    connectWallet: async () => ({ ok: false, reason: "x" }),
    disconnectWallet: async () => {},
    signAndSend: async () => ({ ok: false, reason: "stop here" }),
    signMessage: async () => ({ ok: true, signed: { signature: "c2ln", clientDataJsonBase64: "Y2Q=", authenticatorDataBase64: "YWQ=" } }),
  }));
  vi.doMock("../src/lib/auth/session", () => ({ signOut: async () => ({ ok: true }) }));
  vi.stubGlobal("fetch", async (url: string, init?: { body?: unknown; headers?: unknown }) => {
    // who the server sees is whoever is signed in at the moment the request arrives (the cookies the browser sends now)
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    h.fetches.push({ url, as: now(), body: JSON.stringify({ body, headers: init?.headers ?? null }) });
    // a request that names the account it is for (in its body or headers) is refused by the server when another is signed in
    // (as the link routes do); one that names nobody is served for whoever is signed in
    const named = /"ada"/.test(h.fetches.at(-1)!.body) ? "ada" : null;
    if (named && named !== now()) return { ok: false, status: 409, json: async () => ({ ok: false, message: "wrong account" }) } as Response;
    const a = route(url, now(), body);
    return { ok: a.status < 300, status: a.status, json: async () => a.body } as Response;
  });
  const { createWallet } = await import("../src/lib/services/account");
  return createWallet({ country: "NG", currency: "NGN", fundingOrder: [...ORDER] });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("../src/lib/supabase/server");
  vi.doUnmock("../src/lib/wallet");
  vi.doUnmock("../src/lib/auth/session");
});

const linkRoutes = (url: string): { status: number; body: unknown } | null => {
  if (url === "/api/wallet/link/start") return { status: 200, body: { ok: true, nonce: "n1", message: "words" } };
  if (url === "/api/wallet/link") return { status: 200, body: { ok: true, address: WALLET } };
  return null;
};

describe("setup says what happened when the person's session ends while it runs (AGENTS.md: 'Every answer is plain English that is true for the person's situation')", () => {
  it("control: the person is signed out before setup begins and is told they are signed out", async () => {
    const h: Harness = { signedInAs: () => null, fetches: [] };
    const r = await runSetup(h, () => ({ status: 500, body: {} }));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/signed out/i);
  });

  it("a person who signs out in another tab while the passkey prompt is open is not told the account they are signed in to changed", async () => {
    // checks of who is signed in, in order: setup's start (1), the wallet read for the link (2, 3), the check just before
    // the link request (4). The other tab signed this person out before the fourth: nobody is signed in.
    const h: Harness = { signedInAs: (n) => (n < 4 ? "ada" : null), fetches: [] };
    const r = await runSetup(h, (url) => linkRoutes(url) ?? { status: 500, body: {} });
    expect(r.ok).toBe(false);
    // nobody is signed in, so there is no "account you're signed in to" that changed: the true answer is that they are signed out
    expect(!r.ok && r.reason).not.toMatch(/changed/i);
    expect(!r.ok && r.reason).toMatch(/signed out/i);
  });
});

describe("setup asks for test dollars only for the account it started for (goal: 'grants anything for an account other than the one it started for')", () => {
  it("an account change just after setup's last check does not make the sign-up test dollar request for the account that took over", async () => {
    // Ada's setup passes every check (the fifth is the one after the link). Another tab signs Bea in right after it,
    // before the browser sends the sign-up request (it carries no account of its own: the server reads whoever's cookie it gets).
    const h: Harness = { signedInAs: (n) => (n <= 5 ? "ada" : "bea"), fetches: [] };
    const grants: string[] = [];
    const r = await runSetup(h, (url, as) => {
      const link = linkRoutes(url);
      if (link) return link;
      if (url === "/api/test-dollars/signup") {
        // the route grants to the vault linked to whoever is signed in when it is asked
        if (as) grants.push(as);
        return { status: 503, body: { ok: false, message: "We couldn't send your test dollars just now. Try again in a moment." } };
      }
      return { status: 500, body: {} };
    });
    expect(r.ok).toBe(false);
    // today the sign-up request is a fetch with no body and no account named, so Bea's account is asked to grant for Ada's setup
    expect(grants, "setup for Ada requested Bea's sign-up test dollars").not.toContain("bea");
  });
});
