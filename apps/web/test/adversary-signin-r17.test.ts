// Adversary round 17 on the sign-in journey (spec: src/lib/demo/AGENTS.md, "Every answer is plain English that is true
// for the person's situation"; the brief's goal: "a message, label or promise that is untrue for the person's situation
// (about their money, their wallet ...)"). The real SetupFlow is driven over the real account service (setUp), the real
// pockets program (LiteSVM) and the real wallet error words; only the passkey wallet, Supabase, the test dollar and link
// routes are faked, as in services-account-flow.test.ts. The hook harness is the one of adversary-signin-r12.test.ts.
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
const pushed = vi.hoisted(() => [] as string[]);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (p: string) => pushed.push(p), replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/setup",
}));

let owner = Keypair.generate();
const chain = new Chain();
const st = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>>,
  failUpsert: null as string | null,
  sendReason: null as string | null, // null: the send lands; else the send fails with this reason and does not land
  linkStartThrows: false,
  sends: 0,
}));

vi.mock("../src/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "delete", "eq"]) q[m] = () => q;
      q.upsert = (row: Record<string, unknown>) => {
        if (st.failUpsert === table) {
          const bad = { data: null, error: { code: "XX000" } };
          const f: Record<string, unknown> = { single: async () => bad, then: (r: (v: unknown) => unknown) => Promise.resolve(bad).then(r) };
          f.select = () => f;
          return f;
        }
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
    st.sends++;
    if (st.sendReason) return { ok: false, reason: st.sendReason };
    for (const i of ix) chain.send(i, [owner]);
    return { ok: true, signature: "sig" };
  },
}));
vi.mock("../src/lib/auth/session", () => ({ signOut: async () => ({ ok: true }) }));
// the real account service, except the hook that reads the session in a browser (setup's own hooks are counted below)
vi.mock("@/lib/services/account", async (orig) => ({ ...(await orig<typeof import("../src/lib/services/account")>()), useSessionUser: () => null }));

const respond = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

beforeEach(() => {
  owner = Keypair.generate();
  chain.svm.airdrop(owner.publicKey.toBase58() as never, 5_000_000_000n as never);
  st.tables = {};
  st.failUpsert = null;
  st.sendReason = null;
  st.linkStartThrows = false;
  st.sends = 0;
  vi.stubGlobal("fetch", async (url: string, init?: { body?: unknown }) => {
    if (url === "/api/wallet/link/start") {
      if (st.linkStartThrows) throw new Error("offline");
      return respond(200, { ok: true, nonce: "8a4b1c2d-0000-4000-8000-000000000001", message: "words" });
    }
    if (url === "/api/wallet/link") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      st.tables.wallets = { address: body.address };
      return respond(200, { ok: true, address: body.address });
    }
    expect(url).toBe("/api/test-dollars/signup");
    return respond(200, { ok: true, amount: "50000000", signature: "s" });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  pushed.length = 0;
  hooks.slots.length = 0; // each test starts a new SetupFlow
});

/** SetupFlow's own hooks are its first five useState slots; what a step's child components keep is thrown away. */
const OWN_SLOTS = 5;
type Node = { type?: { name?: string } | string; props?: Record<string, unknown> };
function render(Flow: () => unknown): unknown {
  hooks.at = 0;
  hooks.slots.length = Math.min(hooks.slots.length, OWN_SLOTS);
  hooks.effects = [];
  return Flow();
}
function find(node: unknown, pred: (n: Node) => boolean): Node | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, pred);
      if (f) return f;
    }
    return null;
  }
  if (!node || typeof node !== "object") return null;
  const n = node as Node;
  if (n.props && pred(n)) return n;
  return n.props ? find(n.props.children, pred) : null;
}
const named = (name: string) => (n: Node) => typeof n.type === "function" && n.type.name === name;
const button = (label: string) => (n: Node) => typeof n.props?.onClick === "function" && JSON.stringify(n.props.children ?? "").includes(label);
const tick = () => new Promise((r) => setTimeout(r, 150));

/** A person in Nigeria accepts the default order and presses Next to the wallet step; what the wallet step then says. */
async function wholeSetupScreen(): Promise<string> {
  const { SetupFlow } = await import("../src/app/setup/SetupFlow");
  const { COUNTRIES } = await import("../src/lib/mock");
  const Flow = SetupFlow as unknown as () => unknown;
  vi.stubGlobal("window", { location: { hash: "" }, matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} });
  const click = (label: string) => {
    const b = find(render(Flow), button(label));
    expect(b, `a "${label}" button`).not.toBeNull();
    return (b!.props!.onClick as () => unknown)();
  };
  (find(render(Flow), named("Overview"))!.props!.onStart as () => void)();
  (find(render(Flow), named("CountryContent"))!.props!.onChange as (c: unknown) => void)(COUNTRIES.find((c) => c.code === "NG")!);
  click("Next");
  click("Next");
  await tick();
  hooks.at = 0;
  hooks.slots.length = OWN_SLOTS;
  return renderToStaticMarkup(createElement(SetupFlow)).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
}

describe("what the wallet step says when setup stops is true for the person's money and wallet (AGENTS.md: 'Every answer is plain English that is true for the person's situation'; goal: 'a message, label or promise that is untrue ... about their money, their wallet')", () => {
  it("setup that stops after the pockets were made on the network, and their deposit paid from the wallet, does not promise 'Nothing was charged'", async () => {
    // the chain step succeeds (the wallet pays the pockets' deposit), then storing the settings fails
    st.failUpsert = "profiles";
    const screen = await wholeSetupScreen();
    // control: this is the failed screen, and the pockets really were made on the network by the wallet
    // CHANGED with the fix: the note is the reason alone now, so the failed screen is told by its Try again button
    expect(screen).toContain("Try again");
    expect(st.sends, "the pockets profile was sent from the wallet").toBe(1);
    const { profilePda } = await import("@pawket/pockets-client");
    expect(chain.data(profilePda(owner.publicKey)[0]), "the pockets profile exists on the network").toBeTruthy();
    // the promise is untrue: the wallet paid for the pockets
    expect(screen).not.toContain("Nothing was charged");
  });

  it("setup that cannot tell whether the pockets were made (the network is still checking) does not also promise 'Nothing was charged'", async () => {
    // the real words of the real wallet error for a send whose outcome is not known yet
    const core = await import("@lazorkit/wallet/core");
    const { explain } = await import("../src/lib/wallet/errors");
    st.sendReason = explain(core, new core.TransactionOutcomeUnknownError("timed out", "sig"));
    const screen = await wholeSetupScreen();
    expect(screen, "control: the wallet's own words are on the screen").toContain("still checking whether that went through");
    // 'still checking whether that went through' and 'Nothing was charged' cannot both be true
    expect(screen).not.toContain("Nothing was charged");
  });

  it("a wallet that was made and shown as ready is not also announced as one that could not be set up", async () => {
    st.linkStartThrows = true; // the wallet exists; only the link to the account could not be reached
    const screen = await wholeSetupScreen();
    // control: the real service's own sentence is on the screen
    expect(screen).toContain("Your wallet is ready, but we couldn't link it to your account");
    expect(screen, "'We couldn’t set up your wallet. Your wallet is ready'").not.toContain("We couldn’t set up your wallet. Your wallet is ready");
  });
});
