// Adversary round 10 on the public pay page (d171696). Each test states what must be true and fails on the defect.
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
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
const OWNER_WALLET = Keypair.generate().publicKey.toBase58();

// What the info route answers is replaced (as in rounds 6 to 8); PayView.tsx and the server action file are the real ones.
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

const { PayView } = await import("../src/app/pay/[id]/PayView");
const { payWith } = await import("../src/lib/services/pay");
const { PAY_MESSAGES } = await import("../src/lib/services/pay/messages");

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
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

async function openInvoice(name: string) {
  low.record = { ...base, from: { name, city: "Lagos", wallet: OWNER_WALLET } };
  low.description = DESCRIPTION;
  render(createElement(PayView, { id: ID }));
  runEffects();
  await vi.advanceTimersByTimeAsync(100);
  return render(createElement(PayView, { id: ID }));
}
async function openLink(name: string) {
  low.getPayLink.mockResolvedValue({ state: "open", handle: "ada", from: { name, city: "Lagos", wallet: OWNER_WALLET }, rate: { usdcToLocal: 1500, source: "CoinGecko", at: "" } });
  render(createElement(PayView, { id: "ada" }));
  runEffects();
  await vi.advanceTimersByTimeAsync(100);
  return render(createElement(PayView, { id: "ada" }));
}
const initialsOf = (html: string) => /fill-amber[^>]*>([^<]*)</.exec(html)?.[1] ?? "";

describe("the avatar's initials are whole characters for any real owner name", () => {
  // the change took the first code point of each word, then joins and cuts with slice(0, 2), which counts UTF-16 units
  const names = ["Ada 🐱 Paws", "Ada 🌍 Obi", "Dr 👩 Obi"];
  for (const name of names) {
    it(`invoice page: ${JSON.stringify(name)} draws no half character`, async () => {
      const html = await openInvoice(name);
      expect(html).toContain("Lagos");
      expect(initialsOf(html), `initials were ${JSON.stringify(initialsOf(html))}`).not.toMatch(LONE);
    });
    it(`pay link page: ${JSON.stringify(name)} draws no half character`, async () => {
      const html = await openLink(name);
      expect(initialsOf(html), `initials were ${JSON.stringify(initialsOf(html))}`).not.toMatch(LONE);
    });
  }

  it("a flag first in the name is not drawn as a lone regional indicator letter", async () => {
    const html = await openInvoice("🇳🇬 Lagos Studio");
    const ini = initialsOf(html);
    // a flag is two code points; one alone draws as a boxed letter N, not as the owner's flag
    expect(Array.from(ini).filter((c) => /[\u{1F1E6}-\u{1F1FF}]/u.test(c)).length % 2, `initials were ${JSON.stringify(ini)}`).toBe(0);
  });
});

/* ------------------------------------------------------------- the last look after the wait */

describe("payWith's last look", () => {
  const payer = Keypair.generate();
  const sponsor = Keypair.generate();
  const BLOCKHASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
  const txBase64 = () => {
    const tx = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: BLOCKHASH }).add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: sponsor.publicKey, lamports: 1 }));
    tx.partialSign(sponsor);
    return Buffer.from(tx.serialize({ requireAllSignatures: false })).toString("base64");
  };
  const account = { address: payer.publicKey.toBase58(), publicKey: payer.publicKey.toBytes(), chains: ["solana:devnet"], features: [] };
  const connected = {
    wallet: { name: "Test", features: { "solana:signAndSendTransaction": { signAndSendTransaction: async () => [{ signature: Uint8Array.from({ length: 64 }, (_, i) => i + 1) }] } }, accounts: [account], chains: ["solana:devnet"], icon: "", version: "1.0.0" },
    account,
  };
  const mk = (status: (n: number) => Promise<unknown>, clock = { t: 0 }) => {
    let looks = 0;
    return (): never =>
      ({
        wallet: connected,
        build: async () => ({ ok: true, transaction: txBase64() }),
        status: () => status(++looks),
        blockhashValid: async () => true,
        sendRaw: async () => "sent",
        sleep: async () => void (clock.t += 120_000),
        now: () => clock.t,
        waitMs: 60_000,
        pollMs: 1_500,
      }) as never;
  };

  it("a payment the network turned down, found only on the last look, is not left as 'check your wallet'", async () => {
    // The in-loop look answers failedOnChain ("nothing was taken") for err; the last look finds the same err but falls through to
    // "We sent the payment but haven't seen it confirmed yet", so the payer is told to worry about a payment that definitely failed.
    const r = await payWith(mk(async (n) => (n === 1 ? null : { err: { InstructionError: [0, "Custom"] }, confirmationStatus: "confirmed" })), "id", "USDC");
    expect(r).toEqual({ ok: false, reason: PAY_MESSAGES.failedOnChain });
  });

  it("a last look that never answers still ends within the wait plus the read bound", async () => {
    const t0 = Date.now();
    let done: unknown;
    const p = payWith(mk((n) => (n === 1 ? Promise.resolve(null) : new Promise(() => {}))), "id", "USDC").then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(30_000);
    await p;
    expect(done).toMatchObject({ ok: false });
    expect(Date.now() - t0).toBeLessThanOrEqual(30_000);
  });

  it("a last look that says processed (not confirmed) is not 'paid'", async () => {
    const r = await payWith(mk(async (n) => (n === 1 ? null : { err: null, confirmationStatus: "processed" })), "id", "USDC");
    expect(r).toMatchObject({ ok: false });
  });
});
