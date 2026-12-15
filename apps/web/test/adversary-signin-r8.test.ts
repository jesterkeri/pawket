// Adversary round 8 on the sign-in journey and demo accounts (spec: src/lib/demo/AGENTS.md, "After signing in" and
// "Every answer is plain English that is true for the person's situation"; setup rules in the task brief: setup must
// not store something other than what the screen says, and must not leave a person stuck on a shared browser).
// Each test quotes the rule it holds the code to.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Keypair } from "@solana/web3.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The same tiny hook harness as adversary-signin-r3.test.ts (there is no DOM here).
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
  usePathname: () => "/me",
}));
vi.mock("@/components/ui/Sheet", () => ({
  Sheet: ({ open, children }: { open: boolean; children: unknown }) => (open ? children : null),
}));

type Order = ("bills" | "tax" | "goals" | "buffer")[];
const DEFAULT_SHARES = { bills: 40, tax: 15, goals: 10, buffer: 5, spend: 30 };

// What the server keeps for the signed-in account, what the chain holds, and what this browser's LazorKit keeps connected.
const st = vi.hoisted(() => ({
  account: { address: null as string | null, profile: null as null | { country: string; currency: string; fundingOrder: string[] } },
  chain: null as null | { shares: Record<string, number>; order: string[] },
  chosenOrder: [] as string[],
  storedSetups: [] as { country: string; fundingOrder: string[] }[],
  /** the wallet LazorKit keeps connected in this browser (it survives a reload until disconnect) */
  connected: null as string | null,
  /** the wallet the person at the keyboard picks when connect has to ask for a passkey */
  theirs: "",
  makes: "",
  sends: 0,
}));

vi.mock("@/lib/services/account/actions", () => ({
  // the account a setup attempt is bound to (Codex sign-in r1): one account throughout
  accountId: async () => ({ id: "u1" }),
  loadAccount: async () => ({ ok: true, data: { address: st.account.address, profile: st.account.profile } }),
  getSessionUser: async () => ({ name: "Demo account", email: "judge-0a1b2c3d4e5f@demo.pawket.app" }),
  readChainProfile: async () => ({ ok: true, data: st.chain }),
  // CHANGED (harness, 15 Dec): setup also reads the test dollars it moves into Spend; this wallet holds none
  readSignupDollars: async () => ({ ok: true, data: { account: st.theirs, amount: 0 } }),
  storeSetup: async (i: { country: string; fundingOrder: string[] }) => {
    st.storedSetups.push(i);
    st.account.profile = { country: i.country, currency: "x", fundingOrder: i.fundingOrder };
    return { ok: true, data: st.account.profile };
  },
  storeSplit: async () => ({ ok: true, data: st.account.profile }),
  storeCountry: async () => ({ ok: true, data: { code: "NG" } }),
}));
vi.mock("@/lib/auth/session", () => ({ signOut: async () => ({ ok: true }) }));
vi.mock("@/lib/wallet", () => ({
  // a new wallet is made (or this one found) and connected here
  createWallet: async () => {
    st.connected ??= st.makes;
    return { ok: true, address: st.connected, account: Keypair.generate().publicKey.toBase58(), credentialId: "Y3JlZA==" };
  },
  // a connected wallet is returned without a prompt, exactly as LazorKit restores it; otherwise the person picks their passkey
  connectWallet: async () => {
    st.connected ??= st.theirs;
    return { ok: true, address: st.connected };
  },
  disconnectWallet: async () => {
    st.connected = null;
  },
  signMessage: async () => ({ ok: true, signed: { signature: "c2ln", clientDataJsonBase64: "Y2Q=", authenticatorDataBase64: "YWQ=" } }),
  signAndSend: async () => {
    st.sends++;
    // the program takes what the transaction carries: the first one makes the profile with the order the person chose
    st.chain ??= { shares: DEFAULT_SHARES, order: [...st.chosenOrder] };
    return { ok: true, signature: "sig" };
  },
}));

const respond = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

