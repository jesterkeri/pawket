// Adversary round 7 on the public pay page (a4dbb36). Each test states what must be true and fails on the defect.
import { Keypair, Transaction } from "@solana/web3.js";
import { payInvoice as payInvoiceInstruction } from "@pawket/pockets-client";
import { createElement, type ReactElement } from "react";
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
const BLOCKHASH = "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k";
const OWNER_WALLET = Keypair.generate().publicKey.toBase58();

// What the info route answers is replaced (as in round 6), and so is the page's service for the pay link page; the page's
// own PayView.tsx, services/pay/index.ts (payWith) and the server action file (getPublicInvoice) are the real ones.
const low = vi.hoisted(() => ({ record: null as unknown, description: "", getPayLink: vi.fn() }));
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
vi.mock("@/lib/services/pay/actions", async (orig) => ({ ...(await orig<typeof import("@/lib/services/pay/actions")>()), getPayLink: low.getPayLink }));
const sample = vi.hoisted(() => ({ getPublicInvoice: vi.fn(), mockPayInvoice: vi.fn() }));
vi.mock("@/lib/mock", async (orig) => ({ ...(await orig<typeof import("@/lib/mock")>()), ...sample }));

const { PayView } = await import("../src/app/pay/[id]/PayView");
const { getPublicInvoice } = await import("../src/lib/services/pay/actions");
const { payWith } = await import("../src/lib/services/pay/index");
const { base58 } = await import("../src/lib/services/pay/wallets");
const { amountsAgree } = await import("../src/lib/pay/build");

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
  vi.clearAllMocks();
});

/* ------------------------------------------------------------- every wait ends */

describe("the permanent pay link page does not wait for ever", () => {
  it("/pay/<anything that is not an invoice> ends on a plain card when the pay link read never answers", async () => {
    // InvoicePay bounds its read (READ_INVOICE_MS) and answers "couldn't reach Pawket" on a failure; LinkView calls the same
    // kind of server action with no timeout and no failure handler, so a stalled or failed call leaves "Opening the pay link" on
    // the screen for ever.
    low.getPayLink.mockReturnValue(new Promise(() => {}));
    render(createElement(PayView, { id: "ada" }));
    runEffects();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const html = render(createElement(PayView, { id: "ada" }));
    expect(low.getPayLink).toHaveBeenCalledWith("ada");
    expect(html.includes("Opening the pay link"), "ten minutes later the page is still the loading skeleton: Opening the pay link").toBe(false);
  });
});

/* ------------------------------------------------------------- a payable invoice is payable */

const record = {
  state: "open" as const, id: ID, number: "INV-0042", clientName: "Halden Studio", lineItems: [{ label: "Consulting", qty: 1, unitPrice: 4380318617.149839 }], currency: "USD" as const,
  total: 4380318617.149839, dueDate: "2026-12-20", issuedAt: "2026-12-06", note: null, from: { name: "Ada Obi", city: "Lagos", wallet: OWNER_WALLET },
};

describe("an invoice the pay API accepts can be paid", () => {
  it("a USD invoice of 4,380,318,617.149839 dollars (stored total and on-chain amount agree exactly) is not refused as 'the amount changed'", async () => {
    const units = 4_380_318_617_149_839n;
    // the server's own agreement check passes: the page is shown this invoice and a transaction for it is handed out
    expect(amountsAgree(record, units)).toBeNull();

    low.record = record;
    low.description = "Invoice INV-0042: 4,380,318,617.149839 dollars, to “Ada Obi”. You pay in dollars.";
    const view = await getPublicInvoice(ID);
    expect(view.state).toBe("open");
    const shown = view.invoice!.quoteUsdc;

    const payer = Keypair.generate();
    const sponsor = Keypair.generate();
    const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH });
    tx.add(payInvoiceInstruction({ payer: payer.publicKey, payerToken: Keypair.generate().publicKey, profileOwner: Keypair.generate().publicKey, cluster: "devnet", goalIds: [], amount: units, id: new Uint8Array(16) }));
    tx.partialSign(sponsor);
    const unsigned = Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64");
    const signature = base58(tx.signature!);

    let t = 0;
    const asked: Uint8Array[] = [];
    const wallet = {
      wallet: { features: { "solana:signAndSendTransaction": { signAndSendTransaction: async (i: { transaction: Uint8Array }) => (asked.push(i.transaction), [{ signature: Uint8Array.from({ length: 64 }, (_, k) => k + 1) }]) } } },
      account: { address: payer.publicKey.toBase58() },
    } as never;
    const r = await payWith(
      () => ({
        wallet,
        build: async () => ({ ok: true as const, transaction: unsigned }),
        sendRaw: async () => signature,
        status: async (s: string) => (s === signature ? { err: null, confirmationStatus: "confirmed" } : null),
        blockhashValid: async () => true,
        now: () => t,
        sleep: async (ms: number) => void (t += ms),
        waitMs: 60_000,
        pollMs: 1_500,
      }),
      ID,
      "USDC",
      shown,
    );
    // the transaction moves exactly the 4,380,318,617.149839 the page named, but the page's number (a double) times a million
    // rounds to ...840, so the payer is told the amount changed when it did not
    expect(r, `page showed ${shown}, the transaction moves ${units} units, payer was told: ${r.ok ? "" : r.reason}`).toMatchObject({ ok: true });
    expect(asked.length).toBe(1);
  });
});
