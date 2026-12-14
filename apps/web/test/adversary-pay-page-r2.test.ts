// Adversary round 2 on the public pay page (8e0ea4b). Each test states what must be true for the payer and fails on the defect.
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

const { PayPanel, PayView, Receipt } = await import("../src/app/pay/[id]/PayView");
const { viewFrom } = await import("../src/lib/services/pay/core");
const { billDate } = await import("../src/lib/format");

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

/* ------------------------------------------------------------- the receipt's time */

describe("the receipt's time and place are true", () => {
  const receipt = (city: string, paidAt: string) =>
    render(createElement(Receipt, { d: { ...open, from: { ...open.from, city } }, already: false, txUrl: "https://explorer.solana.com/tx/s?cluster=devnet", paidAt, paidWith: "25.00 USDC on Solana" }));

  it("never gives Lagos time as the time in another city", () => {
    // 10:00 UTC is 15:30 in Mumbai, 10:00 in London; the page shows Lagos time (11:00) and names the invoice owner's city.
    const html = receipt("Mumbai", "2026-12-14T10:00:00.000Z");
    if (/in Mumbai/.test(html)) expect(html).toContain("15:30");
    expect(html).not.toMatch(/at 11:00 in Mumbai/);
  });

  it("gives the same calendar day as the Lagos time it shows", () => {
    // 23:30 UTC on 14 Dec is 00:30 on 15 Dec in Lagos: "on 14 Dec at 00:30" names a time that is a day off.
    const html = receipt("Lagos", "2026-12-14T23:30:00.000Z");
    if (/at 00:30 in Lagos/.test(html)) {
      expect(html).toContain(billDate("2026-12-15"));
      expect(html).not.toContain(billDate("2026-12-14"));
    }
  });
});

/* ------------------------------------------------------------- a test-dollar answer for the wallet that asked */

describe("test dollars are reported for the wallet that asked", () => {
  const A = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
  const B = "7Vdix2cWn5eK8bUz3vZ9HT6mXQkRYcJ4Ld1sPNaBRv9Z";
  const panel = () => createElement(PayPanel, { d: open, paying: false, onPaying: () => {}, onBack: () => {}, onPaid: () => {} });
  const tree = () => {
    hooks.at = 0;
    return (PayPanel as (p: unknown) => ReactElement)(panel().props);
  };

  it("a slow answer for wallet A is not shown as 'in your wallet now' once the payer switched to wallet B", async () => {
    svc.connectPayerWallet.mockResolvedValueOnce({ ok: true, wallet: { name: "Phantom", address: A, evm: false } });
    svc.connectPayerWallet.mockResolvedValueOnce({ ok: true, wallet: { name: "Phantom", address: B, evm: false } });
    let answer!: (v: { ok: true }) => void;
    svc.requestTestDollars.mockReturnValue(new Promise((r) => (answer = r)));
    render(panel());
    await settle();
    await find(tree(), /^Phantom$/)!.onClick!();
    const funding = find(tree(), /Get test dollars/)!.onClick!(); // for wallet A, answer still on its way
    const change = find(tree(), /^Change$/);
    if (change && !change.disabled) change.onClick!();
    await find(tree(), /^Phantom$/)?.onClick?.(); // wallet B, if the page lets the payer switch now
    const showsB = render(panel()).includes("7Vdi...Rv9Z");
    answer({ ok: true });
    await funding;
    expect(svc.requestTestDollars).toHaveBeenCalledWith(ID, A);
    // wallet B was never funded, so the page must not say the test dollars are in "your wallet" while B is shown
    if (showsB) expect(render(panel())).not.toContain("in your wallet now");
  });
});

/* ------------------------------------------------------------- a hostile invoice record */

