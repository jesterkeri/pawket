// Test dollars round 2, the once-only marker (items 1, 2, 3, 7 and 10 of the round-2 design), against a real SVM
// (LiteSVM) for the transactions and a real Postgres (PGlite) for the grants.
import type { PGlite } from "@electric-sql/pglite";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { SystemInstruction, SystemProgram, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { createHash } from "node:crypto";
import { FailedTransactionMetadata } from "litesvm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMintTransaction, markerFor, proveMarker, rpcChain, type Chain } from "../src/lib/testdollars/chain";
import * as config from "../src/lib/testdollars/config";
import { grantForInvoice } from "../src/lib/testdollars/grant";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addInvoice, addUser, clearDb, freshDb, newWallet, stubNode, grantSignupFor, walletAccountOf } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const FIFTY = BigInt(50_000_000);
const rows = async () => (await db.query<Record<string, unknown>>("select * from public.test_dollar_grants order by created_at")).rows;
const aged = () => db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes', checked_at = now() - interval '6 minutes'");

/** Reserves a sign-up grant whose transaction is built but never sent, as a request that died after reserving. */
async function reserveUnsent(user: string, wallet: string, lastValid: number) {
  const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
  const built = buildMintTransaction(rig.authority, new PublicKey(wallet), FIFTY, rig.svm.latestBlockhash(), marker, await rig.chain.markerRent());
  const claim = await rig.deps().store.claimSignup(user, wallet, FIFTY, built.signature, marker.address.toBase58(), crypto.randomUUID(), lastValid);
  expect(claim.outcome).toBe("ok");
  await aged();
  return { built, marker };
}

