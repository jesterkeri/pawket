// Codex step 2 round 1: a successful transaction the node gives back without its inner instructions (where the
// program's events are) is asked again, never passed over; and a cursor must be a real 64-byte signature.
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

import { loadActivity, loadMoreActivity } from "../src/lib/services/read/actions";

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

const noInner = (deps: Deps, target: string, times: number) => {
  const real = deps.reader.getTransaction.bind(deps.reader);
  let left = times;
  const asked: string[] = [];
  deps.reader.getTransaction = (async (s: string, o: never) => {
    asked.push(s);
    const r = (await real(s, o)) as { meta: Record<string, unknown> };
    if (s === target && left-- > 0) return { ...r, meta: { ...r.meta, innerInstructions: undefined } } as never;
    return r as never;
  }) as never;
  return asked;
};

describe("Codex paging r1 P1: a payment without its inner instructions", () => {
  const txs: Tx[] = Array.from({ length: 30 }, (_, i) => ({ signature: sig(i), blockTime: T("2026-12-12T09:00:00Z") - i * 3600, events: [straightPayment(5_000000n)] }));

  it("is asked again, and shown exactly once when the node then gives it whole", async () => {
    const deps = fakeDeps(txs);
    const asked = noInner(deps, sig(2), 1);
    holder.deps = deps;
    const act = await loadActivity();
    expect(act.ok).toBe(true);
    expect(act.ok && act.data.items.filter((t) => t.id.startsWith(`${sig(2)}:`)).length).toBe(1);
    expect(asked.filter((s) => s === sig(2)).length).toBe(2);
  });

  it("fails the read in plain English when it stays incomplete, never a page without it", async () => {
    const deps = fakeDeps(txs);
    noInner(deps, sig(25), 99);
    holder.deps = deps;
    const act = await loadActivity();
    expect(act.ok).toBe(false);
    expect(!act.ok && act.reason).toMatch(/couldn’t/);
  });
});

describe("Codex paging r1 P3: a cursor that is not a 64-byte signature", () => {
  it("is refused before any read", async () => {
    const deps = fakeDeps(txs30());
    let reads = 0;
    const real = deps.reader.getSignaturesForAddress.bind(deps.reader);
    deps.reader.getSignaturesForAddress = (async (...a: never[]) => (reads++, real(...(a as [never, never])))) as never;
    holder.deps = deps;
    const short = bs58.encode(Uint8Array.from({ length: 48 }, () => 9)); // base58 alphabet, 64+ characters, wrong length
    expect(short.length).toBeGreaterThanOrEqual(64);
    const r = await loadMoreActivity(short);
    expect(r.ok).toBe(false);
    expect(reads).toBe(0);
  });
});

function txs30(): Tx[] {
  return Array.from({ length: 30 }, (_, i) => ({ signature: sig(i), blockTime: T("2026-12-12T09:00:00Z") - i * 3600, events: [straightPayment(5_000000n)] }));
}
