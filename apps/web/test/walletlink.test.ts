// The wallet link (src/lib/walletlink): a vault is linked to an account only after that account's passkey signed a
// challenge issued to it for that vault, one vault per account, and the sign-up grant goes only to the linked vault.
// Real Postgres (PGlite) and a real chain (LiteSVM), as in testdollars.test.ts; the passkey check is LazorKit's own
// verifySignedMessage over a real P-256 signature, and the chain read is a double.
import type { PGlite } from "@electric-sql/pglite";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { signedMessageChallenge, verifySignedMessage } from "@lazorkit/wallet/core";
import { Keypair } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lazorkitVault } from "../src/lib/testdollars/chain";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { LINK_MESSAGES, finishLink, linkMessage, linkStoreOver, startLink, type Signed, type Verify } from "../src/lib/walletlink/link";
import { Rig, addUser, clearDb, freshDb, grantSignupFor, newWallet, pgRpc, walletAccountOf, walletAccountRead } from "./testdollars-env";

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
  await db.exec("truncate public.wallet_link_challenges");
  rig = new Rig(db);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const RP_ID = "pawket.test";
const ORIGIN = `https://${RP_ID}`;
const b64 = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64");
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

/** A passkey: a P-256 key that makes WebAuthn assertions as a browser does (user present), under `rpId` from `origin`. */
function passkey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x!, "base64url");
  const y = Buffer.from(jwk.y!, "base64url");
  const compressed = Buffer.concat([Buffer.from([y[31]! & 1 ? 3 : 2]), x]);
  const credentialId = b64(Keypair.generate().publicKey.toBytes());
  const signMessage = (message: string, o: { rpId?: string; origin?: string } = {}): Signed => {
    const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: b64url(signedMessageChallenge(message)), origin: o.origin ?? ORIGIN, crossOrigin: false }));
    const authData = Buffer.concat([createHash("sha256").update(o.rpId ?? RP_ID).digest(), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
    const signature = sign("sha256", Buffer.concat([authData, createHash("sha256").update(clientData).digest()]), { key: privateKey, dsaEncoding: "ieee-p1363" });
    return { signature: b64(signature), clientDataJsonBase64: b64(clientData), authenticatorDataBase64: b64(authData) };
  };
  return { publicKey: compressed, credentialId, signMessage };
}
type Passkey = ReturnType<typeof passkey>;

/** The chain as verifyWalletMessage reads it: which passkey (credential id and key) is the Owner of which wallet account. */
const owners = new Map<string, { credentialId: string; publicKey: Uint8Array }>();
/** LazorKit's check, with the key taken from `owners` (the chain), never from the request, and Pawket's rpId and origin. */
const verify: Verify = async ({ message, account, credentialId, signed }) => {
  const o = owners.get(account);
  if (!o || o.credentialId !== credentialId) return false;
  return verifySignedMessage({ message, ...signed, publicKey: o.publicKey, rpId: RP_ID, origin: ORIGIN });
};

/** A person's passkey wallet: the vault, its wallet account, and the passkey that owns it on chain. */
function wallet(key: Passkey = passkey()) {
  const address = newWallet();
  const account = walletAccountOf(address)!;
  owners.set(account, { credentialId: key.credentialId, publicKey: key.publicKey });
  return { address, account, key };
}
type Wallet = ReturnType<typeof wallet>;

const store = () => linkStoreOver(pgRpc(db));
const linked = async (user: string) => (await db.query<{ address: string; account: string }>("select address, account from public.wallets where user_id = $1", [user])).rows[0] ?? null;

/** The whole flow as setup runs it: a challenge, the passkey signs it, the server checks and links. */
async function link(user: string, w: Wallet, signWith: Passkey = w.key) {
  const s = await startLink(store(), user, { address: w.address, account: w.account });
  if (!s.ok) return s;
  const signed = signWith.signMessage(s.data.message!);
  return finishLink({ store: store(), verify }, user, { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: signWith.credentialId, ...signed });
}

