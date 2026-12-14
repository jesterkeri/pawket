// Adversary, wallet link round 7 (commit 19fda80). Same rig as walletlink.test.ts (PGlite with the project's migrations,
// LiteSVM, real P-256 signatures, LazorKit's own signature check). Spec: src/lib/walletlink/AGENTS.md and
// src/lib/testdollars/AGENTS.md.
import type { PGlite } from "@electric-sql/pglite";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { signedMessageChallenge, verifySignedMessage } from "@lazorkit/wallet/core";
import { Keypair } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_MESSAGES, finishLink, linkStoreOver, startLink, type Signed, type Verify } from "../src/lib/walletlink/link";
import { settleStale } from "../src/lib/testdollars/grant";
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
});

const RP_ID = "pawket.test";
const ORIGIN = `https://${RP_ID}`;
const b64 = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64");
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

function passkey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x!, "base64url");
  const y = Buffer.from(jwk.y!, "base64url");
  const compressed = Buffer.concat([Buffer.from([y[31]! & 1 ? 3 : 2]), x]);
  const credentialId = b64(Keypair.generate().publicKey.toBytes());
  const signMessage = (message: string): Signed => {
    const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: b64url(signedMessageChallenge(message)), origin: ORIGIN, crossOrigin: false }));
    const authData = Buffer.concat([createHash("sha256").update(RP_ID).digest(), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
    const signature = sign("sha256", Buffer.concat([authData, createHash("sha256").update(clientData).digest()]), { key: privateKey, dsaEncoding: "ieee-p1363" });
    return { signature: b64(signature), clientDataJsonBase64: b64(clientData), authenticatorDataBase64: b64(authData) };
  };
  return { publicKey: compressed, credentialId, signMessage };
}
type Passkey = ReturnType<typeof passkey>;

const owners = new Map<string, { credentialId: string; publicKey: Uint8Array }>();
const verify: Verify = async ({ message, account, credentialId, signed }) => {
  const o = owners.get(account);
  if (!o || o.credentialId !== credentialId) return false;
  return verifySignedMessage({ message, ...signed, publicKey: o.publicKey, rpId: RP_ID, origin: ORIGIN });
};
function wallet(key: Passkey = passkey()) {
  const address = newWallet();
  const account = walletAccountOf(address)!;
  owners.set(account, { credentialId: key.credentialId, publicKey: key.publicKey });
  return { address, account, key };
}
type Wallet = ReturnType<typeof wallet>;

const store = () => linkStoreOver(pgRpc(db));
const linked = async (user: string) => (await db.query<{ address: string; account: string }>("select address, account from public.wallets where user_id = $1", [user])).rows[0] ?? null;
/** The link as the route runs it: with the grant's own settling, as linkDeps wires it. */
async function link(user: string, w: Wallet) {
  const s = await startLink(store(), user, { address: w.address, account: w.account });
  if (!s.ok) return s;
  return finishLink({ store: store(), verify, settle: () => settleStale(rig.deps()) }, user, { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) });
}

// Spec: src/lib/testdollars/AGENTS.md ("A reservation never blocks a person forever when nothing was minted, once the
// network answers about it: the sweep rotates through stale reservations") and src/lib/walletlink/AGENTS.md ("An account may
// move to another wallet it proves, except while its current vault has a sign-up grant that may still land (it is told so,
// and may try again once that settles)"). The sweep runs only inside a grant request or a refused link of a deleted
// account's vault. A person whose own grant is stuck unconfirmed, and who only retries the move, is never helped.
describe("an account's move held back by its own old, unsettled grant", () => {
  it("links at the retry once the network says that grant can never land, as a deleted account's vault does", async () => {
    const a = await addUser(db);
    const v1 = wallet();
    const v2 = wallet();
    expect((await link(a, v1)).ok).toBe(true);
    // the send never reaches the network (outcome unknown to the server): reserved; its last valid height is long past
    rig.failNextSend = new Error("not final yet; the outcome is not known");
    expect(await grantSignupFor(rig.deps(), a)).toMatchObject({ ok: false, status: 502 });
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    // everything this person does to move: try again. Nobody else asks for test dollars in the meantime.
    expect(await link(a, v2)).toEqual({ ok: true, data: { address: v2.address } });
    expect(await linked(a)).toEqual({ address: v2.address, account: v2.account });
  });

  it("control: the same move links once any grant request (a stranger's) has run the sweep, so the grant was settleable all along", async () => {
    const a = await addUser(db);
    const v1 = wallet();
    const v2 = wallet();
    expect((await link(a, v1)).ok).toBe(true);
    rig.failNextSend = new Error("not final yet; the outcome is not known");
    expect(await grantSignupFor(rig.deps(), a)).toMatchObject({ ok: false, status: 502 });
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    await grantSignupFor(rig.deps(), await addUser(db, newWallet()));
    expect((await link(a, v2)).ok).toBe(true);
  });
});


