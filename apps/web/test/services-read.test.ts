import bs58 from "bs58";
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import {
  EVENT_IX_TAG,
  INVOICE_DISCRIMINATOR,
  INVOICE_OPEN,
  INVOICE_PAID,
  PROFILE_DISCRIMINATOR,
  PROGRAM_ID,
  DEVNET_MINT,
  U64_MAX,
  discriminator,
  eventAuthorityPda,
  invoicePda,
  profilePda,
  vaultPda,
} from "@pawket/pockets-client";
import { onchainInvoiceId } from "../src/lib/pay/invoice-id";
import { buildActivity, buildHome, buildMe, buildSplit } from "../src/lib/services/read/build";
import { ChainReadError, readHistory, readPockets, type ChainReader } from "../src/lib/services/read/chain";
import { loadContext, type Deps } from "../src/lib/services/read/load";
import type { StoredProfile } from "../src/lib/data/profile";

/* ---- fake chain: real byte layouts, hand-encoded ---- */

const u64 = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};
const u32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
const u16 = (n: number) => Uint8Array.from([n & 255, n >> 8]);
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));

function profileData(owner: PublicKey, o: { bps?: number[]; order?: number[]; balances?: bigint[]; targets?: bigint[]; mint?: PublicKey } = {}): Uint8Array {
  const [pk] = profilePda(owner);
  const [vault] = vaultPda(pk);
  return cat(
    PROFILE_DISCRIMINATOR,
    owner.toBytes(),
    (o.mint ?? DEVNET_MINT).toBytes(),
    vault.toBytes(),
    ...(o.bps ?? [4000, 1500, 1000, 500]).map(u16),
    Uint8Array.from(o.order ?? [0, 1, 2, 3]),
    ...(o.targets ?? [U64_MAX, U64_MAX, U64_MAX, U64_MAX]).map(u64),
    ...(o.balances ?? [0n, 0n, 0n, 0n, 0n]).map(u64),
    u32(0),
    u32(0),
    Uint8Array.from([255, 255]),
  );
}

const event = (name: string, body: Uint8Array) => cat(EVENT_IX_TAG, discriminator(`event:${name}`), body);
const paymentSplit = (profile: PublicKey, payer: PublicKey, invoice: Uint8Array | null, a: bigint[]) =>
  event("PaymentSplit", cat(profile.toBytes(), invoice ? cat(Uint8Array.from([1]), invoice) : Uint8Array.from([0]), payer.toBytes(), ...a.map(u64), u32(0)));
const withdrawn = (profile: PublicKey, pocket: number, to: PublicKey, amount: bigint) => event("Withdrawn", cat(profile.toBytes(), Uint8Array.from([pocket]), to.toBytes(), u64(amount)));
const profileCreated = (profile: PublicKey, owner: PublicKey) =>
  event("ProfileCreated", cat(profile.toBytes(), owner.toBytes(), DEVNET_MINT.toBytes(), ...[4000, 1500, 1000, 500].map(u16), Uint8Array.from([0, 1, 2, 3])));

type FakeTx = { signature: string; blockTime: number | null; err?: unknown; metaErr?: unknown; events: Uint8Array[]; otherProgram?: boolean };
const sig = (n: number) => bs58.encode(new Uint8Array(64).fill(n));

// CHANGED: `invoices` answers each invoice account by address (Home now reads every waiting invoice on chain)
function reader(owner: PublicKey, o: { data?: Uint8Array | null; txs?: FakeTx[]; vault?: string | "fail"; down?: boolean; accOwner?: PublicKey; invoices?: Map<string, Uint8Array> } = {}): ChainReader {
  const [pk] = profilePda(owner);
  const [authority] = eventAuthorityPda();
  const txs = o.txs ?? [];
  const other = Keypair.generate().publicKey;
  return {
    getAccountInfo: async (k: PublicKey) => {
      if (o.down) throw new Error("https://rpc.example/?api-key=SECRET failed");
      const inv = o.invoices?.get(k.toBase58());
      if (inv) return { data: inv, owner: PROGRAM_ID };
      return o.data ? { data: o.data, owner: o.accOwner ?? PROGRAM_ID } : null;
    },
    getTokenAccountBalance: async () => {
      if (o.vault === "fail") throw new Error("no vault");
      return { value: { amount: o.vault ?? "0" } };
    },
    getSignaturesForAddress: async () => txs.map((t) => ({ signature: t.signature, err: t.err ?? null, blockTime: t.blockTime })),
    getTransaction: async (s) => {
      const t = txs.find((x) => x.signature === s)!;
      const keys = [owner, pk, o.accOwner ?? PROGRAM_ID, authority, other];
      return {
        blockTime: t.blockTime,
        transaction: { message: { getAccountKeys: () => ({ keySegments: () => [keys] }) } },
        meta: {
          err: t.metaErr ?? null,
          loadedAddresses: undefined,
          innerInstructions: [{ index: 0, instructions: t.events.map((e) => ({ programIdIndex: t.otherProgram ? 4 : 2, accounts: [3], data: bs58.encode(e) })) }],
        },
      } as never;
    },
  };
}

