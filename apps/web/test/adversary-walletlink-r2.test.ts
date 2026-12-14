// Adversary, wallet link round 2. Real Postgres (PGlite), real P-256 passkey signatures, and LazorKit's real
// verifyWalletMessage reached through Pawket's own linkDeps (src/lib/walletlink/server.ts); only the RPC node is a
// stub that answers getProgramAccounts and getAccountInfo from a table of accounts laid out as LazorKit lays them out
// (authority: disc | type | role | wallet 16..48 | credential-id hash 48..80 | compressed key 80..113 | rpId hash 113..145,
// see @lazorkit/sdk-legacy utils/ownership.js).
// Spec: src/lib/walletlink/AGENTS.md: "An account linked to a wallet its passkey does not control" must never happen;
// "The vault must be the vault of the named wallet account (["lk2:vault", account] under LazorKit's devnet v2 program)";
// "which wallet Pawket shows as the account's".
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
const accounts: Held[] = [];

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

describe("the real LazorKit check, through Pawket's wiring", () => {
  it("links a v2 wallet account its passkey owns on chain (the wiring itself works)", async () => {
    stubNode();
    const user = await addUser(db);
    const key = passkey();
    const wallet = Keypair.generate().publicKey;
    addAuthority(PROGRAM_ID_DEVNET, 0x22, wallet, key);
    addWalletAccount(PROGRAM_ID_DEVNET, wallet, LAZORKIT_WALLET_ACCOUNT);
    expect(PROGRAM_ID_DEVNET.equals(LAZORKIT_PROGRAM)).toBe(true);
    expect(await link(user, wallet, key)).toEqual({ ok: true, data: { address: lazorkitVault(wallet).toBase58() } });
  });

  // LazorKit's verifyWalletMessage also accepts a v1 wallet (scanPasskeyWalletCandidates includes the v1 program by
  // default). Pawket derives the vault under the v2 program only, so for a v1 wallet account the "vault" it links is the
  // v2 program's address for ["lk2:vault", <v1 wallet account>]: an address no passkey can sign for, because no v2
  // wallet account can exist at a v1 program's address. The account is then linked to a vault its passkey does not
  // control, shown as the account's wallet (and as the payee of its invoices), and the sign-up grant refuses it.
  it("an account whose passkey owns only a v1 wallet is not linked to the v2 vault address derived from it", async () => {
    stubNode();
    const user = await addUser(db);
    const key = passkey();
    const v1Wallet = Keypair.generate().publicKey;
    addAuthority(PROGRAM_ID_DEVNET_V1, 2, v1Wallet, key);
    addWalletAccount(PROGRAM_ID_DEVNET_V1, v1Wallet, 1);
    const r = await link(user, v1Wallet, key);
    expect(r.ok).toBe(false);
    expect(await linked(user)).toBeNull();
  });

  it("and what it is linked to could never be funded or spent: the grant itself refuses that account", async () => {
    stubNode();
    const user = await addUser(db);
    const key = passkey();
    const v1Wallet = Keypair.generate().publicKey;
    addAuthority(PROGRAM_ID_DEVNET_V1, 2, v1Wallet, key);
    addWalletAccount(PROGRAM_ID_DEVNET_V1, v1Wallet, 1);
    await link(user, v1Wallet, key);
    // the grant refuses it (so no money moves), but only after the link told the person it worked
    expect(await grantSignupFor(rig.deps(), user)).toMatchObject({ ok: false, message: expect.stringMatching(new RegExp(`${MESSAGES.noWallet}|${MESSAGES.notPasskeyWallet}`)) });
  });
});
