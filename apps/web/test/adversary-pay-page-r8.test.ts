// Adversary round 8 on the public pay page (f974a6e). Each test states what must be true and fails on the defect.
import { Keypair } from "@solana/web3.js";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A payer in New Zealand (UTC+13 in December). Set before any page code loads: the date formatters are made at import.
vi.hoisted(() => {
  process.env.TZ = "Pacific/Auckland";
});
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
const OWNER_WALLET = Keypair.generate().publicKey.toBase58();

// What the info route answers is replaced (as in rounds 6 and 7); the page's PayView.tsx and the server action file
// (getPublicInvoice, viewFrom) are the real ones. The record is what the database function public_invoice returns.
const low = vi.hoisted(() => ({ record: null as unknown, description: "" }));
vi.mock("@/lib/pay/handlers", () => {
  const defaultDeps = { lookup: async () => ({ ok: true, data: low.record }) };
  return {
    defaultDeps,
    clientOf: () => null,
    handleBuild: async () => Response.json({}, { status: 500 }),
    handleInfo: async (_k: string, _id: string, _o: string, deps: { lookup: (id: string) => Promise<unknown> }) => {
      await deps.lookup(ID);
      return Response.json({ type: "action", description: low.description }, { status: 200 });
    },
  };
});

const { PayView } = await import("../src/app/pay/[id]/PayView");
const { getPublicInvoice } = await import("../src/lib/services/pay/actions");
const { discoverWallets } = await import("../src/lib/services/pay/wallets");

const render = (el: ReactElement) => {
  hooks.at = 0;
  return renderToStaticMarkup(el);
};
const runEffects = () => {
  hooks.effects.splice(0).forEach((fn) => {
    try {
      fn();
    } catch {
      /* a drawing component's effect needs a real window */
    }
  });
};

beforeEach(() => {
  hooks.slots = [];
  hooks.effects = [];
  vi.useFakeTimers();
});

const base = {
  state: "open" as const, id: ID, number: "INV-0042", clientName: "Halden Studio", lineItems: [{ label: "Logo", qty: 1, unitPrice: 25 }], currency: "USD" as const,
  total: 25, dueDate: "2026-12-20", issuedAt: "2026-12-06", note: null as string | null, from: { name: "Ada Obi", city: "Lagos", wallet: OWNER_WALLET },
};
const DESCRIPTION = "Invoice INV-0042: 25.00 dollars, to “Ada Obi”. You pay in dollars.";

/** Opens /pay/<ID> on the real page code and returns the html once the invoice has loaded. */
async function open(record: unknown) {
  low.record = record;
  low.description = DESCRIPTION;
  render(createElement(PayView, { id: ID }));
  runEffects();
  await vi.advanceTimersByTimeAsync(100);
  return render(createElement(PayView, { id: ID }));
}

/* ------------------------------------------------------------- hostile record fields */

describe("the due date on the invoice is the owner's due date", () => {
  it("a payer in a time zone ahead of UTC by 12 hours or more sees the same calendar day the owner set", async () => {
    // due_date is a calendar day ("2026-12-20", a Sunday). billDate() says it is "read in UTC so they never shift a day", but
    // its formatter has no timeZone, so the 12:00 UTC instant it builds is shown in the payer's own zone: in Auckland
    // (UTC+13 in December) 12:00 UTC is 01:00 on the 21st, and the invoice says it is due on Monday 21 Dec.
    expect(new Date("2026-12-20T12:00:00Z").toLocaleString("en-GB", { timeZone: "Pacific/Auckland", day: "numeric" })).toBe("21");
    const html = await open(base);
    const due = /Due<\/dt><dd[^>]*>([^<]*)</.exec(html)?.[1];
    expect(due, "the invoice's Due row, for a due_date of 2026-12-20, seen from Auckland").toBe("Sun 20 Dec");
  });
});

describe("no private data of the owner beyond the public invoice", () => {
  it("a line item's extra stored fields are not sent to every visitor", async () => {
    // the page shows a label, a number and a price; linesOf() keeps the stored object whole, so any other key the owner's
    // row holds on that line travels to the payer's browser in the server action's answer
    low.record = { ...base, lineItems: [{ label: "Logo", qty: 1, unitPrice: 25, internalCost: "SENTINEL-COST-9f3a", clientEmail: "SENTINEL-EMAIL-9f3a" }] };
    low.description = DESCRIPTION;
    const view = await getPublicInvoice(ID);
    expect(view.state).toBe("open");
    expect(JSON.stringify(view)).not.toContain("SENTINEL");
  });
});

/* ------------------------------------------------------------- a payer with a wallet is not left without one */

describe("a wallet that announces itself late is still offered", () => {
  it("a Wallet Standard wallet that registers 3 seconds after the page opened is a connect button, not 'no wallet installed'", async () => {
    // PayPanel looks for wallets at 0, 800 and 2500 ms and never again; a wallet that registers after that (a slow extension
    // start) is in the registry but the page has already said "We couldn't find a Solana wallet in this browser", with no
    // wallet button and nothing to press: the payer cannot pay this invoice until they reload the page.
    const win = new EventTarget();
    discoverWallets(win as unknown as Window);
    await open(base); // the invoice is loaded; the panel's own effects are now collected
    runEffects();
    await vi.advanceTimersByTimeAsync(3_000);
    const late = {
      name: "LateWallet", version: "1.0.0", icon: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", chains: ["solana:devnet"], accounts: [],
      features: { "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [] }) }, "solana:signAndSendTransaction": { version: "1.0.0" } },
    };
    win.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: (api: { register: (...w: unknown[]) => void }) => api.register(late) }));
    await vi.advanceTimersByTimeAsync(60_000);
    const html = render(createElement(PayView, { id: ID }));
    expect(html, "a minute after the wallet registered the page still says there is no wallet").not.toContain("couldn’t find a Solana wallet");
    expect(html).toContain("LateWallet");
  });
});
