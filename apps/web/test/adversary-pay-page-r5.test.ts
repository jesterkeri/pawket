// Adversary round 5 on the public pay page (20452f0). Each test states what must be true for the payer and fails on the defect.
import { Keypair, Transaction } from "@solana/web3.js";
import { payInvoice as payInvoiceInstruction } from "@pawket/pockets-client";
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

// The lowest layers are replaced (the server action file, the wallet glue, the RPC connection); the page's own
// services/pay/index.ts and PayView.tsx are the real ones.
const low = vi.hoisted(() => ({
  getPublicInvoice: vi.fn(),
  getPayLink: vi.fn(),
  buildPayment: vi.fn(),
  signAndSend: vi.fn(),
  connect: vi.fn(),
}));
vi.mock("@/lib/services/pay/actions", () => ({ getPublicInvoice: low.getPublicInvoice, getPayLink: low.getPayLink, buildPayment: low.buildPayment }));
vi.mock("@/lib/services/pay/wallets", async (orig) => ({
  ...(await orig<typeof import("@/lib/services/pay/wallets")>()),
  installedWallets: () => [{ name: "Phantom", features: {}, chains: ["solana:devnet"], accounts: [] }],
  connect: low.connect,
  signAndSend: low.signAndSend,
}));
vi.mock("@solana/web3.js", async (orig) => ({
  ...(await orig<typeof import("@solana/web3.js")>()),
  Connection: class {
    async getSignatureStatuses() { return { value: [{ err: null, confirmationStatus: "confirmed" }] }; }
    async isBlockhashValid() { return { value: true }; }
    async sendRawTransaction() { return "unused"; }
  },
}));
const sample = vi.hoisted(() => ({ getPublicInvoice: vi.fn(), mockPayInvoice: vi.fn() }));
vi.mock("@/lib/mock", async (orig) => ({ ...(await orig<typeof import("@/lib/mock")>()), ...sample }));

const { PayView, PayPanel, Receipt } = await import("../src/app/pay/[id]/PayView");
const { base58 } = await vi.importActual<typeof import("../src/lib/services/pay/wallets")>("../src/lib/services/pay/wallets");

const A = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const BLOCKHASH = "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k";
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
});

/* ------------------------------------------------------------- the amount the payer approves is the amount the page names */

describe("the amount on the page is the amount that is taken", () => {
  it("an invoice the owner raised from 25 to 30 after the page opened is not paid for 30 and receipted as 25", async () => {
    // The page opened at 25.00 (the chain's amount then). The owner then used set_invoice_amount (and edited the row), so the
    // pay API now builds a real pay_invoice instruction for 30.00 and says so in its message. The page names 25.00 above
    // Pay and says "Check that it says 25.00 USDC", and its receipt would say 25.00 reached the owner.
    const payer = Keypair.generate();
    const sponsor = Keypair.generate();
    const owner = Keypair.generate();
    const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH });
    tx.add(payInvoiceInstruction({ payer: payer.publicKey, payerToken: Keypair.generate().publicKey, profileOwner: owner.publicKey, cluster: "devnet", goalIds: [], amount: 30_000_000n, id: new Uint8Array(16) }));
    tx.partialSign(sponsor);
    const b64 = Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64");
    low.buildPayment.mockResolvedValue({ ok: true, transaction: b64, message: "Pay invoice INV-0042: 30.00 dollars, to “Ada Obi”." });
    low.connect.mockResolvedValue({ wallet: {}, account: { address: payer.publicKey.toBase58() } });
    low.signAndSend.mockResolvedValue(base58(tx.signature!));

    let paid: [string, string, string] | null = null;
    const props = { d: open, paying: false, onPaying: () => {}, onBack: () => {}, onPaid: (a: string, b: string, c: string) => void (paid = [a, b, c]) };
    const tree = () => {
      hooks.at = 0;
      return (PayPanel as (p: unknown) => ReactElement)(props);
    };
    render(createElement(PayPanel, props));
    await settle();
    await find(tree(), /^Phantom$/)!.onClick!();
    await find(tree(), /Pay 25\.00 USDC/)!.onClick!();
    await vi.runAllTimersAsync();

    // either the page refused to take 30 against a page that says 25, or what it tells the payer is the amount that moved
    const signed = low.signAndSend.mock.calls.length > 0;
    if (signed && paid) {
      const receipt = renderToStaticMarkup(createElement(Receipt, { d: open, already: false, txUrl: paid[0], paidAt: paid[1], paidWith: paid[2] }));
      expect(receipt, "30.00 USDC was taken but the receipt says 25.00").not.toContain("25.00 USDC");
    }
  });
});

/* ------------------------------------------------------------- every wait ends */

describe("a wallet that never answers does not hold the payer on 'Approve it in your wallet' for ever", () => {
  it("payWith settles once the payment's own blockhash can no longer land, even if the wallet never answered", async () => {
    // some extensions (a sleeping manifest v3 service worker, a closed popup) neither approve nor reject
    vi.resetModules();
    const { payWith } = await vi.importActual<typeof import("../src/lib/services/pay/index")>("../src/lib/services/pay/index");
    const payer = Keypair.generate();
    const tx = new Transaction({ feePayer: Keypair.generate().publicKey, recentBlockhash: BLOCKHASH });
    tx.add(payInvoiceInstruction({ payer: payer.publicKey, payerToken: Keypair.generate().publicKey, profileOwner: Keypair.generate().publicKey, cluster: "devnet", goalIds: [], amount: 25_000_000n, id: new Uint8Array(16) }));
    const sponsor = Keypair.generate();
    tx.feePayer = sponsor.publicKey;
    tx.partialSign(sponsor);
    const b64 = Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64");
    let done = false;
    low.signAndSend.mockImplementation(() => new Promise<never>(() => {}));
    const wallet = { wallet: { features: {} }, account: { address: payer.publicKey.toBase58() } } as never;
    void payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b64 }),
        sendRaw: async () => "unused",
        status: async () => null,
        // the blockhash is long past valid by now
        blockhashValid: async () => false,
        now: () => Date.now(),
        sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
    ).then(() => (done = true));
    // the page shows "Approve it in your wallet" with no Cancel for a real invoice; ten minutes later it is still there
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(done).toBe(true);
  });

  it("the connect buttons are not left disabled for ever when a wallet never answers the connect", async () => {
    low.connect.mockImplementation(() => new Promise<never>(() => {}));
    const props = { d: open, paying: false, onPaying: () => {}, onBack: () => {}, onPaid: () => {} };
    const tree = () => {
      hooks.at = 0;
      return (PayPanel as (p: unknown) => ReactElement)(props);
    };
    render(createElement(PayPanel, props));
    await settle();
    void find(tree(), /^Phantom$/)!.onClick!();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    // every wallet button is disabled while "connecting"; there is no way to try again without reloading
    expect(find(tree(), /^Phantom$/)?.disabled).not.toBe(true);
  });

  it("the page does not sit on 'Opening the invoice' for ever when the invoice read never answers", async () => {
    low.getPublicInvoice.mockImplementation(() => new Promise<never>(() => {}));
    render(createElement(PayView, { id: ID }));
    await settle();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    // a build that never answers ends (round 3); a read of the invoice has no such end
    expect(render(createElement(PayView, { id: ID }))).not.toContain("Opening the invoice");
  });
});