const ADA = Keypair.generate().publicKey;
const PAYER = Keypair.generate().publicKey;
const [ADA_PROFILE] = profilePda(ADA);
const NOW = new Date("2026-12-12T10:00:00Z");
const T = (iso: string) => Math.floor(Date.parse(iso) / 1000);

const stored: StoredProfile = {
  country: "NG", currency: "NGN", displayName: "Ada Okafor", city: null, fundingOrder: ["bills", "tax", "goals", "buffer"], splitShares: null,
  taxPercentOverride: null, earner: "unsure", accountant: null, showLocal: true, remindInMarch: false, weeklyUpdate: true,
};
const rate = { usdcToLocal: 1500, source: "CoinGecko" as const, at: "2026-12-12T09:59:00Z" };

function deps(o: { reader: ChainReader; wallet?: string | null; stored?: StoredProfile | null; tags?: never[]; hist?: number | null; invoices?: never[] } ): Deps {
  return {
    reader: o.reader,
    now: () => NOW,
    wallet: async () => ({ ok: true, data: o.wallet === undefined ? ADA.toBase58() : o.wallet }),
    profile: async () => ({ ok: true, data: o.stored === undefined ? stored : o.stored }),
    tags: async () => ({ ok: true, data: o.tags ?? [] }),
    invoices: async () => ({ ok: true, data: o.invoices ?? [] }),
    user: async () => ({ ok: true, data: { name: "Ada Okafor", email: "ada@example.com", createdAt: "2026-10-02T08:00:00Z" } }),
    rate: async () => ({ ok: true, data: rate }),
    historicalRate: async () => (o.hist === undefined ? 1400 : o.hist),
  };
}

const ALL = { user: true, history: true, tags: true, invoices: true, lookup: { max: 40, names: ["PaymentSplit", "Withdrawn", "Moved", "GoalMoved"] } };

describe("readPockets", () => {
  it("is null for a wallet with no profile on chain", async () => {
    expect(await readPockets(reader(ADA), ADA.toBase58())).toBeNull();
  });
  it("decodes the profile and reads the vault", async () => {
    const r = await readPockets(reader(ADA, { data: profileData(ADA, { balances: [5n, 0n, 0n, 0n, 7n] }), vault: "12" }), ADA.toBase58());
    expect(r?.profile.balances[4]).toBe(7n);
    expect(r?.vaultBase).toBe(12n);
  });
  it("a vault that cannot be read is null, not zero", async () => {
    const r = await readPockets(reader(ADA, { data: profileData(ADA), vault: "fail" }), ADA.toBase58());
    expect(r?.vaultBase).toBeNull();
  });
  it("refuses an account another program owns, a wrong mint, and another owner's profile", async () => {
    await expect(readPockets(reader(ADA, { data: profileData(ADA), accOwner: Keypair.generate().publicKey }), ADA.toBase58())).rejects.toThrow(ChainReadError);
    await expect(readPockets(reader(ADA, { data: profileData(ADA, { mint: Keypair.generate().publicKey }) }), ADA.toBase58())).rejects.toThrow(/isn’t one Pawket can read/);
    await expect(readPockets(reader(ADA, { data: profileData(Keypair.generate().publicKey) }), ADA.toBase58())).rejects.toThrow(ChainReadError);
  });
  it("a network failure gives a plain message and never the RPC's text", async () => {
    await expect(readPockets(reader(ADA, { down: true }), ADA.toBase58())).rejects.toThrow("We couldn’t reach the network just now.");
    await expect(readPockets(reader(ADA), "not an address")).rejects.toThrow(/address/);
  });
});