describe("release check: account B selects account A's passkey", () => {
  it("Pawket refuses the link, and A's link and grant eligibility are unchanged", async () => {
    const a = await addUser(db);
    const b = await addUser(db);
    const w = wallet();
    expect(await link(a, w)).toEqual({ ok: true, data: { address: w.address } });
    // B, on the same device, is offered A's passkey and picks it: a genuine signature by the wallet's owner
    expect(await link(b, w)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.taken });
    expect(await linked(b)).toBeNull();
    expect(await linked(a)).toEqual({ address: w.address, account: w.account });
    // B has no wallet, so no grant; A's one-time grant still goes to A's vault
    expect(await grantSignupFor(rig.deps(), b)).toEqual({ ok: false, status: 409, message: MESSAGES.noWallet });
    expect(await grantSignupFor(rig.deps(), a)).toMatchObject({ ok: true });
    expect(rig.balance(w.address)).toBe(BigInt(50_000_000));
  });

  it("the same, when B links first: A is refused and B keeps it (the first proven link wins)", async () => {
    const a = await addUser(db);
    const b = await addUser(db);
    const w = wallet();
    expect((await link(b, w)).ok).toBe(true);
    expect(await link(a, w)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.taken });
  });
});

describe("only the wallet's own passkey links it", () => {
  it("another passkey's signature, naming someone else's wallet: refused, nothing linked, no grant", async () => {
    const victim = wallet();
    const attacker = await addUser(db);
    expect(await link(attacker, victim, passkey())).toEqual({ ok: false, status: 403, message: LINK_MESSAGES.notProven });
    expect(await linked(attacker)).toBeNull();
    expect(await grantSignupFor(rig.deps(), attacker)).toEqual({ ok: false, status: 409, message: MESSAGES.noWallet });
    expect(rig.supply()).toBe(BigInt(0));
  });

  it("a signature made on another site (rpId or origin) is refused", async () => {
    const user = await addUser(db);
    const w = wallet();
    const s = await startLink(store(), user, { address: w.address, account: w.account });
    if (!s.ok) throw new Error("no challenge");
    for (const o of [{ rpId: "evil.test" }, { origin: "https://evil.test" }]) {
      const r = await finishLink({ store: store(), verify }, user, { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!, o) });
      expect(r).toEqual({ ok: false, status: 403, message: LINK_MESSAGES.notProven });
    }
  });

  it("the signature covers this challenge and this vault: one over other words does not link", async () => {
    const user = await addUser(db);
    const w = wallet();
    const s = await startLink(store(), user, { address: w.address, account: w.account });
    if (!s.ok) throw new Error("no challenge");
    const other = w.key.signMessage(linkMessage(w.address, crypto.randomUUID()));
    expect(await finishLink({ store: store(), verify }, user, { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...other })).toMatchObject({ ok: false, status: 403 });
    expect(await linked(user)).toBeNull();
  });

  it("the server checks the words it issued, naming the vault and the challenge", async () => {
    const user = await addUser(db);
    const w = wallet();
    const s = await startLink(store(), user, { address: w.address, account: w.account });
    if (!s.ok) throw new Error("no challenge");
    expect(s.data.message).toBe(linkMessage(w.address, s.data.nonce!));
    expect(s.data.message).toContain(w.address);
    expect(s.data.message).toContain(s.data.nonce);
    const seen = vi.fn(verify);
    await finishLink({ store: store(), verify: seen }, user, { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) });
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ message: s.data.message, account: w.account, credentialId: w.key.credentialId }));
  });

  it("a chain that cannot be read: busy, nothing linked, and the challenge still works", async () => {
    const user = await addUser(db);
    const w = wallet();
    const s = await startLink(store(), user, { address: w.address, account: w.account });
    if (!s.ok) throw new Error("no challenge");
    const body = { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) };
    expect(await finishLink({ store: store(), verify: async () => { throw new Error("rpc down"); } }, user, body)).toEqual({ ok: false, status: 503, message: LINK_MESSAGES.busy });
    expect(await linked(user)).toBeNull();
    expect((await finishLink({ store: store(), verify }, user, body)).ok).toBe(true);
  });
});

