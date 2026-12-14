// Codex deposit r1: a reservation is given back only on the node's structured preflight refusal (P0); the sign-up grant
// goes only to a passkey wallet's vault, checked before anything is reserved (P1); no rent quote, no grant (P2); and the
// test-dollar routes run outside the session proxy, so their 60-second budget starts at the request (P2).
// Real Postgres (PGlite) and a real chain (LiteSVM), as in testdollars.test.ts.
import type { PGlite } from "@electric-sql/pglite";
import { AsyncLocalStorage } from "node:async_hooks";
import { Keypair, PublicKey } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lazorkitVault, markerFor, preflightRefused, rpcChain } from "../src/lib/testdollars/chain";
import { LAZORKIT_PROGRAM, LAZORKIT_WALLET_ACCOUNT } from "../src/lib/testdollars/config";
import { grantForInvoice, grantSignup } from "../src/lib/testdollars/grant";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { Rig, addInvoice, addUser, clearDb, freshDb, grantSignupFor, newWallet, stubNode, walletAccountOf, linkWallet } from "./testdollars-env";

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

/** The stub node, with one method's answer replaced by a raw JSON-RPC body (or HTTP status). */
function nodeWith(method: string, answer: (id: number) => { status?: number; body: unknown }) {
  const node = stubNode(rig, { lastValid: () => 100_000 });
  const inner = globalThis.fetch;
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (u: unknown, init?: { body?: unknown }): Promise<Response> => {
    const req = JSON.parse(String(init?.body)) as { id: number; method: string };
    if (!Array.isArray(req) && req.method === method) {
      sent.push(method);
      const a = answer(req.id);
      return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
    }
    return inner(u as string, init as RequestInit);
  });
  return { node, sent };
}

describe("P0: ambiguous_simulation_like_rpc_failure_keeps_wallet_inbox_and_cap_reserved", () => {
  const AMBIGUOUS: [string, (id: number) => { status?: number; body: unknown }][] = [
    ["simulation-like text with no code or data", (id) => ({ body: { jsonrpc: "2.0", id, error: { code: -32603, message: "Transaction simulation failed: Blockhash not found" } } })],
    ["the preflight code with no simulation result", (id) => ({ body: { jsonrpc: "2.0", id, error: { code: -32002, message: "Transaction simulation failed: Error processing Instruction 0" } } })],
    ["the preflight code with an empty result", (id) => ({ body: { jsonrpc: "2.0", id, error: { code: -32002, message: "Transaction simulation failed", data: {} } } })],
    ["the preflight code with a null error", (id) => ({ body: { jsonrpc: "2.0", id, error: { code: -32002, message: "Transaction simulation failed", data: { err: null, logs: [] } } } })],
    ["the preflight code, already processed", (id) => ({ body: { jsonrpc: "2.0", id, error: { code: -32002, message: "Transaction simulation failed", data: { err: "AlreadyProcessed", logs: [] } } } })],
    ["the preflight code as text", (id) => ({ body: { jsonrpc: "2.0", id, error: { code: "-32002", message: "Transaction simulation failed", data: { err: "AccountNotFound" } } } })],
    ["a gateway error page", () => ({ status: 502, body: { message: "Transaction simulation failed" } })],
  ];

  for (const [what, answer] of AMBIGUOUS) {
    it(`${what}: the sign-up reservation stays, and a second request mints nothing`, async () => {
      const wallet = newWallet();
      const user = await addUser(db, wallet);
      const { sent } = nodeWith("sendTransaction", answer);
      const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
      expect(await grantSignupFor(deps, user)).toEqual({ ok: false, status: 502, message: MESSAGES.unconfirmed });
      expect(await rows()).toHaveLength(1);
      expect(await grantSignupFor(deps, user)).toMatchObject({ ok: false, status: 409 });
      expect(sent).toHaveLength(1);
      expect(rig.supply()).toBe(BigInt(0));
    });
  }

  it("an ambiguous answer on the pay page keeps the invoice's grant (its inbox and the daily cap) reserved", async () => {
    const invoice = await addInvoice(db);
    const { sent } = nodeWith("sendTransaction", AMBIGUOUS[1]![1]);
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    expect(await grantForInvoice(deps, invoice, newWallet())).toEqual({ ok: false, status: 502, message: MESSAGES.unconfirmed });
    expect(await rows()).toHaveLength(1);
    expect(await grantForInvoice(deps, invoice, newWallet())).toMatchObject({ ok: false, status: 409 });
    expect(sent).toHaveLength(1);
  });

  it("the node's own preflight refusal (its code and a transaction error) gives the reservation back at once", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    nodeWith("sendTransaction", (id) => ({ body: { jsonrpc: "2.0", id, error: { code: -32002, message: "x", data: { err: { InstructionError: [0, { Custom: 1 }] }, logs: [] } } } }));
    const deps = { ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") };
    expect(await grantSignupFor(deps, user)).toEqual({ ok: false, status: 503, message: MESSAGES.busy });
    expect(await rows()).toHaveLength(0);
  });

  // CHANGED (Codex deposit r3 P0): a refusal is a whole JSON-RPC error object, its message included
  it("preflightRefused reads only the structured answer", () => {
    const message = "Transaction simulation failed";
    expect(preflightRefused({ code: -32002, message, data: { err: "AccountNotFound" } })).toBe(true);
    expect(preflightRefused({ code: -32002, message, data: { err: { InstructionError: [1, "InvalidAccountData"] } } })).toBe(true);
    expect(preflightRefused({ code: -32002, data: { err: "AccountNotFound" } })).toBe(false);
    expect(preflightRefused({ code: -32002, data: { err: "AlreadyProcessed" } })).toBe(false);
    expect(preflightRefused({ code: -32002, data: { err: { AlreadyProcessed: null } } })).toBe(false);
    expect(preflightRefused({ code: -32002, data: { err: "" } })).toBe(false);
    expect(preflightRefused({ code: -32002, data: { err: {} } })).toBe(false);
    expect(preflightRefused({ code: -32005, data: { err: "AccountNotFound" } })).toBe(false);
    expect(preflightRefused({ code: -32002 })).toBe(false);
    expect(preflightRefused("Transaction simulation failed")).toBe(false);
    expect(preflightRefused(null)).toBe(false);
  });
});

