// Adversary round 9 on the public pay page (e9de870). Each test states what must be true and fails on the defect.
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
const { payWith } = await import("../src/lib/services/pay");
const { PAY_MESSAGES } = await import("../src/lib/services/pay/messages");

type Deps = Parameters<typeof payWith>[0] extends () => infer D ? D : never;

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

async function open(record: unknown) {
  low.record = record;
  low.description = DESCRIPTION;
  render(createElement(PayView, { id: ID }));
  runEffects();
  await vi.advanceTimersByTimeAsync(100);
  return render(createElement(PayView, { id: ID }));
}

/* ------------------------------------------------------------- the owner's name, as drawn */

describe("the owner's name on the invoice is drawn as the owner wrote it", () => {
  it("a display name that starts with an emoji gets a whole initial, not half a character", async () => {
    // The page makes the avatar's initials with name.split(" ").map((w) => w[0]).join(""): w[0] is one UTF-16 unit, so for
    // "🐱 Paws Studio" the first word's initial is the high surrogate alone, which draws as a replacement character.
    // The pay API's shownName() keeps emoji (they are symbols), so such a name reaches the page.
    const html = await open({ ...base, from: { name: "🐱 Paws Studio", city: "Lagos", wallet: OWNER_WALLET } });
    expect(html).toContain("Paws Studio, Lagos");
    const initials = /fill-amber[^>]*>([^<]*)</.exec(html)?.[1] ?? "";
    expect(initials, "the avatar's initials").not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
  });
});

/* ------------------------------------------------------------- a payment that landed while the page was not looking */

describe("a payment that landed is not reported as unconfirmed because the page's clock ran past its deadline", () => {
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

  it("a laptop that slept (or a tab that was frozen) through the wait still gets one last look at the signature", async () => {
    // The wallet approved and sent. The first look finds nothing yet; the page then sleeps 1.5 s, but the machine was
    // suspended and the clock is two minutes on when it wakes. The payment landed meanwhile (the next look says confirmed).
    // The loop condition `d.now() < end` is false on waking, so payWith never looks again: the payer is told "We sent the
    // payment but haven't seen it confirmed yet" about a payment the network has confirmed, and (the invoice still open on
    // their page) is left to press Pay again, which the API answers with "already been paid".
    let clock = 0;
    let looks = 0;
    const deps = (): Deps => ({
      wallet: connected as never,
      build: async () => ({ ok: true, transaction: txBase64() }),
      status: async () => (++looks === 1 ? null : { err: null, confirmationStatus: "confirmed" }),
      blockhashValid: async () => true,
      sendRaw: async () => "sent",
      sleep: async () => void (clock += 120_000),
      now: () => clock,
      waitMs: 60_000,
      pollMs: 1_500,
    });
    const r = await payWith(deps, "id", "USDC");
    expect(r, `the page looked ${looks} time(s) and answered ${JSON.stringify(r)}`).toMatchObject({ ok: true });
    expect(r).not.toEqual({ ok: false, reason: PAY_MESSAGES.unconfirmed });
  });
});
