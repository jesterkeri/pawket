// The public pay page, wired (14 Dec): a real invoice link opens the real invoice and pays it through the pay service
// with the payer's own wallet; only sample invoices (INV-...) use sample data; the page offers USDC on Solana only.
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A tiny hook harness (there is no DOM here): state lives in slots by call order, effects are collected and run by hand.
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

const ID = "0e5b9c5e-3b0e-4c53-9a5e-7d2f9c1d4b66";
const svc = vi.hoisted(() => ({
  getPublicInvoice: vi.fn(),
  getPayLink: vi.fn(),
  listPayerWallets: vi.fn(() => ["Phantom"]),
  connectPayerWallet: vi.fn(async () => ({ ok: true, wallet: { name: "Phantom", address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", evm: false } })),
  disconnectPayerWallet: vi.fn(),
  requestTestDollars: vi.fn(async () => ({ ok: true })),
  payInvoice: vi.fn(async () => ({ ok: true, txUrl: "https://explorer.solana.com/tx/sig?cluster=devnet", paidAt: "2026-12-14T10:00:00.000Z" })),
}));
vi.mock("@/lib/services/pay", () => svc);
const sample = vi.hoisted(() => ({ getPublicInvoice: vi.fn(), mockPayInvoice: vi.fn() }));
vi.mock("@/lib/mock", async (orig) => ({ ...(await orig<typeof import("@/lib/mock")>()), ...sample }));

const { PayView, PayPanel } = await import("../src/app/pay/[id]/PayView");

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
  // only the page's own effects matter here; a drawing component's effect needs a real window and is skipped
  run.forEach((fn) => {
    try {
      fn();
    } catch {
      /* no window */
    }
  });
  await vi.runAllTimersAsync();
};
/** The props of the first element in `node`'s tree whose children text matches. */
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
  svc.getPublicInvoice.mockResolvedValue(open);
  svc.listPayerWallets.mockReturnValue(["Phantom"]);
  svc.getPayLink.mockResolvedValue({ state: "missing", handle: "ada", from: { name: "", city: "", wallet: "" }, rate: open.rate });
});

describe("routing", () => {
  it("a real invoice link opens the real invoice, never the sample", async () => {
    render(createElement(PayView, { id: ID }));
    await settle();
    expect(svc.getPublicInvoice).toHaveBeenCalledWith(ID);
    expect(sample.getPublicInvoice).not.toHaveBeenCalled();
    const html = render(createElement(PayView, { id: ID }));
    expect(html).toContain("Ada Obi");
    expect(html).not.toContain("Ada Obi, ");
  });

  it("a sample invoice number opens the preview on sample data", async () => {
    sample.getPublicInvoice.mockResolvedValue(open);
    render(createElement(PayView, { id: "INV-0013" }));
    await settle();
    expect(sample.getPublicInvoice).toHaveBeenCalled();
    expect(svc.getPublicInvoice).not.toHaveBeenCalled();
  });

  it("anything else is a permanent pay link, read from the service", async () => {
    render(createElement(PayView, { id: "ada" }));
    await settle();
    expect(svc.getPayLink).toHaveBeenCalledWith("ada");
    expect(render(createElement(PayView, { id: "ada" }))).toContain("This pay link doesn’t work");
  });

  it("a failed read says so instead of loading for ever", async () => {
    svc.getPublicInvoice.mockRejectedValue(new Error("offline"));
    render(createElement(PayView, { id: ID }));
    await settle();
    expect(render(createElement(PayView, { id: ID }))).toContain("couldn’t reach Pawket");
  });
  // Codex Pay r2: a reload during an outage knows nothing about an earlier attempt, so it makes no claim about the wallet
  it("a failed read never says nothing was taken, and tells anyone who approved to check their wallet", async () => {
    svc.getPublicInvoice.mockRejectedValue(new Error("offline"));
    render(createElement(PayView, { id: ID }));
    await settle();
    const html = render(createElement(PayView, { id: ID }));
    expect(html).not.toMatch(/nothing was taken/i);
    expect(html).toContain("check your wallet before paying again");
  });
});

describe("paying a real invoice", () => {
  const panel = () => createElement(PayPanel, { d: open, paying: false, onPaying: () => {}, onBack: () => {}, onPaid });
  const onPaid = vi.fn();
  const tree = () => {
    hooks.at = 0;
    return (PayPanel as (p: unknown) => ReactElement)(panel().props);
  };

  it("offers USDC on Solana only, and the wallets installed in this browser", async () => {
    render(panel());
    await settle();
    const html = render(panel());
    expect(html).toContain("Pay with USDC on Solana");
    expect(html).not.toMatch(/USDT|CCTP|another chain|MetaMask|Solflare/);
    expect(html).toContain("Phantom");
  });

  it("says plainly when no wallet is installed", async () => {
    svc.listPayerWallets.mockReturnValue([]);
    render(panel());
    await settle();
    expect(render(panel())).toContain("couldn’t find a Solana wallet");
  });

  it("connects the real wallet, gets test dollars for this invoice, and pays through the pay service", async () => {
    render(panel());
    await settle();
    expect(find(tree(), /Pay 25\.00 USDC/)?.disabled).toBe(true);
    await find(tree(), /^Phantom$/)!.onClick!();
    expect(svc.connectPayerWallet).toHaveBeenCalledWith("Phantom");
    await find(tree(), /Get test dollars/)!.onClick!();
    expect(svc.requestTestDollars).toHaveBeenCalledWith(ID, "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin");
    expect(render(panel())).toContain("in test dollars is in your wallet now");
    await find(tree(), /Pay 25\.00 USDC/)!.onClick!();
    // CHANGED (adversary pay r5): the page passes the amount it showed, so a transaction for any other amount is never signed
    expect(svc.payInvoice).toHaveBeenCalledWith(ID, "USDC", 25);
    expect(sample.mockPayInvoice).not.toHaveBeenCalled();
    expect(onPaid).toHaveBeenCalledWith("https://explorer.solana.com/tx/sig?cluster=devnet", "2026-12-14T10:00:00.000Z", "25.00 USDC on Solana");
  });

  it("shows the service's reason when a payment fails, and nothing is reported paid", async () => {
    svc.payInvoice.mockResolvedValueOnce({ ok: false, reason: "Your wallet doesn't hold any of the dollars this invoice is paid in." } as never);
    render(panel());
    await settle();
    await find(tree(), /^Phantom$/)!.onClick!();
    await find(tree(), /Pay 25\.00 USDC/)!.onClick!();
    expect(onPaid).not.toHaveBeenCalled();
    expect(render(panel())).toContain("doesn&#x27;t hold any of the dollars");
  });
});