describe("item 1: the marker is created in the same transaction as the mint", () => {
  it("the seed is the first 32 hex characters of sha256('pawket-test-dollars:' + kind + ':' + id), the invoice id lower-cased, base the authority, owner the System Program", async () => {
    const id = "0F1E2D3C-4B5A-4978-8695-A4B3C2D1E0F9";
    const seed = (kind: string, e: string) => createHash("sha256").update(`pawket-test-dollars:${kind}:${e}`).digest("hex").slice(0, 32);
    const inv = await markerFor(rig.authority.publicKey, { kind: "invoice", id });
    expect(inv.seed).toBe(seed("invoice", id.toLowerCase()));
    expect(inv.seed).toMatch(/^[0-9a-f]{32}$/);
    expect(inv.address.toBase58()).toBe((await PublicKey.createWithSeed(rig.authority.publicKey, inv.seed, SystemProgram.programId)).toBase58());
    const sign = await markerFor(rig.authority.publicKey, { kind: "signup", id });
    expect(sign.seed).toBe(seed("signup", id.toLowerCase()));
    expect(sign.address.toBase58()).not.toBe(inv.address.toBase58());
    // the same entitlement always has the same address
    expect((await markerFor(rig.authority.publicKey, { kind: "invoice", id: id.toLowerCase() })).address.toBase58()).toBe(inv.address.toBase58());
  });

  // CHANGED (12 Dec, the sign-up deposit): a sign-up's transaction ends with the wallet's 0.02 devnet SOL.
  it("the mint transaction is, in order: transfer to the marker, allocate with seed (1 byte, System-owned), idempotent token account, mintToChecked, and for a sign-up the deposit to the wallet", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    let sent: Transaction | null = null;
    const deps = rig.deps();
    deps.chain = { ...rig.chain, sendAndConfirm: async (tx, lv, m) => { sent = tx; return rig.chain.sendAndConfirm(tx, lv, m); } };
    expect((await grantSignupFor(deps, user)).ok).toBe(true);
    const tx = sent as unknown as Transaction;
    const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
    expect(tx.instructions).toHaveLength(5);
    const [transfer, allocate, ata, mint, deposit] = tx.instructions;
    expect(SystemInstruction.decodeTransfer(deposit)).toMatchObject({ fromPubkey: rig.authority.publicKey, toPubkey: new PublicKey(wallet), lamports: BigInt(config.SIGNUP_DEPOSIT_LAMPORTS) });
    expect(SystemInstruction.decodeTransfer(transfer)).toMatchObject({ fromPubkey: rig.authority.publicKey, toPubkey: marker.address });
    expect(SystemInstruction.decodeAllocateWithSeed(allocate)).toMatchObject({
      accountPubkey: marker.address, basePubkey: rig.authority.publicKey, seed: marker.seed, space: 1, programId: SystemProgram.programId,
    });
    expect(ata.programId.toBase58()).toBe(ASSOCIATED_TOKEN_PROGRAM_ID.toBase58());
    expect(ata.data.length).toBe(1);
    expect(ata.data[0]).toBe(1); // CreateIdempotent
    expect(mint.programId.toBase58()).toBe(TOKEN_PROGRAM_ID.toBase58());
    expect(mint.data[0]).toBe(14); // MintToChecked
    expect(rig.markerExists(marker.address.toBase58())).toBe(true);
    expect(await rows()).toMatchObject([{ marker: marker.address.toBase58(), status: "confirmed" }]);
  });

  it("the marker's rent is read from the network, never assumed: whatever the network says is what is transferred", async () => {
    const user = await addUser(db, newWallet());
    let sent: Transaction | null = null;
    const deps = rig.deps();
    const min = await rig.chain.markerRent();
    deps.chain = { ...rig.chain, markerRent: async () => min + 4321, sendAndConfirm: async (tx, lv, m) => { sent = tx; return rig.chain.sendAndConfirm(tx, lv, m); } };
    expect((await grantSignupFor(deps, user)).ok).toBe(true);
    expect(SystemInstruction.decodeTransfer((sent as unknown as Transaction).instructions[0]).lamports).toBe(BigInt(min + 4321));
    // and the real chain asks the node for exactly one byte
    const node = stubNode(rig);
    expect(await rpcChain("http://127.0.0.1:1").markerRent()).toBe(min);
    expect(node.calls.find((c) => c.method === "getMinimumBalanceForRentExemption")?.params[0]).toBe(1);
  });

  it("a second transaction for the same entitlement fails atomically and mints nothing", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    expect(rig.supply()).toBe(FIFTY);
    const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
    // a different blockhash and amount, so it is a different transaction; same marker
    const second = buildMintTransaction(rig.authority, new PublicKey(wallet), BigInt(7_000_000), rig.svm.latestBlockhash(), marker, await rig.chain.markerRent());
    const before = rig.balance(wallet);
    const res = rig.svm.sendTransaction(getTransactionDecoder().decode(second.tx.serialize()));
    expect(res).toBeInstanceOf(FailedTransactionMetadata);
    expect(rig.supply()).toBe(FIFTY);
    expect(rig.balance(wallet)).toBe(before);
  });

  it("someone who sends lamports to the marker's address first cannot block the grant", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const marker = await markerFor(rig.authority.publicKey, { kind: "signup", id: user });
    rig.svm.airdrop(address(marker.address.toBase58()), lamports(BigInt(5_000_000)));
    expect(rig.markerExists(marker.address.toBase58())).toBe(false); // funded, but no data: not a marker
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    expect(rig.balance(wallet)).toBe(FIFTY);
    expect(rig.markerExists(marker.address.toBase58())).toBe(true);
  });

  it("a pay-page grant records its invoice's marker, and signup and invoice markers differ", async () => {
    const wallet = newWallet();
    const inv = await addInvoice(db, { total: "50" });
    const user = await addUser(db, wallet);
    expect((await grantForInvoice(rig.deps(), inv.toUpperCase(), wallet)).ok).toBe(true);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    const [pay] = (await rows()).filter((r) => r.kind === "pay");
    const [sign] = (await rows()).filter((r) => r.kind === "signup");
    expect(pay.marker).toBe(await rig.markerOf({ kind: "invoice", id: inv }));
    expect(sign.marker).toBe(await rig.markerOf({ kind: "signup", id: user }));
    expect(pay.marker).not.toBe(sign.marker);
  });
});

