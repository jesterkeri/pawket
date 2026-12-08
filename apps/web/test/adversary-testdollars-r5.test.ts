// Adversary round 5 against test dollars. Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { getTransactionDecoder } from "@solana/kit";
import { Keypair, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcChain } from "../src/lib/testdollars/chain";
import { DEVNET_GENESIS_HASH } from "../src/lib/testdollars/config";
import { grantSignup } from "../src/lib/testdollars/grant";
import { storeOver } from "../src/lib/testdollars/store";
import { Rig, addUser, clearDb, freshDb, newWallet, pgRpc } from "./testdollars-env";

const session = vi.fn();
vi.mock("@/lib/data/shared", () => ({ session: () => session() }));

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("once per person: one per email, ever", () => {
  it("addresses that reach the same inbox (plus tags, gmail dots) do not each earn a sign-up grant", async () => {
    // The email link is enabled, so a person can sign in with any address that lands in their one inbox.
    const aliases = ["tester@gmail.com", "tester+a@gmail.com", "tester+b@gmail.com", "t.ester@gmail.com", "tester@googlemail.com"];
    for (const email of aliases) {
      const user = await addUser(db, newWallet(), email);
      await grantSignup(rig.deps(), user);
    }
    // one person, one inbox: at most one 50
    expect(rig.supply()).toBeLessThanOrEqual(BigInt(50_000_000));
  });
});

describe("a grant whose reservation never landed can be asked for again", () => {
  it("a reservation that lands after the request gave up (database slow, not dead) does not block the account forever", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const real = pgRpc(db);
    let late: Promise<unknown> | null = null;
    // The call times out for the server, but the database still runs it a moment later.
    const slow = storeOver(async (fn, args) => {
      if (fn === "claim_signup_grant") {
        late = new Promise((r) => setTimeout(r, 200)).then(() => real(fn, args));
        throw new Error("timeout");
      }
      return real(fn, args);
    });
    const first = await grantSignup({ ...rig.deps(), store: slow }, user);
    expect(first.ok).toBe(false);
    await late;
    // nothing was ever sent, so the person must still be able to get their 50
    const again = await grantSignup(rig.deps(), user);
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
  });
});

describe("a grant that may have minted is never paid twice", () => {
  it("a node that lands the transaction but names a different signature does not get the grant given back", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const bogus = bs58.encode(new Uint8Array(64).fill(7));
    let height = 10;
    const landed = new Set<string>();
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body));
      const answer = (m: string, p: unknown[]): unknown => {
        if (m === "getGenesisHash") return DEVNET_GENESIS_HASH;
        if (m === "getLatestBlockhash") return { context: { slot: 1 }, value: { blockhash: rig.svm.latestBlockhash(), lastValidBlockHeight: 1000 } };
        if (m === "sendTransaction") {
          const raw = new Uint8Array(Buffer.from(p[0] as string, "base64"));
          rig.svm.sendTransaction(getTransactionDecoder().decode(raw));
          rig.svm.expireBlockhash();
          landed.add(bs58.encode(Transaction.from(raw).signature as Uint8Array));
          return bogus; // the node answers with a signature that is not the transaction's own
        }
        // (setup, added with the round-10 fix: the code reads height and slot together; same height, a current node)
        if (m === "getEpochInfo") return { epoch: 0, slotIndex: 1, slotsInEpoch: 432000, absoluteSlot: 1, blockHeight: (height += 5000), transactionCount: null };
        if (m === "getBlockHeight") return (height += 5000);
        if (m === "getSignatureStatuses") {
          const sigs = p[0] as string[];
          return { context: { slot: 1 }, value: sigs.map((s) => (landed.has(s) ? { slot: 1, confirmations: null, err: null, confirmationStatus: "confirmed" } : null)) };
        }
        throw new Error(`unexpected ${m}`);
      };
      const one = (r: { id: number; method: string; params?: unknown[] }) => {
        try { return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) }; }
        catch { return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } }; }
      };
      return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
    });
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    await grantSignup(deps, user);
    await grantSignup(deps, user);
    expect(rig.balance(wallet) ?? BigInt(0)).toBeLessThanOrEqual(BigInt(50_000_000));
  }, 30_000);
});

describe("unhandled exceptions", () => {
  it("a mistyped RPC address makes the route answer in words, not throw", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    session.mockResolvedValue({ ok: true, data: { userId: user } });
    vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
    vi.stubEnv("SOLANA_RPC_URL", "api.devnet.solana.com");
    vi.stubEnv("TEST_DOLLAR_MINT_AUTHORITY_SECRET", JSON.stringify(Array.from(Keypair.generate().secretKey)));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-sentinel");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-sentinel");
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const res = await POST();
    expect(res.status).toBe(503);
  });
});