// Spec: src/lib/walletlink/AGENTS.md ("Every refusal is plain English that is true for the person's situation"). A wallet whose
// passkey does control it but whose vault was handed to another program can never be linked; the refusal says Pawket "couldn't
// confirm ... that this passkey controls this wallet" and to wait a moment, which is not what is wrong and waiting cannot fix.
describe("a refusal that is true for the person's situation", () => {
  it("a passkey that does control its wallet, whose vault is assigned to another program, is not told to wait and try again", async () => {
    vi.resetModules();
    vi.doMock("@lazorkit/wallet/core", () => ({ verifyWalletMessage: async () => true }));
    vi.stubEnv("NEXT_PUBLIC_WALLET_RP_ID", RP_ID);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    const w = wallet();
    const tokenOwned = { data: ["", "base64"], executable: false, lamports: 1, owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", rentEpoch: 0, space: 0 };
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }) => {
      const req = JSON.parse(String(init?.body)) as { id: unknown; method: string; params: unknown[] };
      const result =
        req.method === "getGenesisHash" ? "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"
        : req.params[0] === w.address ? { context: { slot: 1 }, value: tokenOwned }
        : (walletAccountRead(req.method, req.params) ?? { context: { slot: 1 }, value: null });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result }), { headers: { "content-type": "application/json" } });
    });
    const { linkDeps } = await import("../src/lib/walletlink/server");
    const deps = linkDeps(performance.now())!;
    const user = await addUser(db);
    const s = await startLink(store(), user, { address: w.address, account: w.account });
    const body = s.ok ? { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) } : {};
    const r = await finishLink({ store: store(), verify: deps.verify }, user, body);
    vi.doUnmock("@lazorkit/wallet/core");
    vi.unstubAllGlobals();
    expect(r.ok).toBe(false);
    expect(await linked(user)).toBeNull();
    // the refusal must not be the "wait a moment" one: nothing about this wallet will change by waiting
    expect(r).not.toMatchObject({ message: LINK_MESSAGES.notProven });
  });
});

// A seeded random walk over the database functions the server calls (challenge, link, claim, confirm, release, account
// deletion), checking after every step the rules that must hold whatever the order.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

describe("random walk over link, claim, settle and delete", () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`seed ${seed}: no vault with an unsettled sign-up grant is held by another account; one vault, one account`, async () => {
      await clearDb(db);
      await db.exec("truncate public.wallet_link_challenges");
      const r = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
      const users: string[] = [];
      for (let i = 0; i < 4; i++) users.push((await db.query<{ id: string }>("insert into auth.users (email) values ($1) returning id", [`u${seed}${i}@example.com`])).rows[0]!.id);
      const vaults = Array.from({ length: 4 }, () => ({ address: Keypair.generate().publicKey.toBase58(), account: Keypair.generate().publicKey.toBase58() }));
      const log: string[] = [];
      let n = 0;
      for (let step = 0; step < 60; step++) {
        const live = (await db.query<{ id: string }>("select id from auth.users")).rows.map((x) => x.id);
        const op = pick(["link", "link", "link", "claim", "claim", "confirm", "release", "delete"]);
        const u = pick(live.length ? live : users);
        if (op === "link") {
          const v = pick(vaults);
          const nonce = (await db.query<{ n: string | null }>("select public.wallet_link_challenge($1, $2) as n", [u, v.address])).rows[0]!.n;
          if (nonce) {
            const out = (await db.query<{ o: string }>("select public.link_wallet($1, $2, $3, $4) as o", [u, v.address, v.account, nonce])).rows[0]!.o;
            log.push(`link ${users.indexOf(u)} v${vaults.indexOf(v)} -> ${out}`);
          }
        } else if (op === "claim") {
          const w = (await db.query<{ address: string }>("select address from public.wallets where user_id = $1", [u])).rows[0];
          if (w) {
            n++;
            const sig = `sig${seed}x${n}`.padEnd(88, "x");
            const out = (await db.query<{ outcome: string }>("select * from public.claim_signup_grant($1, $2, 50000000, $3, $4, gen_random_uuid(), 1000)", [u, w.address, sig, Keypair.generate().publicKey.toBase58()])).rows[0]!.outcome;
            log.push(`claim ${users.indexOf(u)} ${out}`);
          }
        } else if (op === "confirm") {
          const g = (await db.query<{ id: string }>("select id from public.test_dollar_grants where status = 'claimed' limit 1")).rows[0];
          if (g) {
            await db.query("select public.confirm_grant($1)", [g.id]);
            log.push("confirm");
          }
        } else if (op === "release") {
          const g = (await db.query<{ request_id: string }>("select request_id from public.test_dollar_grants where status = 'claimed' limit 1")).rows[0];
          if (g) {
            await db.query("select public.release_grant($1)", [g.request_id]);
            log.push("release");
          }
        } else if (live.length > 1) {
          await db.query("delete from auth.users where id = $1", [u]);
          log.push(`delete ${users.indexOf(u)}`);
        }
        // invariant: a vault with a sign-up grant still unsettled is held by no account but that grant's own
        const bad = await db.query(
          `select g.wallet, w.user_id from public.test_dollar_grants g join public.wallets w on w.address = g.wallet
            where g.kind = 'signup' and g.status = 'claimed' and w.user_id <> g.user_key`,
        );
        expect(bad.rows, log.join("\n")).toEqual([]);
        // invariant: an account with an unsettled grant is still linked to the vault the grant is for
        const moved = await db.query(
          `select g.wallet from public.test_dollar_grants g join auth.users x on x.id = g.user_key
            where g.kind = 'signup' and g.status = 'claimed' and not exists (select 1 from public.wallets w where w.user_id = g.user_key and w.address = g.wallet)`,
        );
        expect(moved.rows, log.join("\n")).toEqual([]);
      }
    }, 60_000);
  }
});