describe("item 2: only a finalized marker is success", () => {
  it("in a block but not final: the answer is not-confirmed, never sent, and an ask again says pending; once final it is confirmed", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    rig.finalized = false;
    const first = await grantSignupFor(rig.deps(), user);
    expect(first).toEqual({ ok: false, status: 502, message: MESSAGES.unconfirmed });
    expect((await rows())[0].status).toBe("claimed");
    expect(await grantSignupFor(rig.deps(), user)).toEqual({ ok: false, status: 409, message: MESSAGES.pending });
    expect(rig.sends).toBe(1);
    // it becomes final; the sweep (5 minutes later) confirms it, and only then does the person hear "already received"
    rig.finalized = true;
    await aged();
    expect(await grantSignupFor(rig.deps(), user)).toEqual({ ok: false, status: 409, message: MESSAGES.alreadySignup });
    expect((await rows())[0].status).toBe("confirmed");
    expect(rig.supply()).toBe(FIFTY);
  });

  it("the real chain reads the epoch and the marker at FINALIZED commitment, and polls until the marker is final", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    let final = false;
    setTimeout(() => (final = true), 1_500);
    const node = stubNode(rig, { finalized: () => final, lastValid: () => 100_000 });
    const r = await grantSignupFor({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user);
    expect(r).toMatchObject({ ok: true, amount: "50000000" });
    // CHANGED (Codex deposit r1 P1): the wallet account's read (at confirmed, so a new wallet counts) is not a marker read
    // CHANGED (Codex deposit r3 P1): the wallet's vault is read once too, at confirmed, before the grant is reserved
    const walletReads = node.calls.filter((c) => c.method === "getAccountInfo" && (c.params[0] === walletAccountOf(wallet) || c.params[0] === wallet));
    expect(walletReads.map((c) => (c.params[1] as { commitment: string }).commitment)).toEqual(["confirmed", "confirmed"]);
    const reads = node.calls.filter((c) => c.method === "getAccountInfo" && c.params[0] !== walletAccountOf(wallet) && c.params[0] !== wallet);
    expect(reads.length).toBeGreaterThan(1);
    for (const c of reads) expect((c.params[1] as { commitment: string }).commitment).toBe("finalized");
    for (const c of node.calls.filter((c) => c.method === "getEpochInfo")) expect(JSON.stringify(c.params)).toContain("finalized");
    expect(node.calls.some((c) => /Signature/.test(c.method))).toBe(false);
  }, 30_000);
});

