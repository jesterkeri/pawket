// Pawket's fee relayer (lib/relay): what its sponsor key will sign, and how the route answers LazorKit's SDK.
// Fixtures are real LazorKit v2 transactions: two the old LazorKit relayer paid on devnet (a passkey execute, a wallet
// creation), and two built with LazorKit's own client (create + execute, and one whose inner step tries to pay from the
// fee payer, which LazorKit's program refuses: "`from` account must sign", checked by simulation on 15 Dec).
import { readFileSync } from "node:fs";
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { describe, expect, it, vi } from "vitest";
import { MAX_CU_PRICE, UnsafeToRelay, assertRelaySafe } from "../src/lib/relay/check";
import { MAX_SPEND_LAMPORTS, handleRelay, parseRpc, type RelayDeps } from "../src/lib/relay/relay";

const fx = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/relay/${name}.json`, import.meta.url), "utf8")) as { tx: string; payer?: string };
const load = (b64: string) => VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
const payerOf = (tx: VersionedTransaction) => tx.message.staticAccountKeys[0]!;

// the fee payer the built fixtures were made for: Keypair.fromSeed(32 bytes of 7)
const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const createExecute = fx("create-execute");
const innerSpends = fx("inner-spends-payer");
const passkeyExecute = load(fx("passkey-execute-2eEo3Gp4").tx);
const legacyCreate = load(fx("create-legacy-5P661iPP").tx);

/** The built create + execute, its instructions changed by `edit` and compiled again with the same payer. */
function rebuilt(edit: (ixs: TransactionInstruction[]) => TransactionInstruction[], luts: AddressLookupTableAccount[] = []): VersionedTransaction {
  const tx = load(createExecute.tx);
  const m = TransactionMessage.decompile(tx.message);
  const msg = new TransactionMessage({ payerKey: SPONSOR.publicKey, recentBlockhash: m.recentBlockhash, instructions: edit(m.instructions) });
  return new VersionedTransaction(msg.compileToV0Message(luts));
}

describe("what the relayer signs (assertRelaySafe)", () => {
  it("accepts LazorKit's own transactions: a passkey execute, a wallet creation, and create + execute", () => {
    expect(() => assertRelaySafe(passkeyExecute, payerOf(passkeyExecute))).not.toThrow();
    expect(() => assertRelaySafe(legacyCreate, payerOf(legacyCreate))).not.toThrow();
    expect(createExecute.payer).toBe(SPONSOR.publicKey.toBase58());
    expect(() => assertRelaySafe(load(createExecute.tx), SPONSOR.publicKey)).not.toThrow();
  });

  it("refuses a transaction whose fee payer is not the relayer", () => {
    expect(() => assertRelaySafe(passkeyExecute, SPONSOR.publicKey)).toThrow(UnsafeToRelay);
  });

  it("refuses an instruction for any other program, including a plain transfer from the relayer", () => {
    const memo = new TransactionInstruction({ programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), keys: [], data: Buffer.from("x") });
    expect(() => assertRelaySafe(rebuilt((ixs) => [...ixs, memo]), SPONSOR.publicKey)).toThrow(/another program/);
    const steal = SystemProgram.transfer({ fromPubkey: SPONSOR.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 });
    expect(() => assertRelaySafe(rebuilt((ixs) => [...ixs, steal]), SPONSOR.publicKey)).toThrow(UnsafeToRelay);
  });

  it("refuses the relayer named anywhere in a LazorKit instruction but its payer slot", () => {
    const moved = rebuilt((ixs) => ixs.map((ix, i) => (i === 1 ? new TransactionInstruction({ ...ix, keys: [...ix.keys.slice(1), ix.keys[0]!] }) : ix)));
    expect(() => assertRelaySafe(moved, SPONSOR.publicKey)).toThrow(/outside LazorKit's payer/);
    const twice = rebuilt((ixs) => ixs.map((ix, i) => (i === 1 ? new TransactionInstruction({ ...ix, keys: [...ix.keys, ix.keys[0]!] }) : ix)));
    expect(() => assertRelaySafe(twice, SPONSOR.publicKey)).toThrow(/outside LazorKit's payer/);
  });

  it("caps the compute price the relayer pays, and allows a compute limit", () => {
    const ok = rebuilt((ixs) => [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: MAX_CU_PRICE }), ...ixs]);
    expect(() => assertRelaySafe(ok, SPONSOR.publicKey)).not.toThrow();
    const dear = rebuilt((ixs) => [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: MAX_CU_PRICE + 1 }), ...ixs]);
    expect(() => assertRelaySafe(dear, SPONSOR.publicKey)).toThrow(/compute budget/);
  });

  it("refuses a transaction with no LazorKit instruction, and one using an address lookup table", () => {
    expect(() => assertRelaySafe(rebuilt(() => [ComputeBudgetProgram.setComputeUnitLimit({ units: 1 })]), SPONSOR.publicKey)).toThrow(/not a LazorKit/);
    const tx = load(createExecute.tx);
    const someKey = tx.message.staticAccountKeys[3]!;
    const lut = new AddressLookupTableAccount({ key: Keypair.generate().publicKey, state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: [someKey] } });
    expect(() => assertRelaySafe(rebuilt((ixs) => ixs, [lut]), SPONSOR.publicKey)).toThrow(/lookup tables/);
  });

  // CHANGED (Codex relay r1, R1): only CreateWallet (0) and Execute (4) are sponsored, and the relayer is named only as
  // their payer; the rent-returning operations this test let through before are refused
  it("sponsors only CreateWallet and Execute, with the relayer named only as their payer", () => {
    const LK = new PublicKey("57bTNWqtYTJbWuLWASKo6GqUTAK6oFDUR5c6hEc6V8nv");
    const k = () => Keypair.generate().publicKey;
    const lk = (disc: number, accounts: PublicKey[]) =>
      new TransactionInstruction({ programId: LK, keys: accounts.map((pubkey, i) => ({ pubkey, isSigner: i === 0, isWritable: true })), data: Buffer.from([disc]) });
    const tx = (ix: TransactionInstruction) => rebuilt(() => [ix]);
    const S = SPONSOR.publicKey;
    expect(() => assertRelaySafe(tx(lk(0, [S, k(), k(), k()])), S)).not.toThrow();
    expect(() => assertRelaySafe(tx(lk(4, [S, k(), k(), k()])), S)).not.toThrow();
    // every other LazorKit instruction, paid by the relayer and refunding to it or to anyone else
    for (const disc of [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 255]) {
      expect(() => assertRelaySafe(tx(lk(disc, [S, k(), k(), k(), k()])), S)).toThrow(/does not use/);
      expect(() => assertRelaySafe(tx(lk(disc, [S, k(), k(), k(), S])), S)).toThrow(UnsafeToRelay);
    }
    // CreateWallet or Execute naming the relayer anywhere but as payer
    expect(() => assertRelaySafe(tx(lk(4, [S, k(), k(), k(), S])), S)).toThrow(/outside LazorKit's payer/);
    expect(() => assertRelaySafe(tx(lk(0, [k(), S, k(), k()])), S)).toThrow(/outside LazorKit's payer/);
    // no data at all
    expect(() => assertRelaySafe(tx(new TransactionInstruction({ programId: LK, keys: [{ pubkey: S, isSigner: true, isWritable: true }], data: Buffer.alloc(0) })), S)).toThrow(/does not use/);
  });

  it("lets through the shape of an inner step that names the fee payer: LazorKit's program refuses it, and the simulation catches it", () => {
    // the payer is referenced through LazorKit's payer slot, which is all the static check can see
    expect(() => assertRelaySafe(load(innerSpends.tx), SPONSOR.publicKey)).not.toThrow();
  });
});

type Calls = { take: number; simulate: number; send: Uint8Array[] };
function deps(over: Partial<RelayDeps> = {}): { d: RelayDeps; calls: Calls } {
  const calls: Calls = { take: 0, simulate: 0, send: [] };
  const d: RelayDeps = {
    sponsor: SPONSOR,
    user: async () => ({ userId: "user-1" }),
    take: async () => (calls.take++, { ok: true }),
    blockhash: async () => "11111111111111111111111111111111",
    // CHANGED (harness, adversary r3): the balance before comes with the simulation, as devnet answers it
    simulate: async () => (calls.simulate++, { err: null, logs: [], sponsorBefore: 2_000_000_000, sponsorAfter: { lamports: 2_000_000_000 - 978_200, owner: SystemProgram.programId.toBase58(), dataLength: 0, executable: false } }),
    spend: async () => ({ ok: true }), // CHANGED (harness, adversary relay r5): the relay counts recent sends against its reserve
    landed: async () => false, // CHANGED (harness, Codex relay r1): the relay counts requests through its own counter (hit) and asks whether a resend already landed
    send: async (raw) => (calls.send.push(raw), "ignored"),
    ...over,
  };
  return { d, calls };
}
const call = (method: string, params: unknown = {}) => ({ id: 1, method, params });
const body = async (r: Response) => (await r.json()) as { result?: Record<string, string>; error?: { message: string; data?: { signature?: string; logs?: string[] } } };

describe("the relay route's answers (handleRelay)", () => {
  it("answers only a signed-in user; checking who it is failing is a short wait, not a refusal", async () => {
    const out = deps({ user: async () => "signed-out" });
    const r = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), out.d);
    expect(r.status).toBe(401);
    expect(out.calls.take + out.calls.simulate + out.calls.send.length).toBe(0);
    const busy = await handleRelay(call("getPayerSigner"), deps({ user: async () => "unreachable" }).d);
    expect(busy.status).toBe(429);
    expect(busy.headers.get("Retry-After")).toBe("2");
  });

  it("names its fee payer and a blockhash, as LazorKit's SDK asks", async () => {
    const { d } = deps();
    expect((await body(await handleRelay(call("getPayerSigner"), d))).result?.signer_address).toBe(SPONSOR.publicKey.toBase58());
    expect((await body(await handleRelay(call("getBlockhash"), d))).result?.blockhash).toBe("11111111111111111111111111111111");
    expect((await handleRelay(call("transferTransaction"), d)).status).toBe(400);
  });

  it("signs and sends exactly the checked transaction, and answers with its signature", async () => {
    const { d, calls } = deps();
    const r = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx, signer_key: SPONSOR.publicKey.toBase58() }), d);
    const { result } = await body(r);
    expect(r.status).toBe(200);
    expect(calls.send).toHaveLength(1);
    const sent = VersionedTransaction.deserialize(calls.send[0]!);
    expect(result?.signature).toBe(bs58.encode(sent.signatures[0]!));
    expect(Buffer.from(sent.message.serialize())).toEqual(Buffer.from(load(createExecute.tx).message.serialize()));
  });

  it("signTransaction hands the signed transaction back without sending it", async () => {
    const { d, calls } = deps();
    const { result } = await body(await handleRelay(call("signTransaction", { transaction: createExecute.tx }), d));
    expect(calls.send).toHaveLength(0);
    expect(load(result!.signed_transaction!).signatures[0]!.some((b) => b !== 0)).toBe(true);
  });

  it("refuses an unsafe transaction before counting it, and another relayer's signer_key", async () => {
    const out = deps();
    expect((await handleRelay(call("signAndSendTransaction", { transaction: fx("passkey-execute-2eEo3Gp4").tx }), out.d)).status).toBe(400);
    expect((await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx, signer_key: Keypair.generate().publicKey.toBase58() }), out.d)).status).toBe(400);
    expect((await handleRelay(call("signAndSendTransaction", { transaction: "not base64 at all" }), out.d)).status).toBe(400);
    expect(out.calls.take + out.calls.simulate + out.calls.send.length).toBe(0);
  });

  // CHANGED (adversary r1): the count now comes after the simulation, so a node that is down spends no one's share;
  // a full limit still releases and sends nothing
  it("waits out a full limit (429 with Retry-After) and sends nothing", async () => {
    const out = deps({ take: async () => ({ ok: false, retryAfterSec: 120 }) });
    const r = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), out.d);
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("120");
    expect(out.calls.send.length).toBe(0);
  });

  it("sends nothing that would cost the relayer more than the cap, or change its account", async () => {
    const after = (lamports: number, owner = SystemProgram.programId.toBase58(), dataLength = 0) => async () => ({ err: null, logs: [], sponsorBefore: 2_000_000_000, sponsorAfter: { lamports, owner, dataLength, executable: false } });
    for (const simulate of [
      after(2_000_000_000 - MAX_SPEND_LAMPORTS - 1),
      after(2_000_000_000, Keypair.generate().publicKey.toBase58()),
      after(2_000_000_000, undefined, 8),
      async () => ({ err: null, logs: [], sponsorBefore: 2_000_000_000, sponsorAfter: null }),
    ]) {
      const out = deps({ simulate });
      expect((await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), out.d)).status).toBe(400);
      expect(out.calls.send).toHaveLength(0);
    }
    const edge = deps({ simulate: after(2_000_000_000 - MAX_SPEND_LAMPORTS) });
    expect((await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), edge.d)).status).toBe(200);
  });

  it("a failed simulation is refused with its logs, so LazorKit can name the program error", async () => {
    const logs = ["Program 57bTNWqtYTJbWuLWASKo6GqUTAK6oFDUR5c6hEc6V8nv failed: custom program error: 0xbbf"];
    const out = deps({ simulate: async () => ({ err: { InstructionError: [0, { Custom: 3007 }] }, logs, sponsorBefore: null, sponsorAfter: null }) });
    const r = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), out.d);
    const { error } = await body(r);
    expect(r.status).toBe(400);
    expect(error?.message).toMatch(/simulation failed.*3007/);
    expect(error?.data?.logs).toEqual(logs);
    expect(out.calls.send).toHaveLength(0);
  });

  it("a send that may have reached the network answers with the signature; an unknown blockhash is tried again", async () => {
    const lost = deps({ send: async () => { throw new Error("fetch failed"); } });
    const r = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), lost.d);
    expect(r.status).toBe(502);
    expect((await body(r)).error?.data?.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
    const early = deps({ send: async () => { throw new Error("Transaction simulation failed: Blockhash not found"); } });
    const r2 = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), early.d);
    expect(r2.status).toBe(400);
    expect((await body(r2)).error?.message).toMatch(/Blockhash not found/);
  });

  it("parses one JSON-RPC call and nothing else", () => {
    expect(parseRpc('{"jsonrpc":"2.0","id":3,"method":"getBlockhash","params":[]}')).toEqual({ id: 3, method: "getBlockhash", params: [] });
    for (const bad of [null, "", "[]", "{}", '{"method":4}', "not json"]) expect(parseRpc(bad)).toBeNull();
  });
});

vi.restoreAllMocks();

describe("signatures released but not yet landed (adversary relay r5)", () => {
  it("counts each one against the reserve at the cap, sends nothing past it, and waits when the count can't be read", async () => {
    const { RELAY_RESERVE_LAMPORTS } = await import("../src/lib/relay/relay");
    const after = RELAY_RESERVE_LAMPORTS + 3 * MAX_SPEND_LAMPORTS + 10;
    const sim = { err: null, logs: [], sponsorBefore: after + 978_200, sponsorAfter: { lamports: after, owner: SystemProgram.programId.toBase58(), dataLength: 0, executable: false } };
    const asked: number[] = [];
    // CHANGED (harness, adversary relay r9): spend is also given the user, to cap each user's own counts
    const ok = deps({ simulate: async () => sim, spend: async (...a) => (asked.push(a[1]), { ok: true }) });
    expect((await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), ok.d)).status).toBe(200);
    expect(asked).toEqual([4]); // this one and three more at the cap still leave the reserve
    const full = deps({ simulate: async () => sim, spend: async () => ({ ok: false, retryAfterSec: 60 }) });
    const r = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), full.d);
    // CHANGED (adversary relay r7): a passing refusal the SDK waits out, with the count's own wait
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("60");
    expect((await body(r)).error?.message).toMatch(/waiting for its recent transactions to land/);
    expect(full.calls.send).toHaveLength(0);
    const down = deps({ spend: async () => Promise.reject(new Error("db")) });
    const d = await handleRelay(call("signTransaction", { transaction: createExecute.tx }), down.d);
    expect(d.status).toBe(429);
    expect((await body(d)).result).toBeUndefined();
  });

  it("answers a resend the simulation already sees as landed with its signature, and a send the node turned away with a wait", async () => {
    const seen = deps({ simulate: async () => ({ err: "AlreadyProcessed", logs: [], sponsorBefore: null, sponsorAfter: null }) });
    const r = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), seen.d);
    expect(r.status).toBe(200);
    expect((await body(r)).result?.signature).toBeTruthy();
    expect(seen.calls.take + seen.calls.send.length).toBe(0);
    // signing only is not a resend: refused as the simulation found it
    expect((await handleRelay(call("signTransaction", { transaction: createExecute.tx }), seen.d)).status).toBe(400);
    for (const message of ["429 Too Many Requests: slow down", "out of time for this request"]) {
      const busy = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), deps({ send: async () => Promise.reject(new Error(message)) }).d);
      expect(busy.status).toBe(429);
      expect((await body(busy)).error?.data?.signature).toBeUndefined();
    }
    const maybe = await handleRelay(call("signAndSendTransaction", { transaction: createExecute.tx }), deps({ send: async () => Promise.reject(new Error("socket hang up")) }).d);
    expect(maybe.status).toBe(502);
    expect((await body(maybe)).error?.data?.signature).toBeTruthy();
  });
});