describe("readHistory", () => {
  const good: FakeTx = { signature: sig(1), blockTime: T("2026-12-06T09:14:00Z"), events: [paymentSplit(ADA_PROFILE, PAYER, null, [500_000000n, 200_000000n, 75_000000n, 0n, 0n, 225_000000n])] };
  it("reads events from successful transactions only", async () => {
    const failedSig: FakeTx = { signature: sig(2), blockTime: 1, err: { InstructionError: 1 }, events: [paymentSplit(ADA_PROFILE, PAYER, null, [999_000000n, 0n, 0n, 0n, 0n, 999_000000n])] };
    const failedMeta: FakeTx = { signature: sig(3), blockTime: 1, metaErr: { InstructionError: 1 }, events: [paymentSplit(ADA_PROFILE, PAYER, null, [888_000000n, 0n, 0n, 0n, 0n, 888_000000n])] };
    const h = await readHistory(reader(ADA, { txs: [good, failedSig, failedMeta] }), ADA_PROFILE);
    expect(h).toHaveLength(1);
    expect(h[0].signature).toBe(sig(1));
  });
  it("ignores look-alike events from another program and events of another profile", async () => {
    const fake: FakeTx = { signature: sig(4), blockTime: 5, otherProgram: true, events: [paymentSplit(ADA_PROFILE, PAYER, null, [1_000000n, 0n, 0n, 0n, 0n, 1_000000n])] };
    const foreign: FakeTx = { signature: sig(5), blockTime: 5, events: [paymentSplit(profilePda(PAYER)[0], PAYER, null, [1_000000n, 0n, 0n, 0n, 0n, 1_000000n])] };
    expect(await readHistory(reader(ADA, { txs: [fake, foreign] }), ADA_PROFILE)).toEqual([]);
  });
  it("skips a transaction with no block time", async () => {
    expect(await readHistory(reader(ADA, { txs: [{ ...good, blockTime: null }] }), ADA_PROFILE)).toEqual([]);
  });
});

describe("a new user", () => {
  it("with no wallet and no profile gets empty screens, never sample money", async () => {
    const d = deps({ reader: reader(ADA), wallet: null, stored: null });
    const home = buildHome(await loadContext(d, ALL));
    expect(home.availableUsdc).toBe(0);
    expect(home.setAsideUsdc).toBe(0);
    expect(home.companion).toBeNull();
    expect(home.arrived).toBeNull();
    expect(home.recentActivity).toEqual([]);
    expect(home.pockets.map((p) => p.balanceUsdc)).toEqual([0, 0, 0, 0, 0]);
    expect(home.pockets[4].sharePercent).toBe(100);
    expect(home.moneyIn.averageUsdc).toBe(0); // CHANGED: the year total became the monthly average (Joshua, 14 Dec)
    expect(home.moneyIn.changePercent).toBeNull();
    expect(home.user.firstName).toBe("Ada");
    const me = buildMe(await loadContext(d, ALL));
    expect(me.wallet).toBe("");
    const split = buildSplit(await loadContext(d, ALL));
    expect(split.last).toEqual({ usdc: 0, from: "", at: "" });
    expect(buildActivity(await loadContext(d, ALL)).items).toEqual([]);
  });
  it("with a wallet but no profile on chain yet is the same", async () => {
    const home = buildHome(await loadContext(deps({ reader: reader(ADA) }), ALL));
    expect(home.availableUsdc).toBe(0);
    expect(home.profile.currency).toBe("NGN");
  });
});