describe("item 3: a reservation is given back only when the height is past AND the marker is absent at a slot at least where the height was seen", () => {
  const lastValid = 1000;
  const chainWith = (o: { height: number; slot?: number; readSlot?: number }): Pick<Chain, "finalizedHeight" | "markerAt"> => ({
    finalizedHeight: async () => ({ height: o.height, slot: o.slot ?? 7000 }),
    markerAt: async () => ({ exists: false, slot: o.readSlot ?? o.slot ?? 7000 }),
  });
  const marker = Keypair.generate().publicKey;

  it("proveMarker: expired needs both conditions; a present marker is landed whatever the heights are", async () => {
    expect(await proveMarker(chainWith({ height: 1001 }), marker, lastValid)).toBe("expired");
    expect(await proveMarker(chainWith({ height: 1000 }), marker, lastValid)).toBe("unknown"); // not past
    expect(await proveMarker(chainWith({ height: 999 }), marker, lastValid)).toBe("unknown");
    expect(await proveMarker(chainWith({ height: 5000, slot: 7000, readSlot: 6999 }), marker, lastValid)).toBe("unknown"); // lagging read
    expect(await proveMarker(chainWith({ height: 5000, slot: 7000, readSlot: 7000 }), marker, lastValid)).toBe("expired");
    expect(await proveMarker(chainWith({ height: 5000, slot: 7000, readSlot: 8000 }), marker, lastValid)).toBe("expired");
    expect(await proveMarker({ finalizedHeight: async () => ({ height: 1, slot: 1 }), markerAt: async () => ({ exists: true, slot: 1 }) }, marker, lastValid)).toBe("landed");
    expect(await proveMarker({ finalizedHeight: async () => ({ height: NaN, slot: 1 }), markerAt: async () => ({ exists: false, slot: 1 }) }, marker, lastValid)).toBe("unknown");
    expect(await proveMarker({ finalizedHeight: async () => ({ height: 5000, slot: 1 }), markerAt: async () => ({ exists: undefined as never, slot: 1 }) }, marker, lastValid)).toBe("unknown");
    await expect(proveMarker({ finalizedHeight: async () => { throw new Error("down"); }, markerAt: async () => ({ exists: false, slot: 1 }) }, marker, lastValid)).rejects.toThrow();
  });

  it("the sweep keeps a stale reservation while the height is not past, however long it has been", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    await reserveUnsent(user, wallet, lastValid);
    rig.height = 1000;
    await grantSignupFor(rig.deps(), await addUser(db, newWallet()));
    expect((await rows()).filter((r) => r.user_id === user)).toHaveLength(1);
  });

  it("the sweep keeps it when the height is past but the marker read comes from a node behind the one that gave the height", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    await reserveUnsent(user, wallet, lastValid);
    rig.height = 5000;
    rig.readSlot = 4999;
    await grantSignupFor(rig.deps(), await addUser(db, newWallet()));
    expect((await rows()).filter((r) => r.user_id === user)).toHaveLength(1);
    expect(rig.reads.at(-1)?.minSlot).toBe(5000); // the read asked for at least the slot the height was seen at
  });

  it("the sweep gives it back only when both hold, and then a retry grants (the rest of the sweep still runs)", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    await reserveUnsent(user, wallet, lastValid);
    rig.height = 5000;
    await grantSignupFor(rig.deps(), await addUser(db, newWallet()));
    expect((await rows()).filter((r) => r.user_id === user)).toHaveLength(0);
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    expect(rig.balance(wallet)).toBe(FIFTY);
  });

  it("a landed marker is confirmed even when the height is past and the node lags", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const { built } = await reserveUnsent(user, wallet, lastValid);
    rig.svm.sendTransaction(getTransactionDecoder().decode(built.tx.serialize()));
    rig.height = 5000;
    await grantSignupFor(rig.deps(), await addUser(db, newWallet()));
    expect((await rows()).find((r) => r.user_id === user)?.status).toBe("confirmed");
  });

  it("no signature-history reasoning is left: no outcomes, no tip, no canary", () => {
    expect("outcomes" in rig.chain).toBe(false);
    expect("tip" in rig.chain).toBe(false);
    expect("HISTORY_CANARY" in config).toBe(false);
    const real = rpcChain("http://127.0.0.1:1");
    // CHANGED (Codex deposit r1 P1): passkeyWallet added, a wallet account read, no history
    expect(Object.keys(real).sort()).toEqual(["finalizedHeight", "genesisHash", "latestBlockhash", "markerAt", "markerRent", "passkeyWallet", "sendAndConfirm"]);
  });
});

