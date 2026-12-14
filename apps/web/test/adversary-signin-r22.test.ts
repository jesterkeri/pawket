// Adversary round 22 on the sign-in journey. Spec: the brief's goal "saves or grants anything for an account other than
// the one it started for", and src/lib/services/account/index.ts's own rule for setup ("each step that writes for it
// checks it is still the one signed in"; storeSetup is bound to `account` and `wallet`).
// Same harness as services-account-flow.test.ts (real pockets program in LiteSVM; passkey wallet, Supabase and the
// test dollar route faked), with one addition: who is signed in can change while the passkey prompt is open.
import { Keypair, type TransactionInstruction } from "@solana/web3.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Chain } from "../../../packages/pockets-client/test/harness";

let owner = Keypair.generate();
const chain = new Chain();

const st = {
  tables: {} as Record<string, Record<string, unknown>>,
  upserts: [] as { table: string; row: Record<string, unknown> }[],
  /** the account signed in right now (what the cookies of the next request say) */
  who: "ada",
  /** runs while the passkey prompt for a transaction is open */
  duringPrompt: null as null | (() => void),
};

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: st.who } }, error: null }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "delete", "eq"]) q[m] = () => q;
      q.upsert = (row: Record<string, unknown>) => {
        st.upserts.push({ table, row });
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
  signAndSend: async (ix: TransactionInstruction[]) => {
    // the person takes their time at the passkey prompt: another sign-in in this browser can happen meanwhile
    st.duringPrompt?.();
    for (const i of ix) chain.send(i, [owner]);
    return { ok: true, signature: "sig" };
  },
}));

vi.mock("../src/lib/auth/session", () => ({ signOut: async () => ({ ok: true }) }));

import { createWallet, saveFundingOrder, saveSplit } from "../src/lib/services/account";

const profile = { country: "NG", currency: "NGN", fundingOrder: ["goals", "bills", "tax", "buffer"] } as const;
const respond = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

beforeEach(async () => {
  owner = Keypair.generate();
  chain.svm.airdrop(owner.publicKey.toBase58() as never, 5_000_000_000n as never);
  st.tables = {};
  st.upserts = [];
  st.who = "ada";
  st.duringPrompt = null;
  vi.stubGlobal("fetch", async (url: string, init?: { body?: unknown }) => {
    if (url === "/api/wallet/link/start") return respond(200, { ok: true, nonce: "8a4b1c2d-0000-4000-8000-000000000001", message: "words" });
    if (url === "/api/wallet/link") {
      st.tables.wallets = { address: (JSON.parse(String(init?.body)) as { address: string }).address };
      return respond(200, { ok: true });
    }
    return respond(200, { ok: true, amount: "50000000", signature: "s" });
  });
  // Ada is set up: her wallet linked, her pockets on chain, her settings stored
  expect(await createWallet({ ...profile, fundingOrder: [...profile.fundingOrder] })).toMatchObject({ ok: true });
  st.upserts = [];
});

describe("changing the split or the order is saved only to the account that asked (goal: 'saves ... anything for an account other than the one it started for')", () => {
  it("control: with nobody else signing in, Ada's new split is stored for Ada", async () => {
    const shares = { bills: 50, tax: 20, goals: 10, buffer: 5, spend: 15 };
    expect(await saveSplit(shares)).toEqual({ ok: true, shares });
    expect(st.upserts.map((u) => u.row.user_id)).toEqual(["ada"]);
  });

  it("another account signing in while Ada's passkey prompt is open does not get Ada's split stored on its own profile", async () => {
    st.duringPrompt = () => {
      st.who = "bea";
    };
    await saveSplit({ bills: 50, tax: 20, goals: 10, buffer: 5, spend: 15 });
    const forBea = st.upserts.filter((u) => u.row.user_id === "bea");
    expect(forBea, "Ada's split was written to Bea's profile").toEqual([]);
  });

  it("the same for Ada's new pocket order", async () => {
    st.duringPrompt = () => {
      st.who = "bea";
    };
    await saveFundingOrder(["tax", "buffer", "bills", "goals"]);
    const forBea = st.upserts.filter((u) => u.row.user_id === "bea");
    expect(forBea, "Ada's order was written to Bea's profile").toEqual([]);
  });
});

// Where a sign-in goes: src/lib/auth/entry.ts asks Supabase four times, one after another (who is signed in, the wallet,
// who is signed in again, the settings), and src/app/auth/continue/route.ts gives the request no limit of its own.
// Spec: the brief's "a request runs past its platform time limit"; every other route that waits on a service here
// declares its limit (`export const maxDuration`, 60 or 30) and keeps its calls inside it.
describe("/auth/continue ends inside the limit it declares (brief: 'a request runs past its platform time limit')", () => {
  it("when Supabase answers each of its calls only at the 10 s deadline, the redirect is not later than the route's maxDuration", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test");
    const CALL_MS = 10_000; // src/lib/supabase/deadline.ts SUPABASE_REQUEST_TIMEOUT_MS: the longest one call waits
    let calls = 0;
    const slow = <T>(v: T) => new Promise<T>((res) => setTimeout(() => res(v), CALL_MS));
    vi.doMock("../src/lib/supabase/server", () => ({
      supabaseServer: async () => ({
        auth: { getUser: () => (calls++, slow({ data: { user: { id: "ada" } }, error: null })) },
        from: () => {
          const q: Record<string, unknown> = {};
          for (const m of ["select", "eq"]) q[m] = () => q;
          q.maybeSingle = () => (calls++, slow({ data: { address: "x".repeat(40), user_id: "ada", country: "NG", currency: "NGN", funding_order: ["bills", "tax", "goals", "buffer"] }, error: null }));
          return q;
        },
      }),
    }));
    const route = await import("../src/app/auth/continue/route");
    const limit = (route as { maxDuration?: number }).maxDuration;
    let done = false;
    const p = route.GET(new Request("https://pawket-beta.vercel.app/auth/continue")).then((r) => ((done = true), r));
    let elapsed = 0;
    while (!done && elapsed < 120_000) {
      await vi.advanceTimersByTimeAsync(500);
      elapsed += 500;
    }
    await p;
    vi.useRealTimers();
    vi.doUnmock("../src/lib/supabase/server");
    expect(calls, "Supabase calls made one after another by one redirect").toBe(4);
    expect(limit ?? 0, `the route declares ${limit === undefined ? "no maxDuration" : `maxDuration ${limit}`}, yet one redirect can wait ${elapsed} ms on Supabase`).toBeGreaterThanOrEqual(elapsed / 1000);
  });
});