describe("the challenge: this account, this vault, once, within 5 minutes", () => {
  async function signedFor(user: string, w: Wallet) {
    const s = await startLink(store(), user, { address: w.address, account: w.account });
    if (!s.ok) throw new Error("no challenge");
    return { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) };
  }

  it("a code this account was not given is refused before the chain is read", async () => {
    const user = await addUser(db);
    const w = wallet();
    const seen = vi.fn(verify);
    const body = { address: w.address, account: w.account, nonce: crypto.randomUUID(), credentialId: w.key.credentialId, ...w.key.signMessage("x") };
    expect(await finishLink({ store: store(), verify: seen }, user, body)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.expired });
    expect(seen).not.toHaveBeenCalled();
  });

  it("used once", async () => {
    const user = await addUser(db);
    const w = wallet();
    const body = await signedFor(user, w);
    expect((await finishLink({ store: store(), verify }, user, body)).ok).toBe(true);
    expect(await finishLink({ store: store(), verify }, user, body)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.expired });
  });

  it("issued to another account: refused (the signature and the vault are genuine)", async () => {
    const issuedTo = await addUser(db);
    const other = await addUser(db);
    const w = wallet();
    const body = await signedFor(issuedTo, w);
    expect(await finishLink({ store: store(), verify }, other, body)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.expired });
    expect(await linked(other)).toBeNull();
  });

  it("issued for another vault: refused", async () => {
    const user = await addUser(db);
    const key = passkey();
    const w1 = wallet(key);
    const w2 = wallet(key);
    const s = await startLink(store(), user, { address: w1.address, account: w1.account });
    if (!s.ok) throw new Error("no challenge");
    const msg = linkMessage(w2.address, s.data.nonce!);
    const r = await finishLink({ store: store(), verify }, user, { address: w2.address, account: w2.account, nonce: s.data.nonce, credentialId: key.credentialId, ...key.signMessage(msg) });
    expect(r).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.expired });
  });

  it("older than 5 minutes: refused", async () => {
    const user = await addUser(db);
    const w = wallet();
    const body = await signedFor(user, w);
    await db.query("update public.wallet_link_challenges set created_at = now() - interval '5 minutes 1 second'");
    expect(await finishLink({ store: store(), verify }, user, body)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.expired });
  });

  it("at most 5 open per account; old and used ones make room", async () => {
    const user = await addUser(db);
    const w = wallet();
    for (let i = 0; i < 5; i++) expect((await startLink(store(), user, { address: w.address, account: w.account })).ok).toBe(true);
    expect(await startLink(store(), user, { address: w.address, account: w.account })).toEqual({ ok: false, status: 429, message: LINK_MESSAGES.tooMany });
    // another account is not held up by this one
    expect((await startLink(store(), await addUser(db), { address: w.address, account: w.account })).ok).toBe(true);
    await db.query("update public.wallet_link_challenges set created_at = now() - interval '6 minutes' where user_id = $1", [user]);
    expect((await startLink(store(), user, { address: w.address, account: w.account })).ok).toBe(true);
    expect((await db.query("select 1 from public.wallet_link_challenges where user_id = $1", [user])).rows).toHaveLength(1);
  });
});

