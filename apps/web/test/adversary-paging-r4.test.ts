// Adversary round 4 on Activity paging and Home's six months (diff 2d35dae..3f993a5).
// Fixtures: a fake chain reader with hand-encoded real byte layouts (same encoders as services-read.test.ts and
// adversary-paging-r3.test.ts) that honours `before` and `limit` like getSignaturesForAddress does. The real server
// actions (loadHome, loadActivity) run against it; only realDeps is replaced.
import bs58 from "bs58";
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import {
  EVENT_IX_TAG,
  PROFILE_DISCRIMINATOR,
  PROGRAM_ID,
  DEVNET_MINT,
  U64_MAX,
  discriminator,
  eventAuthorityPda,
  profilePda,
  vaultPda,
} from "@pawket/pockets-client";
import type { ChainReader } from "../src/lib/services/read/chain";
import type { Deps } from "../src/lib/services/read/load";

const holder = vi.hoisted(() => ({ deps: null as unknown }));
vi.mock("../src/lib/services/read/deps", () => ({ realDeps: () => holder.deps }));

import { loadActivity, loadHome } from "../src/lib/services/read/actions";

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
const event = (name: string, body: Uint8Array) => cat(EVENT_IX_TAG, discriminator(`event:${name}`), body);

const OWNER = Keypair.generate().publicKey;
const PAYER = Keypair.generate().publicKey;
const [PROFILE] = profilePda(OWNER);
const [VAULT] = vaultPda(PROFILE);
const [AUTHORITY] = eventAuthorityPda();
const T = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const NOW = new Date("2026-12-12T10:00:00Z");
const sig = (n: number) => bs58.encode(Uint8Array.from({ length: 64 }, (_, i) => (i === 0 ? (n % 250) + 1 : i === 1 ? Math.floor(n / 250) + 1 : 7)));

const profileData = () =>
  cat(
    PROFILE_DISCRIMINATOR,
    OWNER.toBytes(),
    DEVNET_MINT.toBytes(),
    VAULT.toBytes(),
    ...[4000, 1500, 1000, 500].map(u16),
    Uint8Array.from([0, 1, 2, 3]),
    ...[U64_MAX, U64_MAX, U64_MAX, U64_MAX].map(u64),
    ...[0n, 0n, 0n, 0n, 0n].map(u64),
    u32(0),
    u32(0),
    Uint8Array.from([255, 255]),
  );
// no invoice: a payment sent straight to the address (it asks "What is it?")
const straightPayment = (amount: bigint) =>
  event("PaymentSplit", cat(PROFILE.toBytes(), Uint8Array.from([0]), PAYER.toBytes(), u64(amount), u64(0n), u64(0n), u64(0n), u64(0n), u64(amount), u32(0)));
const withdrawn = (amount: bigint) => event("Withdrawn", cat(PROFILE.toBytes(), Uint8Array.from([4]), OWNER.toBytes(), u64(amount)));

type Tx = { signature: string; blockTime: number; events: Uint8Array[] };

function fakeDeps(txs: Tx[]): Deps {
  const reader = {
    getAccountInfo: async () => ({ data: profileData(), owner: PROGRAM_ID }),
    getTokenAccountBalance: async () => ({ value: { amount: "0" } }),
    getSignaturesForAddress: async (_k: unknown, o: { limit: number; before?: string }) => {
      const start = o.before ? txs.findIndex((t) => t.signature === o.before) + 1 : 0;
      return txs.slice(start, start + o.limit).map((t) => ({ signature: t.signature, err: null, blockTime: t.blockTime }));
    },
    getTransaction: async (s: string) => {
      const t = txs.find((x) => x.signature === s)!;
      const keys: PublicKey[] = [OWNER, PROFILE, PROGRAM_ID, AUTHORITY];
      return {
        blockTime: t.blockTime,
        transaction: { message: { getAccountKeys: () => ({ keySegments: () => [keys] }) } },
        meta: {
          err: null,
          loadedAddresses: undefined,
          innerInstructions: [{ index: 0, instructions: t.events.map((e) => ({ programIdIndex: 2, accounts: [3], data: bs58.encode(e) })) }],
        },
      } as never;
    },
  } as unknown as ChainReader;
  return {
    reader,
    now: () => NOW,
    wallet: async () => ({ ok: true, data: OWNER.toBase58() }),
    profile: async () => ({ ok: true, data: null }),
    tags: async () => ({ ok: true, data: [] }),
    invoices: async () => ({ ok: true, data: [] }),
    user: async () => ({ ok: true, data: { name: "Ada", email: "ada@example.com", createdAt: null } }),
    rate: async () => ({ ok: true, data: { usdcToLocal: 1, source: "CoinGecko" as const, at: "" } }),
    historicalRate: async () => null,
  };
}

describe("the bell's 'Money arrived' on Home, and the Activity page it opens", () => {
  it("Activity's first load holds the payment the bell names (Home reads six months, Activity two)", async () => {
    // 25 withdrawals in December, then a payment sent straight to the address on 15 September, then 4 older ones.
    // Home (since 1 July) sees the September payment as "not sorted yet"; Activity (since 1 November, at least 20) stops
    // after the 25 December rows, so /activity#<that payment> opens nothing and its "Money arrived" note never lists it.
    const txs: Tx[] = [
      ...Array.from({ length: 25 }, (_, i) => ({ signature: sig(i), blockTime: T("2026-12-12T09:00:00Z") - i * 3600, events: [withdrawn(1_000000n)] })),
      { signature: sig(25), blockTime: T("2026-09-15T10:00:00Z"), events: [straightPayment(80_000000n)] },
      ...Array.from({ length: 4 }, (_, i) => ({ signature: sig(26 + i), blockTime: T("2026-09-10T10:00:00Z") - i * 3600, events: [withdrawn(1_000000n)] })),
    ];
    holder.deps = fakeDeps(txs);
    const home = await loadHome();
    expect(home.ok).toBe(true);
    if (!home.ok) return;
    expect(home.data.arrived, "control: Home counts the September payment as arrived money").not.toBeNull();
    const bellHref = `/activity#${home.data.arrived!.id}`;
    const act = await loadActivity();
    expect(act.ok).toBe(true);
    if (!act.ok) return;
    expect(
      act.data.items.map((t) => t.id),
      `the bell links to ${bellHref}, but Activity's first load does not hold that payment, so nothing opens`,
    ).toContain(home.data.arrived!.id);
  });
});

describe("a transaction the node lists and answers for, but with no execution record (meta null)", () => {
  it("is not silently passed over by a page whose cursor moves on", async () => {
    const txs: Tx[] = Array.from({ length: 30 }, (_, i) => ({ signature: sig(i), blockTime: T("2026-12-12T09:00:00Z") - i * 3600, events: [straightPayment(5_000000n)] }));
    const deps = fakeDeps(txs);
    const real = deps.reader.getTransaction.bind(deps.reader);
    // the 3rd newest is listed as a success, but the node answers it with a transaction whose meta is null
    deps.reader.getTransaction = (async (s: string, o: never) => {
      const r = await real(s, o);
      return s === sig(2) ? ({ ...r, meta: null } as never) : r;
    }) as never;
    holder.deps = deps;
    const act = await loadActivity();
    // either the read says so in plain English, or the payment is in the rows
    const shown = act.ok && act.data.items.some((t) => t.id.startsWith(`${sig(2)}:`));
    expect(!act.ok || shown, "the listed transaction's payment is neither shown nor reported as unreadable").toBe(true);
  });
});