describe("a user with money", () => {
  const txs: FakeTx[] = [
    { signature: sig(10), blockTime: T("2026-12-10T12:00:00Z"), events: [withdrawn(ADA_PROFILE, 4, PAYER, 40_000000n)] },
    { signature: sig(11), blockTime: T("2026-12-06T09:14:00Z"), events: [paymentSplit(ADA_PROFILE, PAYER, null, [500_000000n, 200_000000n, 75_000000n, 0n, 0n, 225_000000n])] },
    { signature: sig(12), blockTime: T("2026-11-20T09:00:00Z"), events: [paymentSplit(ADA_PROFILE, PAYER, null, [100_000000n, 0n, 0n, 0n, 0n, 100_000000n])] },
    { signature: sig(13), blockTime: T("2026-10-02T09:00:00Z"), events: [profileCreated(ADA_PROFILE, ADA)] },
  ];
  const data = profileData(ADA, { balances: [200_000000n, 75_000000n, 0n, 0n, 185_000000n], targets: [300_000000n, U64_MAX, U64_MAX, U64_MAX] });
  const load = () => loadContext(deps({ reader: reader(ADA, { data, txs }) }), ALL);

  it("Home shows the chain's balances, the rate, and what happened", async () => {
    const h = buildHome(await load());
    expect(h.availableUsdc).toBe(185);
    expect(h.availableLocal).toBe(277500);
    expect(h.setAsideUsdc).toBe(275);
    expect(h.pockets[0]).toMatchObject({ kind: "bills", balanceUsdc: 200, targetUsdc: 300, sharePercent: 40 });
    expect(h.pockets[1].targetUsdc).toBeUndefined();
    expect(h.pockets[4].sharePercent).toBe(30);
    expect(h.recentActivity.map((t) => t.direction)).toEqual(["out", "in", "in"]);
    expect(h.companion?.text).toBe("You received 500 USDC. Bills took 200 and tax 75, so 225 went to Spend.");
    expect(h.moneyIn.thisMonthUsdc).toBe(500);
    // CHANGED (step 2): each month carries its YYYY-MM key, so its bar opens that month in Activity
    expect(h.moneyIn.months.at(-1)).toEqual({ key: "2026-12", label: "Dec", usdc: 500 });
    expect(h.moneyIn.months.at(-2)).toEqual({ key: "2026-11", label: "Nov", usdc: 100 });
    expect(h.moneyIn.changePercent).toBe(400);
    // CHANGED: the year total became the monthly average (Joshua, 14 Dec): 100 in Nov and 500 in Dec, from Nov on
    expect(h.moneyIn.averageUsdc).toBe(300);
    expect(h.moneyIn.thisMonthLabel).toBe("December");
    // never fake the locked or unsourced parts
    expect(h.walletFlags).toBeNull();
    expect(h.digest).toBeNull();
    expect(h.goalAlert).toBeNull();
  });

  it("a payment straight to the address is unsorted until the user tags it", async () => {
    const h1 = buildHome(await load());
    expect(h1.arrived).toMatchObject({ count: 2, amountUsdc: 600 });
    const tagged = await loadContext(deps({ reader: reader(ADA, { data, txs }), tags: [{ signature: sig(12), what: null, group: null, sortedAs: "refund" }] as never }), ALL);
    const h2 = buildHome(tagged);
    expect(h2.arrived).toMatchObject({ count: 1, amountUsdc: 500 });
    const item = buildActivity(tagged).items.find((t) => t.id === `${sig(12)}:0`)!;
    expect(item).toMatchObject({ sortedAs: "refund", detail: "A refund" });
    expect(item.unsorted).toBeUndefined();
  });

  it("Activity uses the price at the time, falls back to today's rate, and totals the month", async () => {
    const a = buildActivity(await load());
    const pay = a.items.find((t) => t.id === `${sig(11)}:0`)!;
    expect(pay).toMatchObject({ direction: "in", amountUsdc: 500, rateAtTime: 1400, localAtTime: 700000, wallet: `${PAYER.toBase58().slice(0, 4)}...${PAYER.toBase58().slice(-4)}`, split: { bills: 200, tax: 75, spend: 225 } });
    expect(pay.txUrl).toBe(`https://explorer.solana.com/tx/${sig(11)}?cluster=devnet`);
    expect(a.month).toMatchObject({ label: "December", inUsdc: 500, outUsdc: 40, keptUsdc: 460, lastMonthLabel: "November" });
    expect(a.month.keptChangePercent).toBe(360);
    const quiet = a.items.at(-1)!;
    expect(quiet).toMatchObject({ counterparty: "Pockets set up", amountUsdc: 0, direction: "move" });
    const noHist = buildActivity(await loadContext(deps({ reader: reader(ADA, { data, txs }), hist: null }), ALL));
    expect(noHist.items.find((t) => t.id === `${sig(11)}:0`)!.rateAtTime).toBe(1500);
  });

  it("Split shows the chain's shares, with Spend as the rest, and the last payment", async () => {
    const s = buildSplit(await load());
    expect(s.shares).toEqual({ bills: 40, tax: 15, goals: 10, buffer: 5, spend: 30 });
    expect(s.order).toEqual(["bills", "tax", "goals", "buffer"]);
    expect(s.last).toMatchObject({ usdc: 500, at: "2026-12-06" });
  });

  it("Me shows the account, the wallet and the join date", async () => {
    const m = buildMe(await load());
    expect(m).toMatchObject({ user: { name: "Ada Okafor", email: "ada@example.com" }, wallet: ADA.toBase58(), network: "devnet", joined: "2026-10-02" });
  });
});

