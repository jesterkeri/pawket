// Adversary round 11 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in"; the
// brief's goal: "setup that can leave a person stuck with no way forward or no true reason (including a later person on
// the same browser)", with judges who leave "with or without signing out").
//
// The same real LazorKit client and fake WebAuthn device as adversary-signin-r9.test.ts (a device that holds judge A's
// passkey and refuses create() with InvalidStateError when excludeCredentials names it).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RP = "pawket-r11.example";
const store = new Map<string, string>();
const ls = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};
const A_CREDENTIAL = new Uint8Array(32).map((_, i) => i + 1);
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

vi.mock("@lazorkit/wallet/core", async (orig) => {
  const real = await orig<typeof import("@lazorkit/wallet/core")>();
  const quiet = () => ({ progress() {}, chooseWallet: async () => null, reviewTransaction: async () => true, close() {} });
  return { ...real, builtinEmbeddedUi: quiet };
});
vi.mock("@/lib/services/account/actions", () => ({
  // the account a setup attempt is bound to (Codex sign-in r1): one account throughout
  accountId: async () => ({ id: "u1" }),
  loadAccount: async () => ({ ok: true, data: { address: null, profile: null } }),
  getSessionUser: async () => null,
  readChainProfile: async () => ({ ok: true, data: null }),
  storeSetup: async () => ({ ok: false, reason: "unused" }),
  storeSplit: async () => ({ ok: false, reason: "unused" }),
  storeCountry: async () => ({ ok: false, reason: "unused" }),
}));
vi.mock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: { signInWithPassword: async () => ({ error: null }) } }) }));

type CreateOptions = { publicKey: { excludeCredentials: { id: ArrayBuffer | Uint8Array }[] } };
const created: CreateOptions[] = [];
function deviceHoldingA() {
  const dom = (name: string) => Object.assign(new Error(name), { name });
  return {
    credentials: {
      get: async () => { throw dom("NotAllowedError"); },
      create: async (o: CreateOptions) => {
        created.push(o);
        const names = o.publicKey.excludeCredentials.map((c) => Buffer.from(c.id as Uint8Array).toString("base64url"));
        if (names.includes(b64url(A_CREDENTIAL))) throw dom("InvalidStateError");
        throw new Error("stop after the first create");
      },
    },
  };
}

beforeEach(() => {
  store.clear();
  created.length = 0;
  vi.resetModules();
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, location: { origin: `https://${RP}`, hostname: RP }, localStorage: ls });
  vi.stubGlobal("localStorage", ls);
  vi.stubGlobal("navigator", deviceHoldingA());
  vi.stubGlobal("PublicKeyCredential", class {});
  process.env.NEXT_PUBLIC_WALLET_RP_ID = RP;
});
afterEach(() => vi.unstubAllGlobals());


describe("a second judge who signs in on a browser the first never signed out of can make a passkey (AGENTS.md: 'setup that can leave a person stuck with no way forward or no true reason')", () => {
  it("after the device refuses the new passkey because it holds the first judge's, trying again does not ask the same refused question", async () => {
    // judge A made a passkey here, then closed the tab without signing out: the SDK still remembers its credential id
    store.set(`lazorkit:embedded:${RP}:known`, JSON.stringify([b64url(A_CREDENTIAL)]));
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key-for-test";

    // judge B signs in (the real password sign-in) and sets up
    const { signInWithPassword } = await import("../src/lib/auth/session");
    expect((await signInWithPassword("judge-b@demo.pawket.app", "pw")).ok).toBe(true);
    const { createWallet } = await import("../src/lib/services/account");
    const profile = { country: "US" as const, currency: "USD" as const, fundingOrder: ["bills", "tax", "goals", "buffer"] as ("bills" | "tax" | "goals" | "buffer")[] };
    const first = await createWallet(profile);
    const retry = await createWallet(profile); // "Try again"

    expect(created.length, "the SDK asked the device twice").toBe(2);
    const excluded = (i: number) => created[i]!.publicKey.excludeCredentials.map((c) => Buffer.from(c.id as Uint8Array).toString("base64url"));
    // the device refuses every create() that excludes A's credential, so a retry that excludes it again can never work
    expect(excluded(1), `first answer: ${JSON.stringify(first)}; retry answer: ${JSON.stringify(retry)}`).not.toContain(b64url(A_CREDENTIAL));
    // ADDED (r11 fix): the first answer says what happened, not "You closed the passkey prompt"
    const { KNOWN_PASSKEY } = await import("../src/lib/wallet");
    expect(first).toEqual({ ok: false, reason: KNOWN_PASSKEY });
  });
});