describe("what is linked", () => {
  it("a vault that is not the named wallet account's vault, or a malformed one, is refused at both steps", async () => {
    const user = await addUser(db);
    const w = wallet();
    const other = wallet();
    const bad = [
      { address: w.address, account: other.account },
      { address: lazorkitVault(Keypair.generate().publicKey).toBase58().toLowerCase(), account: w.account },
      { address: w.address },
      { address: 7, account: w.account },
    ];
    for (const body of bad) {
      expect(await startLink(store(), user, body)).toEqual({ ok: false, status: 400, message: LINK_MESSAGES.notPasskeyWallet });
      expect(await finishLink({ store: store(), verify }, user, { ...body, nonce: crypto.randomUUID(), credentialId: "AA==", signature: "AA==", clientDataJsonBase64: "AA==", authenticatorDataBase64: "AA==" })).toMatchObject({ ok: false, status: 400 });
    }
  });

  it("missing or malformed proof fields are a bad request, before the chain is read", async () => {
    const user = await addUser(db);
    const w = wallet();
    const seen = vi.fn(verify);
    const good = { address: w.address, account: w.account, nonce: crypto.randomUUID(), credentialId: "AA==", signature: "AA==", clientDataJsonBase64: "AA==", authenticatorDataBase64: "AA==" };
    for (const patch of [{ nonce: "x" }, { nonce: undefined }, { credentialId: 5 }, { signature: "not base64!" }, { clientDataJsonBase64: "A".repeat(5000) }, { authenticatorDataBase64: null }])
      expect(await finishLink({ store: store(), verify: seen }, user, { ...good, ...patch })).toEqual({ ok: false, status: 400, message: LINK_MESSAGES.badRequest });
    expect(seen).not.toHaveBeenCalled();
  });

  it("an account moving to another proven wallet replaces its link; the vault it left is free for its owner's proof", async () => {
    const a = await addUser(db);
    const b = await addUser(db);
    const key = passkey();
    const w1 = wallet(key);
    const w2 = wallet();
    expect((await link(a, w1)).ok).toBe(true);
    expect((await link(a, w2)).ok).toBe(true);
    expect(await linked(a)).toEqual({ address: w2.address, account: w2.account });
    expect((await link(b, w1)).ok).toBe(true);
  });

  it("a signed-in browser cannot write a wallet row or call the link functions itself", async () => {
    const user = await addUser(db);
    const w = wallet();
    const asUser = async (sql: string, args: unknown[]) => {
      await db.exec("set role authenticated");
      try {
        await db.query(sql, args);
        return "ran";
      } catch (e) {
        return String((e as Error).message);
      } finally {
        await db.exec("reset role");
      }
    };
    expect(await asUser("insert into public.wallets (user_id, address, account) values ($1, $2, $3)", [user, w.address, w.account])).toMatch(/permission denied/);
    expect(await asUser("update public.wallets set address = $2 where user_id = $1", [user, w.address])).toMatch(/permission denied/);
    expect(await asUser("delete from public.wallets where user_id = $1", [user])).toMatch(/permission denied/);
    expect(await asUser("truncate public.wallets", [])).toMatch(/permission denied/);
    expect(await asUser("select public.link_wallet($1, $2, $3, gen_random_uuid())", [user, w.address, w.account])).toMatch(/permission denied/);
    expect(await asUser("select public.wallet_link_challenge($1, $2)", [user, w.address])).toMatch(/permission denied/);
    expect(await asUser("select * from public.wallet_link_challenges", [])).toMatch(/permission denied/);
  });
});

