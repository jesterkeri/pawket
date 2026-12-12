// Adversary round 10 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in" and
// "Every answer is plain English that is true for the person's situation"; the brief's goal: "setup that can leave a
// person stuck with no way forward (including a later person on the same browser)").
//
// Test 1 renders the real SetupFlow (the same tiny hook harness as adversary-signin-r7.test.ts; there is no DOM here).
// Test 2 runs the real setup service over the real pockets program (LiteSVM, as services-account-flow.test.ts does),
// with a wallet that has no SOL of its own, as a wallet made a moment ago has until the sign-up grant sends its
// deposit (src/lib/services/account/index.ts: "the sign-up grant brings the devnet SOL the wallet pays the profile's
// account deposit with (the wallet's relayer pays only the fee)").
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Keypair, type TransactionInstruction } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chain } from "../../../packages/pockets-client/test/harness";

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, effects: [] as (() => unknown)[] }));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  return {
    ...real,
    useState: (init: unknown) => {
      const i = hooks.at++;
      if (!(i in hooks.slots)) hooks.slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
      return [hooks.slots[i], (v: unknown) => { hooks.slots[i] = typeof v === "function" ? (v as (x: unknown) => unknown)(hooks.slots[i]) : v; }];
    },
    useEffect: (fn: () => unknown) => { hooks.effects.push(fn); },
    useCallback: (fn: unknown) => fn,
    useRef: (init: unknown) => {
      const i = hooks.at++;
      if (!(i in hooks.slots)) hooks.slots[i] = { current: init };
      return hooks.slots[i];
    },
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/setup",
}));

// What the account server keeps, and the wallet this browser has, for test 2.
let owner = Keypair.generate();
const chain = new Chain();
const st = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>>,
  dollars: { status: 200, body: { ok: true } } as { status: number; body: unknown },
  sendFailures: [] as string[],
}));

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "delete", "eq"]) q[m] = () => q;
      q.upsert = (row: Record<string, unknown>) => {
        st.tables[table] = { ...st.tables[table], ...row };
        return q;
      };
      q.maybeSingle = async () => ({ data: st.tables[table] ?? null, error: null });
      q.single = async () => ({ data: st.tables[table], error: null });
      q.then = (r: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(r);
      return q;
    },
  }),
}));

vi.mock("@solana/web3.js", async (orig) => {
  const real = await orig<typeof import("@solana/web3.js")>();
  class Connection {
    async getAccountInfo(k: import("@solana/web3.js").PublicKey) {
      const d = chain.data(k);
      return d ? { data: Buffer.from(d), lamports: 1, owner: real.SystemProgram.programId, executable: false } : null;
    }
  }
  return { ...real, Connection };
});

vi.mock("../src/lib/wallet", () => ({
  createWallet: async () => ({ ok: true, address: owner.publicKey.toBase58(), account: "WaLLetAccount1111111111111111111111111111111", credentialId: "Y3JlZGVudGlhbA==" }),
  disconnectWallet: async () => {},
  signMessage: async () => ({ ok: true, signed: { signature: "c2ln", clientDataJsonBase64: "Y2Q=", authenticatorDataBase64: "YWQ=" } }),
  connectWallet: async () => ({ ok: true, address: owner.publicKey.toBase58() }),
  // the real pockets program decides: a wallet without SOL of its own cannot pay for the profile account
  signAndSend: async (ix: TransactionInstruction[]) => {
    for (const i of ix) {
      const r = chain.trySend(i, [owner]);
      if (r.error) {
        st.sendFailures.push(r.error);
        return { ok: false, reason: "The wallet could not send that." };
      }
    }
    return { ok: true, signature: "sig" };
  },
}));
vi.mock("../src/lib/auth/session", () => ({ signOut: async () => ({ ok: true }) }));

const respond = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

beforeEach(() => {
  owner = Keypair.generate(); // never airdropped: a wallet made a moment ago holds no SOL
  st.tables = {};
  st.sendFailures = [];
  hooks.slots = [];
  hooks.at = 0;
  hooks.effects = [];
  vi.stubGlobal("fetch", async (url: string, init?: { body?: unknown }) => {
    if (url === "/api/wallet/link/start") return respond(200, { ok: true, nonce: "8a4b1c2d-0000-4000-8000-000000000001", message: "words" });
    if (url === "/api/wallet/link") {
      st.tables.wallets = { address: (JSON.parse(String(init?.body)) as { address: string }).address };
      return respond(200, { ok: true });
    }
    return respond(st.dollars.status, st.dollars.body); // /api/test-dollars/signup
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a person in setup is not left with no way out (brief goal: 'setup that can leave a person stuck with no way forward (including a later person on the same browser)')", () => {
  it("setup offers a way to sign out, for the next judge who is sent here by another judge's unfinished account", async () => {
    // Judge A signs in and leaves in the middle of setup, without signing out. Judge B opens the site: the root goes to
    // /auth/continue, which sends A's account (no wallet, no profile) to /setup. Every nav item of setup is locked
    // (Sidebar locked: "Finish setup to open"), and the only way to the Me page's sign out is its locked link.
    vi.doMock("@/lib/services/account", () => ({
      useSessionUser: () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }),
      signOut: async () => {},
      createWallet: async () => ({ ok: false, reason: "unused" }),
    }));
    vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
    const { SetupFlow } = await import("../src/app/setup/SetupFlow");
    const html = renderToStaticMarkup(createElement(SetupFlow));
    expect(html, "the first setup screen").toContain("Set up Pawket");
    expect(html, "setup has no sign out, so a person who is not this account's owner has no way out from the screen").toMatch(/sign out|sign in as someone else|not you\?/i);
    vi.doUnmock("@/lib/services/account");
    vi.resetModules();
  });
});

describe("setup tells the truth when the test dollars refuse (AGENTS.md: 'Every answer is plain English that is true for the person's situation')", () => {
  it("a new wallet that the day's sign-up limit gave no deposit is not sent on to a profile it cannot pay for without saying why", async () => {
    vi.doUnmock("@/lib/services/account");
    vi.resetModules();
    const { MESSAGES } = await import("../src/lib/testdollars/messages");
    const { createWallet } = await import("../src/lib/services/account");
    // the 300-a-day sign-up cap is reached (a hackathon day): the route refuses, and gives no dollars and no deposit SOL
    st.dollars = { status: 409, body: { ok: false, message: MESSAGES.signupCap(7200) } };
    const r = await createWallet({ country: "NG", currency: "NGN", fundingOrder: ["bills", "tax", "goals", "buffer"] });

    // control: the pockets program really did refuse the profile for lack of SOL, so setup cannot have finished
    expect(r.ok, `setup answered ${JSON.stringify(r)}`).toBe(false);
    expect(st.sendFailures.join("\n"), "the profile send reached the program and was refused for lack of SOL").toMatch(/insufficient|AccountNotFound|0x1\b/i);
    // the person must be told what is true: today's test dollar limit is why the wallet has nothing to open pockets with
    const reason = !r.ok ? r.reason : "";
    expect(reason, `the person was told only: "${reason}"`).toMatch(/test dollar|limit/i);
  });
});