describe("item 7: distinct grants never share a signature", () => {
  it("a sign-up and a pay-page transaction for one wallet, amount and blockhash differ, and both are reserved and both land", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const inv = await addInvoice(db, { total: "50" });
    const bh = rig.svm.latestBlockhash();
    const rent = await rig.chain.markerRent();
    const a = buildMintTransaction(rig.authority, new PublicKey(wallet), FIFTY, bh, await markerFor(rig.authority.publicKey, { kind: "signup", id: user }), rent);
    const b = buildMintTransaction(rig.authority, new PublicKey(wallet), FIFTY, bh, await markerFor(rig.authority.publicKey, { kind: "invoice", id: inv }), rent);
    expect(a.signature).not.toBe(b.signature);
    const store = rig.deps().store;
    const m = (e: { kind: "signup" | "invoice"; id: string }) => rig.markerOf(e);
    expect((await store.claimSignup(user, wallet, FIFTY, a.signature, await m({ kind: "signup", id: user }))).outcome).toBe("ok");
    expect((await store.claimPay(inv, wallet, FIFTY, b.signature, await m({ kind: "invoice", id: inv }), config.MAX_PAY_GRANT, config.GLOBAL_DAILY_CAP)).outcome).toBe("ok");
    await db.query("truncate public.test_dollar_grants");
    expect((await grantSignupFor(rig.deps(), user)).ok).toBe(true);
    expect((await grantForInvoice(rig.deps(), inv, wallet)).ok).toBe(true);
    expect(rig.balance(wallet)).toBe(BigInt(100_000_000));
  });

  it("the unique index on the signature stays, and says what it is for", async () => {
    const user = await addUser(db, newWallet());
    const store = rig.deps().store;
    await store.claimSignup(user, (await db.query<{ address: string }>("select address from public.wallets where user_id = $1", [user])).rows[0].address, FIFTY, "S".repeat(88), newWallet());
    await expect(
      db.query(
        // setup: a marker since round 3, when every grant must have one, so only the signature clashes
        "insert into public.test_dollar_grants (kind, invoice_id, wallet, amount, signature, marker, request_id, last_valid_height) values ('pay', gen_random_uuid(), $1, 1, $2, $3, gen_random_uuid(), 1)",
        [newWallet(), "S".repeat(88), newWallet()],
      ),
    ).rejects.toThrow(/duplicate key/);
    const { rows: c } = await db.query<{ d: string }>("select obj_description('public.test_dollar_grants_signature'::regclass, 'pg_class') as d");
    expect(c[0].d).toMatch(/genuine duplicate/);
  });
});

describe("item 10: finalized polling fits the budget, and every request ends and never throws", () => {
  it("a node that never finalizes: the request ends with the chain's budget (3 s here), says not-confirmed, and leaves the reservation for the sweep", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    stubNode(rig, { finalized: () => false, lastValid: () => 100_000 });
    const t = Date.now();
    const r = await grantSignupFor({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1", performance.now() + 3_000) }, user);
    expect(Date.now() - t).toBeLessThan(8_000);
    expect(r).toEqual({ ok: false, status: 502, message: MESSAGES.unconfirmed });
    expect((await rows()).map((x) => x.status)).toEqual(["claimed"]);
    // later the marker is final and the sweep confirms it
    vi.unstubAllGlobals();
    await aged();
    expect(await grantSignupFor(rig.deps(), user)).toEqual({ ok: false, status: 409, message: MESSAGES.alreadySignup });
  }, 30_000);

  it("a chain that throws at every step still answers in words and never throws", async () => {
    const boom = async () => { throw new Error("boom"); };
    const broken: Chain = { genesisHash: async () => rig.genesis, latestBlockhash: boom, markerRent: boom, passkeyWallet: boom, sendAndConfirm: boom, finalizedHeight: boom, markerAt: boom };
    const user = await addUser(db, newWallet());
    expect(await grantSignupFor({ ...rig.deps(), chain: broken }, user)).toEqual({ ok: false, status: 503, message: MESSAGES.busy });
    expect(await grantForInvoice({ ...rig.deps(), chain: broken }, await addInvoice(db), newWallet())).toEqual({ ok: false, status: 503, message: MESSAGES.busy });
    expect(await rows()).toHaveLength(0);
  });
});

describe("item 8 at the library level: unavailable comes before every other answer", () => {
  it("on another network, a malformed invoice or wallet is answered unavailable, not as a bad request", async () => {
    rig.genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
    for (const [inv, w] of [["nope", newWallet()], [await addInvoice(db), "nope"], [null, null]] as const) {
      expect(await grantForInvoice(rig.deps(), inv, w)).toEqual({ ok: false, status: 503, message: MESSAGES.unavailable });
    }
    expect(rig.sends).toBe(0);
  });
});