describe("P1: signup_rejects_internal_and_unverified_addresses_without_consuming_the_grant", () => {
  it("derives a vault as LazorKit's SDK does (two real devnet wallets and their vaults)", () => {
    expect(lazorkitVault(new PublicKey("1uhJd7XZKk4527L8rdeyY1EfnBLBEvKgMLcbKrv8XTZ")).toBase58()).toBe("UqvrHpz4dVmTfx8zWgrbnP512F6uZMFEeaEEUEhvDQP");
    expect(lazorkitVault(new PublicKey("5EUTTigTpYamYYAjYFzB3EFaKE1oCznSLB9FzpWpJnp")).toBase58()).toBe("69dNEpSxvWbaM83xf51WTnh2MeapU5VJmenWw3yCiAAU");
  });

  /** The recorded address and the wallet account the browser names, for each kind of recipient that is not allowed. */
  const cases: [string, (user: string) => Promise<{ recorded: string; account: unknown }>][] = [
    ["its own once-only marker", async (user) => ({ recorded: (await markerFor(rig.authority.publicKey, { kind: "signup", id: user })).address.toBase58(), account: walletAccountOf(newWallet()) })],
    ["the mint authority", async () => ({ recorded: rig.authority.publicKey.toBase58(), account: walletAccountOf(newWallet()) })],
    ["a plain key (on the curve)", async () => ({ recorded: Keypair.generate().publicKey.toBase58(), account: walletAccountOf(newWallet()) })],
    ["another wallet's vault", async () => ({ recorded: newWallet(), account: walletAccountOf(newWallet()) })],
    ["the vault of an account that is no LazorKit wallet", async () => {
      const account = Keypair.generate().publicKey;
      return { recorded: lazorkitVault(account).toBase58(), account: account.toBase58() };
    }],
    ["a vault, with no wallet account named", async () => ({ recorded: newWallet(), account: undefined })],
    ["a vault, with garbage for the account", async () => ({ recorded: newWallet(), account: { toBase58: "x" } })],
  ];

  for (const [what, make] of cases) {
    it(`${what} is refused before anything is reserved, and the grant stays for the real wallet`, async () => {
      const user = await addUser(db);
      const { recorded, account } = await make(user);
      // CHANGED (wallet link): the account is stored with the link, as the server's link writes it
      await linkWallet(db, user, recorded, typeof account === "string" ? account : Keypair.generate().publicKey.toBase58());
      expect(await grantSignup(rig.deps(), user)).toEqual({ ok: false, status: 409, message: MESSAGES.notPasskeyWallet });
      expect(await rows()).toHaveLength(0);
      expect(rig.sends).toBe(0);
      // not consumed: once the account records its own passkey wallet, it gets its grant
      const wallet = newWallet();
      await linkWallet(db, user, wallet);
      expect(await grantSignup(rig.deps(), user)).toMatchObject({ ok: true });
      expect(rig.balance(wallet)).toBe(BigInt(50_000_000));
    });
  }

  it("a network that cannot say whether the wallet account exists: busy, nothing reserved", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const chain = { ...rig.chain, passkeyWallet: async () => { throw new Error("down"); } };
    expect(await grantSignup({ ...rig.deps(), chain }, user)).toEqual({ ok: false, status: 503, message: MESSAGES.busy });
    expect(await rows()).toHaveLength(0);
  });

  it("the real chain counts only an account LazorKit owns whose first byte is the wallet's", async () => {
    const account = Keypair.generate().publicKey;
    let value: unknown = null;
    // CHANGED (Codex deposit r3 P1): the wallet's vault is read too, once the wallet account passes (not made yet here)
    let vault: unknown = null;
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
      const req = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      expect(req.method).toBe("getAccountInfo");
      const isVault = req.params[0] === lazorkitVault(account).toBase58();
      if (!isVault) expect(req.params[0]).toBe(account.toBase58());
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { context: { slot: 1 }, value: isVault ? vault : value } }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const acct = (owner: string, first: number) => ({ data: [Buffer.from([first, 0, 0, 0, 0, 0, 0, 0]).toString("base64"), "base64"], executable: false, lamports: 690880, owner, rentEpoch: 0, space: 8 });
    const chain = rpcChain("http://127.0.0.1:1");
    value = acct(LAZORKIT_PROGRAM.toBase58(), LAZORKIT_WALLET_ACCOUNT);
    expect(await chain.passkeyWallet(account)).toBe(true);
    value = acct(LAZORKIT_PROGRAM.toBase58(), 0x22); // an authority account of the same program
    expect(await chain.passkeyWallet(account)).toBe(false);
    value = acct("11111111111111111111111111111111", LAZORKIT_WALLET_ACCOUNT);
    expect(await chain.passkeyWallet(account)).toBe(false);
    // CHANGED (adversary walletlink r9): no account seen is the network not able to say (a linked wallet was proven on
    // chain), so it throws and the grant answers busy, still reserving nothing; it is never "not a passkey wallet"
    value = null;
    await expect(chain.passkeyWallet(account)).rejects.toThrow(/not visible/);
    // valid_owner_signature_for_a_nonspendable_vault_cannot_link_or_consume_signup_grant (Codex deposit r3 P1): the vault
    // must be one the wallet can spend SOL from: not made yet, or a plain System account with no data
    value = acct(LAZORKIT_PROGRAM.toBase58(), LAZORKIT_WALLET_ACCOUNT);
    const plain = (owner: string, bytes: number) => ({ data: [Buffer.alloc(bytes).toString("base64"), "base64"], executable: false, lamports: 20_000_000, owner, rentEpoch: 0, space: bytes });
    vault = plain("11111111111111111111111111111111", 0);
    expect(await chain.passkeyWallet(account)).toBe(true);
    vault = plain(LAZORKIT_PROGRAM.toBase58(), 0); // assigned to another program
    expect(await chain.passkeyWallet(account)).toBe(false);
    vault = plain("11111111111111111111111111111111", 8); // given data
    expect(await chain.passkeyWallet(account)).toBe(false);
  });
});

