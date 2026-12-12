// Adversary round 9 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in",
// and the brief's goal: setup must not leave a person stuck with no way forward, including a second person on the
// same browser, and signing out must not leave a wallet or its passkey list usable by or blocking the next person).
//
// These tests run the REAL LazorKit client (node_modules/@lazorkit/wallet 4.0.0-next.1, embedded mode) through
// src/lib/wallet, with a fake browser around it: a localStorage and a navigator.credentials that behave as the
// WebAuthn spec says (create() refuses with InvalidStateError when excludeCredentials names a credential the
// authenticator already holds).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RP = "pawket-r9.example";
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

// Judge A's passkey credential id, as the SDK keeps it in its ":known" list (base64url, 32 bytes). Its key and value
// format are what the SDK's own Ha() writes after it makes a passkey (dist/chunks/shared-Ce7m0xOS.js).
const A_CREDENTIAL = new Uint8Array(32).map((_, i) => i + 1);
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

vi.mock("@lazorkit/wallet/core", async (orig) => {
  const real = await orig<typeof import("@lazorkit/wallet/core")>();
  // the SDK's built-in sheets need a DOM; the wallet code under test never looks inside them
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
vi.mock("@/lib/auth/session", () => ({ signOut: async () => ({ ok: true }) }));

type CreateOptions = { publicKey: { excludeCredentials: { id: ArrayBuffer | Uint8Array }[] } };
const created: CreateOptions[] = [];

/** A device that holds judge A's passkey for this site, with WebAuthn's exclude rule. */
function deviceHoldingA() {
  const dom = (name: string) => Object.assign(new Error(name), { name });
  return {
    credentials: {
      // nobody picks a passkey from the list (it is judge B, who has none here): "no passkey came back"
      get: async () => {
        throw dom("NotAllowedError");
      },
      create: async (o: CreateOptions) => {
        created.push(o);
        const names = o.publicKey.excludeCredentials.map((c) => Buffer.from(c.id as Uint8Array).toString("base64url"));
        if (names.includes(b64url(A_CREDENTIAL))) throw dom("InvalidStateError");
        // B's authenticator would make the passkey here; this test only looks at what was asked, so end the attempt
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
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a second judge on the same device can make a passkey after the first signed out (AGENTS.md goal: 'setup that can leave a person stuck with no way forward (including a second person on the same browser)'; 'a wallet left usable by the next person')", () => {
  it("signing out forgets the passkeys this browser remembers, so the next person's new passkey is not refused for holding the first judge's", async () => {
    // judge A made a passkey here earlier: the SDK remembers its id to keep any later create() from duplicating it
    store.set(`lazorkit:embedded:${RP}:known`, JSON.stringify([b64url(A_CREDENTIAL)]));

    const { signOut } = await import("../src/lib/services/account");
    await signOut(); // judge A signs out through Pawket

    // judge B signs in and sets up: the wallet step asks for a new passkey ("create")
    const { createWallet } = await import("../src/lib/wallet");
    const r = await createWallet();

    expect(created, "the SDK asked the device to make a passkey for B").toHaveLength(1);
    const excluded = created[0]!.publicKey.excludeCredentials.map((c) => Buffer.from(c.id as Uint8Array).toString("base64url"));
    // the device refuses to create when A's credential is excluded and held, which is all a person on a shared
    // laptop would ever see: nothing in Pawket can make B's wallet there
    expect(excluded, `B's wallet attempt answered: ${JSON.stringify(r)}`).not.toContain(b64url(A_CREDENTIAL));
  });
});

