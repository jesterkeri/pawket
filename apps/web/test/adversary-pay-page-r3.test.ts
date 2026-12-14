// Adversary round 3 on the public pay page (e8e04cc). Each test states what must be true for the payer and fails on the defect.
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

const ID = "0e5b9c5e-3b0e-4c53-9a5e-7d2f9c1d4b66";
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
const { viewFrom } = await import("../src/lib/services/pay/core");

const open = {
  state: "open" as const,
  from: { name: "Ada Obi", city: "", wallet: "" },
  rate: { usdcToLocal: 0, source: "CoinGecko" as const, at: "" },
  quotes: [{ token: "USDC" as const, payAmount: 25, networkFee: 0, feeSponsored: true, freelancerReceivesUsdc: 25, safety: { verdict: "safe" as const, reasons: ["The exact amount is fixed by the invoice"] }, expiresAt: "" }],
  invoice: {
    id: ID, client: { name: "Client", email: "" }, lineItems: [{ label: "Logo", qty: 1, unitPrice: 25 }], currency: "USD" as const, total: 25, totalLocal: 25, quoteUsdc: 25,
    quoteExpiresAt: "", issuedAt: "", dueDate: "2026-12-31", status: "waiting" as const, reminders: false, payLink: `/pay/${ID}`, blinkUrl: "", qrData: "",
  },
};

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
function find(node: unknown, text: RegExp): { onClick?: () => unknown; disabled?: boolean } | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, text);
      if (f) return f;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const props = node.props as { children?: unknown; onClick?: () => unknown };
  const own = [props.children].flat().filter((c) => typeof c === "string").join("");
  if (props.onClick && text.test(own)) return props;
  return find(props.children, text);
}

beforeEach(() => {
  hooks.slots = [];
  hooks.effects = [];
  vi.useFakeTimers();
  vi.clearAllMocks();
  svc.listPayerWallets.mockReturnValue(["Phantom"]);
});

const A = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const record = (over: Record<string, unknown> = {}) => ({
  state: "open" as const, id: ID, number: "INV-0042", clientName: "Halden Studio", lineItems: [{ label: "Logo", qty: 1, unitPrice: 25 }], currency: "USD" as const, total: 25, dueDate: "2026-12-20",
  issuedAt: "2026-12-06", note: null, from: { name: "Ada Okafor", city: "", wallet: "7xKpAbCdEfGhJkLmNpQrStUvWxYz1234567890abcdef" }, ...over,
});
/** The page for an open invoice: the owner's row and the pay API's info answer, through the page's own conversion. */
async function pageFor(amount: string, over: Record<string, unknown> = {}) {
  const view = viewFrom(200, { description: `Invoice INV-0042: ${amount} dollars, to Ada Okafor. You pay in dollars.` }, record(over));
  svc.getPublicInvoice.mockResolvedValue(view);
  render(createElement(PayView, { id: ID }));
  await settle();
  return render(createElement(PayView, { id: ID }));
}

/* ------------------------------------------------------------- the amount */

describe("the page shows the amount the wallet will take", () => {
  it("an invoice of 1.999999 dollars is not shown as 2.00 USDC", async () => {
    // the pay API says every digit down to the millionth ("1.999999"), and the program takes exactly that
    const html = await pageFor("1.999999", { total: 1.999999 });
    expect(html).toContain("1.999999");
  });

  it("an invoice of 0.004 dollars is not shown as 0.00 USDC (a button that says Pay 0.00 USDC)", async () => {
    const html = await pageFor("0.004", { total: 0.004 });
    expect(html).not.toContain("0.00 USDC");
    expect(html).toContain("0.004");
  });
});

/* ------------------------------------------------------------- a hostile invoice record */

describe("a hostile invoice record", () => {
  it.each(["infinity", "10000-01-01"])("a due date of %j does not crash the page", async (dueDate) => {
    // due_date is a Postgres date: 'infinity' and five-digit years are dates the owner's own row can hold
    await expect(pageFor("25.00", { dueDate })).resolves.toContain("Ada Okafor");
  });
});

/* ------------------------------------------------------------- the pay service */

const { payWith } = await vi.importActual<typeof import("../src/lib/services/pay/index")>("../src/lib/services/pay/index");
const { base58 } = await import("../src/lib/services/pay/wallets");

const BLOCKHASH = "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k";
function built() {
  const payer = Keypair.generate();
  const sponsor = Keypair.generate();
  const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH });
  tx.add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }));
  tx.partialSign(sponsor);
  const unsigned = Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64");
  return { payer, tx, unsigned, signature: base58(tx.signature!) };
}
function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

