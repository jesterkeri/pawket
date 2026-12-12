// Adversary, wallet link round 1. Real Postgres (PGlite) and real P-256 passkey signatures, as in walletlink.test.ts;
// the chain read is a double that answers like verifyWalletMessage (the key comes from `owners`, never the request).
// Spec: src/lib/walletlink/AGENTS.md: "A challenge ... is used once (only when the link is made)".
import type { PGlite } from "@electric-sql/pglite";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { signedMessageChallenge, verifySignedMessage } from "@lazorkit/wallet/core";
import { Keypair } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_MESSAGES, finishLink, linkStoreOver, startLink, type Signed, type Verify } from "../src/lib/walletlink/link";
import { addUser, clearDb, freshDb, newWallet, pgRpc, walletAccountOf } from "./testdollars-env";

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
}, 60_000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await clearDb(db);
  await db.exec("truncate public.wallet_link_challenges");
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

const owners = new Map<string, { credentialId: string; publicKey: Uint8Array }>();
const verify: Verify = async ({ message, account, credentialId, signed }) => {
  const o = owners.get(account);
  if (!o || o.credentialId !== credentialId) return false;
  return verifySignedMessage({ message, ...signed, publicKey: o.publicKey, rpId: RP_ID, origin: ORIGIN });
};

function wallet() {
  const key = passkey();
  const address = newWallet();
  const account = walletAccountOf(address)!;
  owners.set(account, { credentialId: key.credentialId, publicKey: key.publicKey });
  return { address, account, key };
}
type Wallet = ReturnType<typeof wallet>;

const store = () => linkStoreOver(pgRpc(db));
const linked = async (user: string) => (await db.query<{ address: string }>("select address from public.wallets where user_id = $1", [user])).rows[0]?.address ?? null;

async function signedFor(user: string, w: Wallet) {
  const s = await startLink(store(), user, { address: w.address, account: w.account });
  if (!s.ok) throw new Error("no challenge");
  return { address: w.address, account: w.account, nonce: s.data.nonce!, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) };
}
const finish = (user: string, body: Record<string, unknown>) => finishLink({ store: store(), verify }, user, body);

describe("a challenge is used only when the link is made", () => {
  it("a link refused because another account holds the vault leaves the challenge unused", async () => {
    const a = await addUser(db);
    const b = await addUser(db);
    const w = wallet();
    expect((await finish(a, await signedFor(a, w))).ok).toBe(true);
    const body = await signedFor(b, w);
    expect(await finish(b, body)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.taken });
    expect(await linked(b)).toBeNull();
    const row = await db.query<{ used: boolean }>("select used from public.wallet_link_challenges where nonce = $1", [body.nonce]);
    expect(row.rows).toEqual([{ used: false }]);
  });

  it("so the same signed request links the vault once its holder has moved on, within the 5 minutes", async () => {
    const a = await addUser(db);
    const b = await addUser(db);
    const w = wallet();
    const other = wallet();
    expect((await finish(a, await signedFor(a, w))).ok).toBe(true);
    const body = await signedFor(b, w);
    expect((await finish(b, body)).ok).toBe(false);
    // A moves to another wallet it proves: the vault is free for whoever proves control
    expect((await finish(a, await signedFor(a, other))).ok).toBe(true);
    // B's challenge was never spent on a link, so it still stands (the passkey's signature on it is unchanged)
    expect(await finish(b, body)).toEqual({ ok: true, data: { address: w.address } });
    expect(await linked(b)).toBe(w.address);
  });
});