describe("Codex deposit r3", () => {
  /** A sign-up grant reserved for `user` to `address` that may still land (claimed), as claim_signup_grant writes it. */
  const reserve = (user: string, address: string) =>
    db.query(
      `insert into public.test_dollar_grants (kind, user_id, user_key, email_key, wallet, amount, signature, marker, request_id, last_valid_height, status)
       values ('signup', $1::uuid, $1::uuid, md5($1::uuid::text), $2, 50000000, $3, $4, gen_random_uuid(), 1000, 'claimed') returning request_id`,
      [user, address, ("s" + user).padEnd(88, "x").slice(0, 88), Keypair.generate().publicKey.toBase58()],
    );

  it("wallet_move_waits_for_its_pending_signup_grant_before_releasing_the_vault", async () => {
    const a = await addUser(db);
    const b = await addUser(db);
    const v1 = wallet();
    const v2 = wallet();
    expect(await link(a, v1)).toMatchObject({ ok: true });
    await reserve(a, v1.address);
    // while the grant to V1 may still land, A keeps V1, and V1 is not free for anyone else
    expect(await link(a, v2)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.grantPending });
    expect(await linked(a)).toEqual({ address: v1.address, account: v1.account });
    expect(await link(b, v1, v1.key)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.taken });
    // the refusal used no challenge: the same proof links once the grant is settled
    const s = await startLink(store(), a, { address: v2.address, account: v2.account });
    const body = s.ok ? { address: v2.address, account: v2.account, nonce: s.data.nonce, credentialId: v2.key.credentialId, ...v2.key.signMessage(s.data.message!) } : {};
    expect(await finishLink({ store: store(), verify }, a, body)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.grantPending });
    await db.query("update public.test_dollar_grants set status = 'confirmed', confirmed_at = now() where user_key = $1", [a]);
    expect(await finishLink({ store: store(), verify }, a, body)).toEqual({ ok: true, data: { address: v2.address } });
    // a grant given back (released) frees a move too
    const c = await addUser(db);
    const v3 = wallet();
    const v4 = wallet();
    expect(await link(c, v3)).toMatchObject({ ok: true });
    const r = await reserve(c, v3.address);
    expect(await link(c, v4)).toMatchObject({ ok: false, message: LINK_MESSAGES.grantPending });
    await db.query("select public.release_grant($1)", [(r.rows[0] as { request_id: string }).request_id]);
    expect(await link(c, v4)).toMatchObject({ ok: true });
  });

  it("wallet_link_uses_wall_clock_for_issue_and_finish_across_lock_waits", async () => {
    const user = await addUser(db);
    const w = wallet();
    // issued inside a transaction that waited a second first: stamped when issued, not when the transaction began
    const issued = await db.transaction(async (tx) => {
      await tx.query("select pg_sleep(1)");
      const n = await tx.query<{ nonce: string }>("select public.wallet_link_challenge($1, $2) as nonce", [user, w.address]);
      const t = await tx.query<{ late: boolean }>("select (created_at - now()) >= interval '900 milliseconds' as late from public.wallet_link_challenges where nonce = $1", [n.rows[0]!.nonce]);
      return { nonce: n.rows[0]!.nonce, late: t.rows[0]!.late };
    });
    expect(issued.late).toBe(true);
    // a finish whose transaction began just before the deadline and reaches the decision after it links nothing
    await db.query("update public.wallet_link_challenges set created_at = clock_timestamp() - interval '5 minutes' + interval '1 second' where nonce = $1", [issued.nonce]);
    const outcome = await db.transaction(async (tx) => {
      await tx.query("select pg_sleep(1.5)");
      return (await tx.query<{ o: string }>("select public.link_wallet($1, $2, $3, $4) as o", [user, w.address, w.account, issued.nonce])).rows[0]!.o;
    });
    expect(outcome).toBe("bad_challenge");
    expect(await linked(user)).toBeNull();
  }, 20_000);
});