describe("a receipt only for this invoice's payment", () => {
  it("a signature the wallet returns for some other transaction is not this payment", async () => {
    const b = built();
    const other = built(); // an unrelated transaction that really is confirmed on the network
    const c = clock();
    const wallet = {
      wallet: { features: { "solana:signAndSendTransaction": { signAndSendTransaction: async () => [{ signature: other.tx.signature! }] } } },
      account: { address: b.payer.publicKey.toBase58() },
    } as never;
    const r = await payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b.unsigned }),
        sendRaw: async () => other.signature,
        // only the other transaction is on the network; this invoice's payment never landed
        status: async (s: string) => (s === other.signature ? { err: null, confirmationStatus: "finalized" } : null),
        blockhashValid: async () => true,
        ...c,
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
    );
    // "paid" with a receipt for money that did not move for this invoice
    expect(r.ok).toBe(false);
  });
});

describe("a wallet that throws something odd leaves the payer with a sentence", () => {
  // an error whose message cannot be turned into text (an object with no prototype): it must not escape the pay service
  const odd = () => Object.assign(new Error("x"), { message: Object.create(null) });

  it("payWith settles when the wallet's error cannot be read as text, instead of leaving the page on 'Approve it in your wallet'", async () => {
    const b = built();
    const c = clock();
    const wallet = {
      wallet: { features: { "solana:signAndSendTransaction": { signAndSendTransaction: async () => { throw odd(); } } } },
      account: { address: b.payer.publicKey.toBase58() },
    } as never;
    const r = await payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b.unsigned }),
        sendRaw: async () => b.signature,
        status: async () => null,
        blockhashValid: async () => true,
        ...c,
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(typeof r.reason).toBe("string");
  });
});

describe("a build that never answers ends", () => {
  it("settles with a plain sentence when the pay API call never answers", async () => {
    const b = built();
    let done = false;
    const wallet = { wallet: { features: {} }, account: { address: b.payer.publicKey.toBase58() } } as never;
    void payWith(
      () => ({
        wallet,
        build: () => new Promise<never>(() => {}),
        sendRaw: async () => b.signature,
        status: async () => null,
        blockhashValid: async () => true,
        now: () => 0,
        sleep: async () => {},
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
    ).then(() => (done = true));
    // the wallet was never even asked, yet the page says "Approve it in your wallet"; ten minutes on it is still there
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(done).toBe(true);
  });
});

/* ------------------------------------------------------------- wallets */

describe("wallet extensions", () => {
  async function service(wallets: unknown[]) {
    vi.resetModules();
    const mod = await import("../src/lib/services/pay/wallets");
    const real = await vi.importActual<typeof import("../src/lib/services/pay/index")>("../src/lib/services/pay/index");
    const win = {
      addEventListener: () => {},
      dispatchEvent: (e: Event) => {
        if (e.type === "wallet-standard:app-ready") (e as CustomEvent).detail.register(...wallets);
        return true;
      },
    } as unknown as Window;
    mod.discoverWallets(win);
    return real;
  }
  const wallet = (connect: () => Promise<unknown>) => ({
    name: "Phantom",
    chains: ["solana:devnet"],
    accounts: [],
    features: { "standard:connect": { connect }, "solana:signTransaction": {} },
  });

  it("a wallet that shares an account with no address is not 'Paying from' an address that is not there", async () => {
    // the page shows short(address) and sends the address to the pay API: undefined crashes the page's render
    const real = await service([wallet(async () => ({ accounts: [{ chains: ["solana:devnet"], features: [], publicKey: new Uint8Array(32) }] }))]);
    const r = await real.connectPayerWallet("Phantom");
    expect(r.ok && typeof r.wallet.address !== "string").toBe(false);
  });

  it("a wallet that can only share a mainnet address is told to switch to devnet, not that it shared no address", async () => {
    const real = await service([wallet(async () => ({ accounts: [{ address: A, chains: ["solana:mainnet"], features: [], publicKey: new Uint8Array(32) }] }))]);
    const r = await real.connectPayerWallet("Phantom");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/devnet/i);
  });

  it("a wallet whose connect error cannot be read as text does not leave the connect buttons stuck", async () => {
    const odd = Object.assign(new Error("x"), { message: Object.create(null) });
    const real = await service([wallet(async () => { throw odd; })]);
    await expect(real.connectPayerWallet("Phantom")).resolves.toMatchObject({ ok: false });
  });
});
