// Adversary, wallet link round 3. Same rig as round 2: real Postgres (PGlite), real P-256 passkey signatures, LazorKit's
// real verifyWalletMessage reached through Pawket's own linkDeps, and a stub RPC node over a table of accounts laid out as
// LazorKit lays them out. Every attack here was refused by the code; they stay as regression tests.
// Spec: src/lib/walletlink/AGENTS.md ("Owner authority of the named wallet account", "One vault belongs to one account.
// ... The first proven link wins; two at once cannot both win.", "is used once").
import { AsyncLocalStorage } from "node:async_hooks";
import type { PGlite } from "@electric-sql/pglite";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { AUTH_TYPE_SECP256R1, PROGRAM_ID_DEVNET, PROGRAM_ID_DEVNET_V1, ROLE_OWNER, signedMessageChallenge } from "@lazorkit/wallet/core";
import { Keypair, PublicKey } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lazorkitVault } from "../src/lib/testdollars/chain";
import { LAZORKIT_PROGRAM, LAZORKIT_WALLET_ACCOUNT } from "../src/lib/testdollars/config";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { finishLink, linkStoreOver, startLink, type Signed } from "../src/lib/walletlink/link";
import { Rig, addUser, clearDb, freshDb, grantSignupFor, pgRpc } from "./testdollars-env";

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
  vi.unstubAllGlobals();
});

const RP_ID = "pawket.test";
const ORIGIN = `https://${RP_ID}`;
const b64 = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64");
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha = (b: Uint8Array | Buffer | string) => createHash("sha256").update(b).digest();

function passkey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x!, "base64url");
  const y = Buffer.from(jwk.y!, "base64url");
  const compressed = Buffer.concat([Buffer.from([y[31]! & 1 ? 3 : 2]), x]);
  const credentialBytes = Keypair.generate().publicKey.toBytes();
  const signMessage = (message: string): Signed => {
    const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: b64url(signedMessageChallenge(message)), origin: ORIGIN, crossOrigin: false }));
    const authData = Buffer.concat([sha(RP_ID), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
    const signature = sign("sha256", Buffer.concat([authData, sha(clientData)]), { key: privateKey, dsaEncoding: "ieee-p1363" });
    return { signature: b64(signature), clientDataJsonBase64: b64(clientData), authenticatorDataBase64: b64(authData) };
  };
  return { publicKey: compressed, credentialId: b64(credentialBytes), credentialHash: sha(credentialBytes), signMessage };
}
type Passkey = ReturnType<typeof passkey>;

/** What the stub node holds: authority accounts and wallet accounts, each owned by the program that made them. */
type Held = { pubkey: string; owner: string; data: Buffer };
let accounts: Held[] = [];

/** An Owner authority for `key` on `wallet`, as program `programId` stores it (v1 uses discriminator 2, v2 uses 0x22). */
function addAuthority(programId: PublicKey, disc: number, wallet: PublicKey, key: Passkey) {
  const data = Buffer.alloc(145);
  data[0] = disc;
  data[1] = AUTH_TYPE_SECP256R1;
  data[2] = ROLE_OWNER;
  wallet.toBuffer().copy(data, 16);
  key.credentialHash.copy(data, 48);
  key.publicKey.copy(data, 80);
  sha(RP_ID).copy(data, 113);
  accounts.push({ pubkey: Keypair.generate().publicKey.toBase58(), owner: programId.toBase58(), data });
}
function addWalletAccount(programId: PublicKey, wallet: PublicKey, disc: number) {
  accounts.push({ pubkey: wallet.toBase58(), owner: programId.toBase58(), data: Buffer.from([disc, 0, 0, 0, 0, 0, 0, 0]) });
}