describe("P2: marker_rent_rpc_error_stops_grant_before_reservation_or_send", () => {
  it("a rent lookup the node answers with an error: busy, nothing reserved, nothing sent", async () => {
    const wallet = newWallet();
    const user = await addUser(db, wallet);
    const { node } = nodeWith("getMinimumBalanceForRentExemption", (id) => ({ body: { jsonrpc: "2.0", id, error: { code: -32000, message: "down" } } }));
    expect(await grantSignupFor({ ...rig.deps(), chain: rpcChain("http://127.0.0.1:1") }, user)).toEqual({ ok: false, status: 503, message: MESSAGES.busy });
    expect(await rows()).toHaveLength(0);
    expect(node.calls.some((c) => c.method === "sendTransaction")).toBe(false);
  });

  for (const rent of [0, -1, 1.5, Number.NaN]) {
    it(`a rent quote of ${rent} is no quote: nothing reserved or sent`, async () => {
      const wallet = newWallet();
      const user = await addUser(db, wallet);
      const chain = { ...rig.chain, markerRent: async () => rent };
      expect(await grantSignupFor({ ...rig.deps(), chain }, user)).toEqual({ ok: false, status: 503, message: MESSAGES.busy });
      expect(await grantForInvoice({ ...rig.deps(), chain }, await addInvoice(db), newWallet())).toEqual({ ok: false, status: 503, message: MESSAGES.busy });
      expect(await rows()).toHaveLength(0);
      expect(rig.sends).toBe(0);
    });
  }
});

describe("P2: signup_with_slow_session_refresh_and_rpc_finishes_within_60_seconds", () => {
  it("the session proxy does not run before the test-dollar routes, so their budget starts at the request", async () => {
    // Next's own matcher, which expects its runtime's AsyncLocalStorage
    (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
    const { unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
    const { config } = await import("../src/proxy");
    const runs = (path: string) => unstable_doesMiddlewareMatch({ config, url: `http://localhost${path}` });
    expect(runs("/api/test-dollars/signup")).toBe(false);
    expect(runs("/api/test-dollars/pay")).toBe(false);
    // every other page and route still has its session kept fresh
    expect(runs("/home")).toBe(true);
    expect(runs("/pay/abc")).toBe(true);
    // CHANGED (merge into wire/all): the demo route is left out of the proxy by its own spec, so the control is a page
    expect(runs("/setup")).toBe(true);
    expect(runs("/api/test-dollarsx")).toBe(true);
  });
});