describe("invoices on Home and Activity", () => {
  const invId = "0b0d9d2e-5d5a-4a3c-9d57-1f6f3f0c7a11";
  const bytes = Uint8Array.from(invId.replace(/-/g, "").match(/../g)!, (b) => parseInt(b, 16));
  const inv = (id: string, number: string, total: number, due: string, status: "waiting" | "draft" = "waiting") =>
    ({ id, number, client: { name: "Halden Studio", email: "h@x.co" }, lineItems: [], currency: "USD", total, dueDate: due, issuedAt: null, status, note: null, reminders: true, lastReminderAt: null }) as never;
  const txs: FakeTx[] = [{ signature: sig(20), blockTime: T("2026-12-06T09:14:00Z"), events: [paymentSplit(ADA_PROFILE, PAYER, bytes, [500_000000n, 0n, 0n, 0n, 0n, 500_000000n])] }];
  const data = profileData(ADA, { balances: [0n, 0n, 0n, 0n, 500_000000n] });

  // CHANGED: the invoices' chain accounts (INV-0012 paid, INV-0013 and INV-0014 open), since Home now counts an invoice
  // as waiting only while the chain has it open
  const invAcct = (id: string, amount: bigint, status: number) => {
    const a = new Uint8Array(8 + 32 + 16 + 8 + 1 + 1 + 1);
    a.set(INVOICE_DISCRIMINATOR, 0);
    a.set(ADA_PROFILE.toBytes(), 8);
    a.set(onchainInvoiceId(id), 40);
    new DataView(a.buffer).setBigUint64(56, amount, true);
    a[64] = status;
    return [invoicePda(ADA_PROFILE, onchainInvoiceId(id))[0].toBase58(), a] as const;
  };
  const onChain = new Map([
    invAcct(invId, 500_000000n, INVOICE_PAID),
    invAcct("11111111-1111-4111-8111-111111111111", 100_000000n, INVOICE_OPEN),
    invAcct("22222222-2222-4222-8222-222222222222", 50_000000n, INVOICE_OPEN),
  ]);

  it("names a paid invoice's client, and counts only unpaid waiting invoices", async () => {
    const c = await loadContext(
      deps({ reader: reader(ADA, { data, txs, invoices: onChain }), invoices: [inv(invId, "INV-0012", 500, "2026-12-01"), inv("11111111-1111-4111-8111-111111111111", "INV-0013", 100, "2026-12-01"), inv("22222222-2222-4222-8222-222222222222", "INV-0014", 50, "2027-01-01"), inv("33333333-3333-4333-8333-333333333333", "INV-0015", 10, "2026-12-01", "draft")] as never }),
      ALL,
    );
    const a = buildActivity(c).items[0];
    expect(a).toMatchObject({ counterparty: "Halden Studio", detail: "Invoice INV-0012", invoiceId: "INV-0012" });
    expect(a.unsorted).toBeUndefined();
    const h = buildHome(c);
    expect(h.invoices).toEqual({ waiting: 2, overdue: 1, waitingUsdc: 150, waitingLocal: 225000 });
    expect(h.companion?.text).toBe("You received 500 USDC from Halden Studio. All of it went to Spend.");
    expect(h.arrived).toBeNull();
  });
});

describe("failures are plain", () => {
  it("a missing rate stops the load with a readable reason", async () => {
    const d = deps({ reader: reader(ADA) });
    d.rate = async () => ({ ok: false, reason: "We couldn’t get today’s exchange rate just now." });
    await expect(loadContext(d, ALL)).rejects.toThrow("We couldn’t get today’s exchange rate just now.");
  });
  it("a settings failure stops the load with its own reason", async () => {
    const d = deps({ reader: reader(ADA) });
    d.profile = async () => ({ ok: false, reason: "You're signed out. Sign in again to continue." });
    await expect(loadContext(d, ALL)).rejects.toThrow("signed out");
  });
  it("does not look up prices for events it will not show", async () => {
    const d = deps({ reader: reader(ADA, { data: profileData(ADA), txs: [{ signature: sig(30), blockTime: 1_700_000_000, events: [paymentSplit(ADA_PROFILE, PAYER, null, [1_000000n, 0n, 0n, 0n, 0n, 1_000000n])] }] }) });
    const spy = vi.spyOn(d, "historicalRate");
    await loadContext(d, { history: true });
    expect(spy).not.toHaveBeenCalled();
  });
});