/** A JSON-RPC node over `accounts`: getProgramAccounts (with the memcmp filters) and getAccountInfo. */
function stubNode() {
  const wire = (a: Held) => ({ data: [a.data.toString("base64"), "base64"], executable: false, lamports: 1_000_000, owner: a.owner, rentEpoch: 0, space: a.data.length });
  const answer = (method: string, params: unknown[]): unknown => {
    // CHANGED (Codex deposit r3 P2): the link first checks the node is devnet
    if (method === "getGenesisHash") return "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
    if (method === "getProgramAccounts") {
      const [program, cfg] = params as [string, { filters?: { memcmp: { offset: number; bytes: string } }[] }];
      return accounts
        .filter((a) => a.owner === program && a.data.length >= 145)
        .filter((a) => (cfg.filters ?? []).every((f) => a.data.subarray(f.memcmp.offset, f.memcmp.offset + Buffer.from(f.memcmp.bytes, "base64").length).equals(Buffer.from(f.memcmp.bytes, "base64"))))
        .map((a) => ({ pubkey: a.pubkey, account: wire(a) }));
    }
    if (method === "getAccountInfo") {
      const a = accounts.find((x) => x.pubkey === params[0]);
      return { context: { slot: 1 }, value: a ? wire(a) : null };
    }
    throw new Error(`unexpected ${method}`);
  };
  vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }): Promise<Response> => {
    const req = JSON.parse(String(init?.body));
    const one = (r: { id: number; method: string; params?: unknown[] }) => {
      try {
        return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params ?? []) };
      } catch {
        return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: "down" } };
      }
    };
    return new Response(JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)), { status: 200, headers: { "content-type": "application/json" } });
  });
}

/** Pawket's own verify (LazorKit's real verifyWalletMessage under its rpId, origin and devnet), and the real database. */
async function realDeps() {
  vi.stubEnv("NEXT_PUBLIC_WALLET_RP_ID", RP_ID);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.invalid");
  const { linkDeps } = await import("../src/lib/walletlink/server");
  return { store: linkStoreOver(pgRpc(db)), verify: linkDeps(performance.now())!.verify };
}

const linked = async (user: string) => (await db.query<{ address: string; account: string }>("select address, account from public.wallets where user_id = $1", [user])).rows[0] ?? null;

/** The whole flow as setup runs it, with the real verify. */
async function link(user: string, account: PublicKey, key: Passkey) {
  const deps = await realDeps();
  const address = lazorkitVault(account).toBase58();
  const s = await startLink(deps.store, user, { address, account: account.toBase58() });
  if (!s.ok) return s;
  return finishLink(deps, user, { address, account: account.toBase58(), nonce: s.data.nonce, credentialId: key.credentialId, ...key.signMessage(s.data.message!) });
}


const wallet = (key: Passkey = passkey()) => {
  const account = Keypair.generate().publicKey;
  addAuthority(PROGRAM_ID_DEVNET, 0x22, account, key);
  addWalletAccount(PROGRAM_ID_DEVNET, account, LAZORKIT_WALLET_ACCOUNT);
  return { account, key, address: lazorkitVault(account).toBase58() };
};

beforeEach(() => {
  accounts = [];
  stubNode();
});

