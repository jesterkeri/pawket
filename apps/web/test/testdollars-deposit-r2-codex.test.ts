// Codex deposit r2: a reservation is given back on a send only when the reply is this send's own, well-formed JSON-RPC
// answer carrying a transaction error Solana gives (P0); heights that cannot be real never prove expiry, and a blockhash
// with one is never signed with (P0); the config comment names lamports apart from test-dollar units (P2).
// Real Postgres (PGlite) and a real chain (LiteSVM), as in testdollars.test.ts.
import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { PublicKey } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { preflightRefused, proveMarker, rpcChain, sendReply } from "../src/lib/testdollars/chain";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addUser, clearDb, freshDb, grantSignupFor, newWallet, stubNode } from "./testdollars-env";

let db: PGlite;
let rig: Rig;
beforeAll(async () => {
  db = await freshDb();
}, 60_000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await clearDb(db);
  rig = new Rig(db);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const rows = async () => (await db.query<{ status: string }>("select status from public.test_dollar_grants")).rows;
const REFUSAL = { code: -32002, message: "Transaction simulation failed", data: { err: { InstructionError: [0, { Custom: 1 }] }, logs: [] } };

/** The stub node, with sendTransaction answered by a raw body (and HTTP status) built from the request's id. */
function sendAnswer(answer: (id: unknown) => { status?: number; body: unknown }, lastValid = 100_000) {
  stubNode(rig, { lastValid: () => lastValid });
  const inner = globalThis.fetch;
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", async (u: unknown, init?: { body?: unknown }): Promise<Response> => {
    const req = JSON.parse(String(init?.body)) as { id: unknown; method: string };
    if (!Array.isArray(req) && req.method === "sendTransaction") {
      sent.push(req.id);
      const a = answer(req.id);
      return new Response(typeof a.body === "string" ? a.body : JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
    }
    return inner(u as string, init as RequestInit);
  });
  return sent;
}

describe("P0: malformed_or_uncorrelated_preflight_reply_keeps_the_grant_reserved", () => {
  const BAD: [string, (id: unknown) => { status?: number; body: unknown }][] = [
    ["a refusal for another request's id", () => ({ body: { jsonrpc: "2.0", id: "someone-else", error: REFUSAL } })],
    ["a refusal with no id", () => ({ body: { jsonrpc: "2.0", error: REFUSAL } })],
    ["a refusal with no jsonrpc version", (id) => ({ body: { id, error: REFUSAL } })],
    ["a refusal on an HTTP error status", (id) => ({ status: 500, body: { jsonrpc: "2.0", id, error: REFUSAL } })],
    ["a reply with both a refusal and a signature", (id) => ({ body: { jsonrpc: "2.0", id, error: REFUSAL, result: "5".repeat(88) } })],
    ["a batch reply", (id) => ({ body: [{ jsonrpc: "2.0", id, error: REFUSAL }] })],
    ["a body that is not JSON", () => ({ body: "<html>Bad Gateway</html>" })],
    ["an error name Solana does not have", (id) => ({ body: { jsonrpc: "2.0", id, error: { ...REFUSAL, data: { err: "SomethingNew" } } } })],
    ["an error variant Solana does not have", (id) => ({ body: { jsonrpc: "2.0", id, error: { ...REFUSAL, data: { err: { Whatever: 1 } } } } })],
    ["an InstructionError in the wrong shape", (id) => ({ body: { jsonrpc: "2.0", id, error: { ...REFUSAL, data: { err: { InstructionError: "x" } } } } })],
    ["an InstructionError with an index past 255", (id) => ({ body: { jsonrpc: "2.0", id, error: { ...REFUSAL, data: { err: { InstructionError: [300, "InvalidAccountData"] } } } } })],
  ];

  for (const [what, answer] of BAD) {
    it(`${what}: the sign-up reservation stays, and a second request mints nothing`, async () => {
      const user = await addUser(db, newWallet());
      const sent = sendAnswer(answer);
      const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
      expect(await grantSignupFor(deps, user)).toEqual({ ok: false, status: 502, message: MESSAGES.unconfirmed });
      expect(await rows()).toHaveLength(1);
      expect(await grantSignupFor(deps, user)).toMatchObject({ ok: false, status: 409 });
      expect(sent).toHaveLength(1);
      expect(rig.supply()).toBe(BigInt(0));
    });
  }

  it("control: this send's own well-formed refusal gives the reservation back at once, and each send has its own id", async () => {
    const user = await addUser(db, newWallet());
    const sent = sendAnswer((id) => ({ body: { jsonrpc: "2.0", id, error: REFUSAL } }));
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    expect(await grantSignupFor(deps, user)).toEqual({ ok: false, status: 503, message: MESSAGES.busy });
    expect(await rows()).toHaveLength(0);
    expect(await grantSignupFor(deps, user)).toEqual({ ok: false, status: 503, message: MESSAGES.busy });
    expect(sent).toHaveLength(2);
    expect(typeof sent[0]).toBe("string");
    expect(sent[0]).not.toBe(sent[1]);
  });

  it("sendReply reads only a well-formed reply to this id", () => {
    expect(sendReply(200, { jsonrpc: "2.0", id: "a", result: "sig" }, "a")).toEqual({ result: "sig" });
    expect(sendReply(200, { jsonrpc: "2.0", id: "a", error: REFUSAL }, "a")).toEqual({ error: REFUSAL });
    expect(sendReply(200, { jsonrpc: "2.0", id: "b", error: REFUSAL }, "a")).toBeNull();
    expect(sendReply(200, { jsonrpc: "2.0", id: "a" }, "a")).toBeNull();
    expect(sendReply(429, { jsonrpc: "2.0", id: "a", error: REFUSAL }, "a")).toBeNull();
    expect(sendReply(200, null, "a")).toBeNull();
  });

  it("preflightRefused takes Solana's transaction errors, and nothing else", () => {
    for (const err of ["BlockhashNotFound", "InsufficientFundsForFee", "AccountNotFound", { InstructionError: [0, "InvalidAccountData"] }, { InstructionError: [2, { Custom: 6 }] }, { DuplicateInstruction: 1 }, { InsufficientFundsForRent: { account_index: 3 } }])
      // CHANGED (Codex deposit r3 P0): a refusal is a whole JSON-RPC error object, its message included
      expect(preflightRefused({ code: -32002, message: "Transaction simulation failed", data: { err } }), JSON.stringify(err)).toBe(true);
    for (const err of ["AlreadyProcessed", "", "Nope", { AlreadyProcessed: null }, { InstructionError: [0] }, { InstructionError: [-1, "X"] }, { InstructionError: [0, null] }, { DuplicateInstruction: "1" }, { InsufficientFundsForRent: {} }, { InstructionError: [0, "X"], extra: 1 }, [], 7])
      expect(preflightRefused({ code: -32002, data: { err } }), JSON.stringify(err)).toBe(false);
  });
});