beforeEach(() => {
  st.account = { address: null, profile: null };
  st.chain = null;
  st.chosenOrder = [];
  st.storedSetups = [];
  st.connected = null;
  st.theirs = Keypair.generate().publicKey.toBase58();
  st.makes = st.theirs;
  st.sends = 0;
  vi.stubGlobal("fetch", async (url: string, init?: { body?: unknown }) => {
    if (url === "/api/wallet/link/start") return respond(200, { ok: true, nonce: "8a4b1c2d-0000-4000-8000-000000000001", message: "words" });
    if (url === "/api/wallet/link") {
      st.account.address = (JSON.parse(String(init?.body)) as { address: string }).address;
      return respond(200, { ok: true });
    }
    return respond(200, { ok: true, amount: "50000000", signature: "s" }); // /api/test-dollars/signup
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function reset() {
  hooks.slots = [];
  hooks.at = 0;
  hooks.effects = [];
}

/** Renders a client screen, runs its effects, waits for the mock data, and renders it again. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- used by the Me test set aside in .claude/reviews/pending
async function loaded(el: () => ReturnType<typeof createElement>): Promise<string> {
  reset();
  renderToStaticMarkup(el());
  vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
  for (const e of hooks.effects) {
    try {
      await e();
    } catch {}
  }
  await new Promise((r) => setTimeout(r, 1500));
  hooks.at = 0;
  hooks.effects = [];
  return renderToStaticMarkup(el());
}

describe("setup stores what the person chose (the setup screen asks 'How should your pockets be listed?'; SetupFlow.tsx says going back and changing the order after the wallet was made is handled)", () => {
  it("a person who goes back from a ready wallet and changes the pocket order is not silently given the old order", async () => {
    const { createWallet } = await import("../src/lib/services/account");
    const first: Order = ["bills", "tax", "goals", "buffer"];
    const changed: Order = ["buffer", "goals", "tax", "bills"];

    st.chosenOrder = first;
    expect(await createWallet({ country: "US", currency: "USD", fundingOrder: first })).toMatchObject({ ok: true });
    // control: the first choice is what was made and stored
    expect(st.storedSetups.at(-1)!.fundingOrder).toEqual(first);

    // Back to the order step, a different order, Next: SetupFlow runs setup again with the new choice
    st.chosenOrder = changed;
    const r = await createWallet({ country: "US", currency: "USD", fundingOrder: changed });

    // Either the new order is what is stored, or setup does not claim success. Storing the old one and saying "ready" is the defect.
    const stored = st.storedSetups.at(-1)!.fundingOrder;
    expect({ ok: r.ok, stored }, "setup reported success but stored the order the person changed away from").toSatisfy(
      (v: { ok: boolean; stored: string[] }) => !v.ok || v.stored.join() === changed.join(),
    );
  });
});

describe("a second person on the same browser is not stuck (AGENTS.md goal: 'setup that can leave a person stuck with no way forward (including a second person on the same browser)'; the error says 'Choose the passkey you set up with')", () => {
  it("after the passkey is refused as not this account's, choosing the passkey as the message says can work", async () => {
    const { saveSplit } = await import("../src/lib/services/account");
    // this account was set up here earlier with its own wallet ...
    const mine = Keypair.generate().publicKey.toBase58();
    st.theirs = mine;
    st.account = { address: mine, profile: { country: "US", currency: "USD", fundingOrder: ["bills", "tax", "goals", "buffer"] } };
    st.chain = { shares: DEFAULT_SHARES, order: ["bills", "tax", "goals", "buffer"] };
    // ... but another judge's wallet was left connected in this browser (they signed in over it, or their session ended)
    st.connected = Keypair.generate().publicKey.toBase58();

    const shares = { bills: 50, tax: 20, goals: 10, buffer: 5, spend: 15 };
    const attempts: boolean[] = [];
    const reasons: string[] = [];
    for (let i = 0; i < 2; i++) {
      const r = await saveSplit(shares);
      attempts.push(r.ok);
      if (!r.ok) reasons.push(r.reason);
    }
    // the person follows the message and chooses their own passkey: the second try must be able to reach it
    expect(attempts, reasons.join(" / ")).toContain(true);
  });
});

// The Me settings-rows test (country, currency, split) is set aside with the pages-read-the-account feature:
// .claude/reviews/pending/pages-read-account-adversary-signin-r8.test.ts (out of scope here, see src/lib/demo/AGENTS.md).