describe("the real wiring", () => {
  it("checks against the chain with Pawket's relying party, its https origin and devnet, for the named wallet account", async () => {
    vi.resetModules();
    const calls: unknown[] = [];
    vi.doMock("@lazorkit/wallet/core", () => ({ verifyWalletMessage: async (p: unknown) => (calls.push(p), true) }));
    vi.stubEnv("NEXT_PUBLIC_WALLET_RP_ID", RP_ID);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    // the node: wallet accounts newWallet made are LazorKit v2 wallets; any other account does not exist
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }) => {
      const req = JSON.parse(String(init?.body)) as { id: unknown; method: string; params: unknown[] };
      // CHANGED (Codex deposit r3 P2): the link first checks the node is devnet
      const result = req.method === "getGenesisHash" ? "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" : (walletAccountRead(req.method, req.params) ?? { context: { slot: 1 }, value: null });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result }), { headers: { "content-type": "application/json" } });
    });
    const { linkDeps } = await import("../src/lib/walletlink/server");
    const deps = linkDeps(performance.now())!;
    const w = wallet();
    const signed = w.key.signMessage("m");
    expect(await deps.verify({ message: "m", account: w.account, credentialId: w.key.credentialId, signed })).toBe(true);
    expect(calls[0]).toMatchObject({ wallet: w.account, credentialId: w.key.credentialId, rpId: RP_ID, origin: ORIGIN, cluster: "devnet", message: "m", ...signed });
    // a signature LazorKit accepts for an account the node shows nothing at does not link: CHANGED (adversary walletlink
    // r7, then r8) from false to "unusable" to a refusal as busy, since a node that has not seen it yet may next time
    await expect(deps.verify({ message: "m", account: Keypair.generate().publicKey.toBase58(), credentialId: w.key.credentialId, signed })).rejects.toThrow(/not visible/);
    vi.doUnmock("@lazorkit/wallet/core");
    vi.unstubAllGlobals();
  });

  // Codex deposit r3: valid_owner_signature_for_a_nonspendable_vault_cannot_link_or_consume_signup_grant (P1) and
  // wallet_link_refuses_a_nondevnet_rpc_even_when_the_program_addresses_match (P2)
  it("refuses a vault its wallet cannot spend from, and a node that is not devnet, even with a valid owner signature", async () => {
    vi.resetModules();
    vi.doMock("@lazorkit/wallet/core", () => ({ verifyWalletMessage: async () => true }));
    vi.stubEnv("NEXT_PUBLIC_WALLET_RP_ID", RP_ID);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    let genesis = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
    let vault: unknown = null;
    const w = wallet();
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }) => {
      const req = JSON.parse(String(init?.body)) as { id: unknown; method: string; params: unknown[] };
      const result =
        req.method === "getGenesisHash" ? genesis
        : req.params[0] === w.address ? { context: { slot: 1 }, value: vault }
        : (walletAccountRead(req.method, req.params) ?? { context: { slot: 1 }, value: null });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result }), { headers: { "content-type": "application/json" } });
    });
    const { linkDeps } = await import("../src/lib/walletlink/server");
    const deps = linkDeps(performance.now())!;
    const signed = w.key.signMessage("m");
    const check = () => deps.verify({ message: "m", account: w.account, credentialId: w.key.credentialId, signed });
    const plain = (owner: string, bytes: number) => ({ data: [Buffer.alloc(bytes).toString("base64"), "base64"], executable: false, lamports: 1, owner, rentEpoch: 0, space: bytes });
    expect(await check()).toBe(true); // not made yet
    vault = plain("11111111111111111111111111111111", 0);
    expect(await check()).toBe(true); // a plain account
    // CHANGED (adversary walletlink r7): "unusable", not false, so the refusal says the wallet can't be used
    vault = plain("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", 0);
    expect(await check()).toBe("unusable"); // assigned to another program
    vault = plain("11111111111111111111111111111111", 16);
    expect(await check()).toBe("unusable"); // given data
    vault = null;
    genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d"; // mainnet's
    await expect(check()).rejects.toThrow(/not devnet/);
    // and the route says so in words: linking is not set up right here, not "busy"
    const user = await addUser(db);
    const s = await startLink(store(), user, { address: w.address, account: w.account });
    const body = s.ok ? { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) } : {};
    expect(await finishLink({ store: store(), verify: deps.verify }, user, body)).toEqual({ ok: false, status: 503, message: LINK_MESSAGES.unavailable });
    expect(await linked(user)).toBeNull();
    vi.doUnmock("@lazorkit/wallet/core");
    vi.unstubAllGlobals();
  });

  it("is off, in words, without the relying party or the database key", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_WALLET_RP_ID", "");
    const { linkDeps } = await import("../src/lib/walletlink/server");
    expect(linkDeps(performance.now())).toBeNull();
    const { POST } = await import("../src/app/api/wallet/link/route");
    const r = await POST(new Request("http://x/api/wallet/link", { method: "POST", body: "{}" }));
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ ok: false, message: LINK_MESSAGES.unavailable });
  });
});

describe("messages", () => {
  it("are plain English, with no em dashes", () => {
    for (const m of Object.values(LINK_MESSAGES)) expect(m).not.toMatch(/—|–/);
  });
});