describe("only an Owner-rank key of the named wallet account proves control", () => {
  it("a passkey that is only an Admin on the wallet does not link it", async () => {
    const user = await addUser(db);
    const owner = passkey();
    const w = wallet(owner);
    const admin = passkey();
    addAuthority(PROGRAM_ID_DEVNET, 0x22, w.account, admin);
    accounts[accounts.length - 1]!.data[2] = 1; // ROLE_ADMIN
    expect(await link(user, w.account, admin)).toMatchObject({ ok: false });
    expect(await linked(user)).toBeNull();
  });

  it("an authority stored under another relying party does not prove control, even with the right key", async () => {
    const user = await addUser(db);
    const key = passkey();
    const account = Keypair.generate().publicKey;
    addAuthority(PROGRAM_ID_DEVNET, 0x22, account, key);
    sha("other.example").copy(accounts[accounts.length - 1]!.data, 113);
    addWalletAccount(PROGRAM_ID_DEVNET, account, LAZORKIT_WALLET_ACCOUNT);
    expect(await link(user, account, key)).toMatchObject({ ok: false });
    expect(await linked(user)).toBeNull();
  });

  it("an account that is not a wallet account (an authority account of the program, discriminator 0x22) is refused", async () => {
    const user = await addUser(db);
    const key = passkey();
    const account = Keypair.generate().publicKey;
    addAuthority(PROGRAM_ID_DEVNET, 0x22, account, key);
    addWalletAccount(PROGRAM_ID_DEVNET, account, 0x22);
    expect(await link(user, account, key)).toMatchObject({ ok: false });
    expect(await linked(user)).toBeNull();
  });

  it("control: the same setups with the Owner role, Pawket's relying party and a wallet discriminator do link", async () => {
    // an Owner-rank second passkey on a wallet (what the Admin test above is not)
    const user = await addUser(db);
    const first = passkey();
    const second = passkey();
    const account = Keypair.generate().publicKey;
    addAuthority(PROGRAM_ID_DEVNET, 0x22, account, first);
    addAuthority(PROGRAM_ID_DEVNET, 0x22, account, second);
    expect(accounts[accounts.length - 1]!.data[2]).toBe(0); // ROLE_OWNER
    addWalletAccount(PROGRAM_ID_DEVNET, account, LAZORKIT_WALLET_ACCOUNT);
    expect((await link(user, account, second)).ok).toBe(true);
  });

  it("naming the wallet's vault as the account is refused (the vault of the vault is no wallet's)", async () => {
    const user = await addUser(db);
    const w = wallet();
    const deps = await realDeps();
    const s = await startLink(deps.store, user, { address: w.address, account: w.address });
    expect(s).toMatchObject({ ok: false, status: 400 });
  });
});

describe("once, and one account wins", () => {
  it("the same signed request sent twice at once links once; the other answer is a refusal", async () => {
    const user = await addUser(db);
    const w = wallet();
    const deps = await realDeps();
    const s = await startLink(deps.store, user, { address: w.address, account: w.account.toBase58() });
    if (!s.ok) throw new Error("no challenge");
    const body = { address: w.address, account: w.account.toBase58(), nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) };
    const [x, y] = await Promise.all([finishLink(deps, user, body), finishLink(deps, user, body)]);
    expect([x.ok, y.ok].filter(Boolean)).toHaveLength(1);
    expect(await linked(user)).toMatchObject({ address: w.address });
  });

  it("two accounts that both prove the same vault at once: exactly one holds it, and the loser's own link is untouched", async () => {
    const a = await addUser(db);
    const b = await addUser(db);
    const key = passkey();
    const w = wallet(key);
    const mine = wallet();
    const deps = await realDeps();
    // b already holds another wallet
    expect((await link(b, mine.account, mine.key)).ok).toBe(true);
    const ready = async (user: string) => {
      const s = await startLink(deps.store, user, { address: w.address, account: w.account.toBase58() });
      if (!s.ok) throw new Error("no challenge");
      return { address: w.address, account: w.account.toBase58(), nonce: s.data.nonce, credentialId: key.credentialId, ...key.signMessage(s.data.message!) };
    };
    const [ba, bb] = [await ready(a), await ready(b)];
    const results = await Promise.all([finishLink(deps, a, ba), finishLink(deps, b, bb)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const rows = (await db.query<{ user_id: string; address: string }>("select user_id, address from public.wallets where address = $1", [w.address])).rows;
    expect(rows).toHaveLength(1);
    const loser = rows[0]!.user_id === a ? b : a;
    if (loser === b) expect((await linked(b))?.address).toBe(mine.address);
  });
});

describe("the session proxy does not run before the wallet routes", () => {
  it("Next's own matcher skips both wallet link routes, and still covers everything else", async () => {
    (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
    const { unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
    const { config } = await import("../src/proxy");
    const runs = (path: string) => unstable_doesMiddlewareMatch({ config, url: `http://localhost${path}` });
    expect(runs("/api/wallet/link")).toBe(false);
    expect(runs("/api/wallet/link/start")).toBe(false);
    expect(runs("/api/wallet/link/")).toBe(false);
    expect(runs("/api/wallet")).toBe(true);
    expect(runs("/wallet")).toBe(true);
    // CHANGED (merge into wire/all): /api/demo-account skips the proxy there by design (build/demo-account), so the
    // control is a page that runs it on every branch
    expect(runs("/home")).toBe(true);
  });
});
