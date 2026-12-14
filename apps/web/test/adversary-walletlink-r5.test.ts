// Adversary, wallet link round 5 (commit ddaf59b). Same rig as walletlink.test.ts (PGlite with the project's migrations,
// LiteSVM, real P-256 signatures, LazorKit's own signature check). Spec: src/lib/walletlink/AGENTS.md and
// src/lib/testdollars/AGENTS.md.
import type { PGlite } from "@electric-sql/pglite";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { signedMessageChallenge, verifySignedMessage } from "@lazorkit/wallet/core";
import { Keypair } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { finishLink, linkStoreOver, startLink, type Signed, type Verify } from "../src/lib/walletlink/link";
import { Rig, addUser, clearDb, freshDb, grantSignupFor, newWallet, pgRpc, walletAccountOf } from "./testdollars-env";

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
async function link(user: string, w: Wallet, v: Verify = verify) {
  const s = await startLink(store(), user, { address: w.address, account: w.account });
  if (!s.ok) return s;
  return finishLink({ store: store(), verify: v }, user, { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) });
}

describe("a vault whose sign-up grant may still land is not handed to another account", () => {
  it("an account deleted while its grant is unconfirmed: its vault is not linkable by another account until the grant settles", async () => {
    const a = await addUser(db);
    const w = wallet();
    expect((await link(a, w)).ok).toBe(true);
    // the send goes out but never becomes final in time: reserved, outcome unknown (it may still land)
    rig.failNextSend = new Error("not final yet; the outcome is not known");
    expect(await grantSignupFor(rig.deps(), a)).toMatchObject({ ok: false, status: 502 });
    const grant = await db.query<{ status: string; wallet: string }>("select status, wallet from public.test_dollar_grants where kind = 'signup'");
    expect(grant.rows).toEqual([{ status: "claimed", wallet: w.address }]);
    // the account is deleted (the grant row is kept, as its own comment says); its wallet row goes with it
    await db.query("delete from auth.users where id = $1", [a]);
    // a second account proves the same passkey and links the vault while the first one's transaction may still land
    expect((await db.query("select 1 from public.test_dollar_grants where kind = 'signup' and wallet = $1 and status = 'claimed'", [w.address])).rows).toHaveLength(1);
    const b = await addUser(db);
    const r = await link(b, w);
    // rule: "a vault handed to another account while a grant to it can still land" must not happen
    expect(r.ok).toBe(false);
    expect(await linked(b)).toBeNull();
    // control: once the chain proves the first transaction can never land (the sweep, run by any grant request), the vault links
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    await grantSignupFor(rig.deps(), await addUser(db, newWallet()));
    expect((await link(b, w)).ok).toBe(true);
  });
});