describe("a hostile invoice record", () => {
  const record = (lineItems: unknown) => ({
    state: "open" as const, id: ID, number: "INV-0042", clientName: "Halden Studio", lineItems: lineItems as never, currency: "USD" as const, total: 25, dueDate: "2026-12-20",
    issuedAt: "2026-12-06", note: null, from: { name: "Ada Okafor", city: "", wallet: "7xKpAbCdEfGhJkLmNpQrStUvWxYz1234567890abcdef" },
  });
  const pageFor = async (lineItems: unknown) => {
    // the owner's own database row (line_items is only checked to be a json array) through the page's own conversion
    const view = viewFrom(200, { description: "Invoice INV-0042: 25.00 dollars, to Ada Okafor. You pay in dollars." }, record(lineItems));
    svc.getPublicInvoice.mockResolvedValue(view);
    render(createElement(PayView, { id: ID }));
    await settle();
    return render(createElement(PayView, { id: ID }));
  };

  it("a null line does not crash the page", async () => {
    await expect(pageFor([{ label: "Logo", qty: 1, unitPrice: 25 }, null])).resolves.toContain("Ada Okafor");
  });

  it("a line with no price is not shown as $NaN", async () => {
    expect(await pageFor([{ label: "Logo" }])).not.toContain("NaN");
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
/** A clock the fake sleep moves, so a 60 second wait takes no time. */
function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

describe("a status read that failed is not 'not seen'", () => {
  it("does not tell the payer 'nothing was taken' when the network could not be asked whether the payment landed", async () => {
    const b = built();
    const c = clock();
    const wallet = {
      wallet: { features: { "solana:signAndSendTransaction": { signAndSendTransaction: async () => [{ signature: b.tx.signature! }] } } },
      account: { address: b.payer.publicKey.toBase58() },
    } as never;
    const r = await payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b.unsigned }),
        sendRaw: async () => b.signature,
        // the node rate-limits every status read, while a different call (the blockhash) still answers: the blockhash is long gone
        status: async () => {
          throw new Error("429 Too Many Requests");
        },
        blockhashValid: async () => false,
        ...c,
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
    );
    expect(r.ok).toBe(false);
    // The wallet sent it and approved it; nothing the network said shows it can never land. "Nothing was taken" is a claim we cannot back.
    if (!r.ok) expect(r.reason).not.toMatch(/nothing was taken/i);
  });
});

describe("a wallet that throws after sending may have sent", () => {
  it("does not say 'nothing was taken' when the wallet's send threw but the payment is confirmed", async () => {
    const b = built();
    const c = clock();
    const wallet = {
      wallet: {
        features: {
          "solana:signAndSendTransaction": {
            signAndSendTransaction: async () => {
              // the wallet broadcast it, then its own confirmation wait threw (a known wallet behaviour)
              throw new Error("Transaction was not confirmed in 30.00 seconds. It is unknown if it succeeded or failed.");
            },
          },
        },
      },
      account: { address: b.payer.publicKey.toBase58() },
    } as never;
    const looked: string[] = [];
    const r = await payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b.unsigned }),
        sendRaw: async () => b.signature,
        status: async (s: string) => (looked.push(s), s === b.signature ? { err: null, confirmationStatus: "confirmed" } : null),
        blockhashValid: async () => true,
        ...c,
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
    );
    // either the payment is followed to its end, or the sentence does not claim that nothing left the wallet
    if (!r.ok) expect(r.reason).not.toMatch(/nothing was taken/i);
    expect(r.ok || looked.includes(b.signature) || !/nothing was taken/i.test(r.reason)).toBe(true);
  });
});

describe("a stalled network read ends the wait", () => {
  it("settles with a plain sentence even when one status read never answers", async () => {
    const b = built();
    const wallet = {
      wallet: { features: { "solana:signAndSendTransaction": { signAndSendTransaction: async () => [{ signature: b.tx.signature! }] } } },
      account: { address: b.payer.publicKey.toBase58() },
    } as never;
    let t = 0;
    let done = false;
    const p = payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true, transaction: b.unsigned }),
        sendRaw: async () => b.signature,
        status: () => new Promise<never>(() => {}),
        blockhashValid: async () => true,
        now: () => t,
        sleep: async (ms: number) => void (t += ms),
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
    ).then((x) => ((done = true), x));
    // far past the 60 second wait the page promises to keep, the payer is still looking at "Approve it in your wallet"
    t = 10 * 60_000;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(done).toBe(true);
    void p;
  });
});

/* ------------------------------------------------------------- wallets */

describe("wallet extensions", () => {
  /** The real pay service over a fresh wallet registry: `wallets` announce themselves when the page's service looks. */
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
  const good = (name: string, address: string) => ({
    name,
    chains: ["solana:devnet"],
    accounts: [],
    features: { "standard:connect": { connect: async () => ({ accounts: [{ address, chains: ["solana:devnet"], features: [], publicKey: new Uint8Array(32) }] }) }, "solana:signTransaction": {} },
  });
  const A = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
  const B = "7Vdix2cWn5eK8bUz3vZ9HT6mXQkRYcJ4Ld1sPNaBRv9Z";

  it("a wallet whose name cannot be read does not stop the page listing the others", async () => {
    const broken = { chains: ["solana:devnet"], accounts: [], features: { "standard:connect": {}, "solana:signTransaction": {} }, get name(): string { throw new Error("boom"); } };
    const real = await service([broken, good("Good", A)]);
    let names: string[] = [];
    expect(() => (names = real.listPayerWallets())).not.toThrow();
    expect(names).toEqual(["Good"]);
  });

  it("two wallets with the same name: every button the payer is offered leads to its own wallet", async () => {
    const real = await service([good("Phantom", A), good("Phantom", B)]);
    const names = real.listPayerWallets();
    const reached = new Set<string>();
    for (const n of names) {
      const r = await real.connectPayerWallet(n);
      if (r.ok) reached.add(r.wallet.address);
    }
    expect(reached.size).toBe(names.length);
  });
});
