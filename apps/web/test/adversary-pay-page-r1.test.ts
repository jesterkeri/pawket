// Adversary round 1 on the public pay page (a70809c). Each test states what must be true for the payer and fails on the defect.
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
    useId: () => "id",
  };
});
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const svc = vi.hoisted(() => ({
  getPublicInvoice: vi.fn(),
  getPayLink: vi.fn(),
  listPayerWallets: vi.fn(() => ["Phantom"]),
  connectPayerWallet: vi.fn(),
  disconnectPayerWallet: vi.fn(),
  requestTestDollars: vi.fn(),
  payInvoice: vi.fn(),
}));
vi.mock("@/lib/services/pay", () => svc);
const sample = vi.hoisted(() => ({ getPublicInvoice: vi.fn(), mockPayInvoice: vi.fn() }));
vi.mock("@/lib/mock", async (orig) => ({ ...(await orig<typeof import("@/lib/mock")>()), ...sample }));

const { PayView } = await import("../src/app/pay/[id]/PayView");

const ID = "0e5b9c5e-3b0e-4c53-9a5e-7d2f9c1d4b66";

const render = (el: ReactElement) => {
  hooks.at = 0;
  return renderToStaticMarkup(el);
};
const settle = async () => {
  const run = hooks.effects.splice(0);
  run.forEach((fn) => {
    try {
      fn();
    } catch {
      /* a drawing component's effect needs a real window */
    }
  });
  await vi.runAllTimersAsync();
};
/** Opens the page for `id` and returns what the payer sees once the invoice has loaded. */
async function open(id: string): Promise<string> {
  render(createElement(PayView, { id }));
  await settle();
  return render(createElement(PayView, { id }));
}

beforeEach(() => {
  hooks.slots = [];
  hooks.effects = [];
  vi.useFakeTimers();
  vi.clearAllMocks();
  svc.listPayerWallets.mockReturnValue(["Phantom"]);
});

describe("a sample invoice number is a preview, and the payer is told so", () => {
  it("/pay/INV-0013 says on the page that it is a sample, before anything is 'paid'", async () => {
    // Real data for the sample path: the mock's own sample invoice 'INV-0013' shape, open.
    const { getPublicInvoice: realSample } = await vi.importActual<typeof import("@/lib/mock")>("@/lib/mock");
    const p = realSample("INV-0013", {});
    await vi.runAllTimersAsync();
    const view = await p;
    sample.getPublicInvoice.mockResolvedValue(view);
    const html = await open("INV-0013");
    // The page shows an invoice from "Ada Okafor, Lagos" with stand-in wallets and a pretend payment. A client who
    // lands here from a mistyped or old link would "pay" and be shown a receipt for money that never moved.
    expect(html).toMatch(/Ada Okafor/);
    expect(html).toMatch(/sample|preview|demo|example/i);
  });
});

/* ------------------------------------------------------------- the pay service */

const { payWith } = await vi.importActual<typeof import("../src/lib/services/pay/index")>("../src/lib/services/pay/index");
const { base58 } = await import("../src/lib/services/pay/wallets");

describe("a send that threw may still have landed", () => {
  it("does not tell the payer 'nothing was sent' when the signed transaction is confirmed on the network", async () => {
    const payer = Keypair.generate();
    const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" });
    tx.add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }));
    tx.sign(payer);
    const signed = tx.serialize();
    const signature = base58(tx.signature!);
    const wallet = {
      wallet: { features: { "solana:signTransaction": { signTransaction: async () => [{ signedTransaction: signed }] } } },
      account: { address: payer.publicKey.toBase58() },
    } as never;
    const unsigned = Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64");
    const looked: string[] = [];
    const r = await payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: unsigned }),
        // The node took the transaction, but the HTTP answer was lost (a timeout): sendRaw throws, the transaction lands.
        sendRaw: async () => {
          throw new Error("fetch failed: timeout");
        },
        status: async (s: string) => {
          looked.push(s);
          return s === signature ? { err: null, confirmationStatus: "confirmed" } : null;
        },
        blockhashValid: async () => true,
        sleep: async () => {},
        now: () => 0,
        waitMs: 1,
        pollMs: 1,
      }),
      ID,
      "USDC",
    );
    // Either it follows the signature and reports what the network says, or it at least does not claim nothing was sent.
    if (!r.ok) expect(r.reason).not.toMatch(/nothing was sent/i);
    expect(looked).toContain(signature);
  });
});

describe("one broken wallet extension does not hide the working ones", () => {
  it("lists the good wallet even when another extension registers a wallet with no features", async () => {
    vi.resetModules();
    const wallets = await import("../src/lib/services/pay/wallets");
    const good = {
      name: "Good",
      chains: ["solana:devnet"],
      accounts: [],
      features: { "standard:connect": { connect: async () => ({ accounts: [] }) }, "solana:signTransaction": {} },
    };
    const broken = { name: "Broken", chains: undefined, accounts: [], features: undefined };
    const listeners: Record<string, ((e: Event) => void)[]> = {};
    const win = {
      addEventListener: (t: string, f: (e: Event) => void) => void (listeners[t] = [...(listeners[t] ?? []), f]),
      // an extension answers the app-ready event by registering its wallets
      dispatchEvent: (e: Event) => {
        if (e.type === "wallet-standard:app-ready") (e as CustomEvent).detail.register(broken, good);
        return true;
      },
    } as unknown as Window;
    wallets.discoverWallets(win);
    let names: string[] = [];
    expect(() => (names = wallets.installedWallets().map((w) => w.name))).not.toThrow();
    expect(names).toEqual(["Good"]);
  });
});
