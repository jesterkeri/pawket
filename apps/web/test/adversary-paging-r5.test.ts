// Adversary round 5 on Activity paging and Home's six months (diff 2d35dae..e16845a).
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

import { loadActivity, loadHome, loadMoreActivity } from "../src/lib/services/read/actions";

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


// mulberry32
const rng = (a: number) => () => {
  a |= 0; a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe("fuzz: paging", () => {
  it("every transaction exactly once, in order, cursor ends exactly when history does", async () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const n = Math.floor(r() * 130) + (r() < 0.3 ? 190 : 0);
      let bt = T("2026-12-12T09:00:00Z");
      const txs: Tx[] = Array.from({ length: n }, (_, i) => {
        bt -= Math.floor(r() * (r() < 0.2 ? 20 * 86400 : 86400));
        const k = Math.floor(r() * 3);
        return { signature: sig(i), blockTime: bt, events: Array.from({ length: k }, () => withdrawn(1_000000n)) };
      });
      holder.deps = fakeDeps(txs);
      const first = await loadActivity();
      if (!first.ok) throw new Error(`seed ${seed}: ${first.reason}`);
      const rows = [...first.data.items];
      let next = first.data.next ?? null;
      let guard = 0;
      while (next && guard++ < 50) {
        const more = await loadMoreActivity(next);
        if (!more.ok) throw new Error(`seed ${seed}: ${more.reason}`);
        rows.push(...more.data.items);
        next = more.data.next;
      }
      const want = txs.flatMap((t) => t.events.map((_, i) => `${t.signature}:${i}`));
      expect(rows.map((x) => x.id), `seed ${seed} n ${n}`).toEqual(want);
    }
  }, 120_000);
});

// The Home vs Activity local-total test of this round is archived at .claude/reviews/paging/ (a stated limit: Home
// prices 8 payment hours, Activity 40; fix after 15 Dec).