describe("P0: invalid_blockhash_expiry_or_finalized_context_never_releases_a_submitted_grant", () => {
  const marker = new PublicKey("11111111111111111111111111111112");
  const chain = (height: number, slot: number, read: { exists: boolean | null; slot: number }) => ({
    finalizedHeight: async () => ({ height, slot }),
    markerAt: async () => read as { exists: boolean; slot: number },
  });

  it("control: a real finalized height past a real last valid height, with the marker absent at that slot, is expiry", async () => {
    expect(await proveMarker(chain(200, 300, { exists: false, slot: 300 }), marker, 100)).toBe("expired");
  });

  it("a last valid height that cannot be real proves nothing", async () => {
    for (const lastValid of [-5, 0, 1.5, Number.NaN, Number.NEGATIVE_INFINITY, 2 ** 60])
      expect(await proveMarker(chain(200, 300, { exists: false, slot: 300 }), marker, lastValid), String(lastValid)).toBe("unknown");
  });

  it("a finalized height or slot that cannot be real proves nothing", async () => {
    const cases: [number, number, number][] = [
      [-1, 300, 300], [200.5, 300, 300], [200, -1, 300], [200, 300.5, 300], [400, 300, 300], [Number.NaN, 300, 300], [2 ** 60, 2 ** 61, 2 ** 61],
    ];
    for (const [h, s, rs] of cases) expect(await proveMarker(chain(h, s, { exists: false, slot: rs }), marker, 100), `${h}/${s}`).toBe("unknown");
  });

  it("a marker read at a slot that cannot be real proves nothing", async () => {
    for (const rs of [300.5, Number.NaN, 2 ** 60]) expect(await proveMarker(chain(200, 300, { exists: false, slot: rs }), marker, 100), String(rs)).toBe("unknown");
  });

  for (const lastValid of [-5, 0, 1.5])
    it(`a blockhash whose last valid height is ${lastValid} is not signed with: nothing is reserved, sent or minted`, async () => {
      const user = await addUser(db, newWallet());
      const sent = sendAnswer((id) => ({ body: { jsonrpc: "2.0", id, result: "5".repeat(88) } }), lastValid);
      const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
      expect(await grantSignupFor(deps, user)).toMatchObject({ ok: false, status: 503 });
      expect(await rows()).toHaveLength(0);
      expect(sent).toHaveLength(0);
      expect(rig.supply()).toBe(BigInt(0));
    });
});

describe("P2: grant_configuration_documents_lamports_separately_from_test_dollar_units", () => {
  it("the header names the test-dollar amounts, and the deposit says it is in lamports", () => {
    const src = readFileSync(new URL("../src/lib/testdollars/config.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/Every amount below is/);
    expect(src).toMatch(/SIGNUP_DEPOSIT_LAMPORTS is devnet SOL, in lamports/);
    expect(src).toMatch(/SIGNUP_DEPOSIT_LAMPORTS = [\d_]+; \/\/ lamports/);
  });
});
