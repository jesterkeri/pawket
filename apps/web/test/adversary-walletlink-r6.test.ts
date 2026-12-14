// Adversary, wallet link round 6 (commit eb1e1bd). Same rig as walletlink.test.ts (PGlite with the project's migrations,
// LiteSVM, real P-256 signatures, LazorKit's own signature check). Spec: src/lib/walletlink/AGENTS.md and
// src/lib/testdollars/AGENTS.md.
import type { PGlite } from "@electric-sql/pglite";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { signedMessageChallenge, verifySignedMessage } from "@lazorkit/wallet/core";
import { Keypair } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_MESSAGES, finishLink, linkStoreOver, startLink, type Signed, type Verify } from "../src/lib/walletlink/link";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { settleStale } from "../src/lib/testdollars/grant";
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

// Spec: src/lib/walletlink/AGENTS.md ("A vault whose account was deleted while a sign-up grant to it may still land is not
// linked by anyone else until that grant settles", and a refused person "may try again once that settles") with
// src/lib/testdollars/AGENTS.md ("A reservation never blocks a person forever when nothing was minted, once the network
// answers about it: the sweep ..."). The sweep runs only inside a grant (mint in grant.ts), and a person with no linked
// wallet is refused (noWallet) before mint, so the person this reservation blocks has no request of their own that settles it.
async function deletedHolderWithUnsettledGrant() {
  const a = await addUser(db);
  const w = wallet();
  expect((await link(a, w)).ok).toBe(true);
  // the send never reaches the network (outcome unknown to the server): reserved, and its last valid height is past
  rig.failNextSend = new Error("not final yet; the outcome is not known");
  expect(await grantSignupFor(rig.deps(), a)).toMatchObject({ ok: false, status: 502 });
  await db.query("delete from auth.users where id = $1", [a]);
  await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
  const b = await addUser(db);
  const first = await link(b, w);
  expect(first).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.vaultPending });
  return { w, b };
}

describe("a vault held back by a deleted account's unsettled grant", () => {
  it("control: it links once any grant request (a stranger's) has run the sweep", async () => {
    const { w, b } = await deletedHolderWithUnsettledGrant();
    await grantSignupFor(rig.deps(), await addUser(db, newWallet()));
    expect((await link(b, w)).ok).toBe(true);
  });

  it("is linkable by the person who proves it, once the network has answered, without a stranger's request", async () => {
    const { w, b } = await deletedHolderWithUnsettledGrant();
    // everything this person can do to get it settled: ask for their own test dollars (they have no wallet yet), and try again
    expect(await grantSignupFor(rig.deps(), b)).toMatchObject({ ok: false, message: MESSAGES.noWallet });
    expect(await link(b, w)).toEqual({ ok: true, data: { address: w.address } });
  });
});

// ADDED with the fix: the person's own retry of the link settles old reservations itself, and a grant that may still
// land keeps the vault held back.
describe("the link settles old reservations itself", () => {
  const linkSettling = async (user: string, w: Wallet) => {
    const s = await startLink(store(), user, { address: w.address, account: w.account });
    if (!s.ok) return s;
    return finishLink({ store: store(), verify, settle: () => settleStale(rig.deps()) }, user, { address: w.address, account: w.account, nonce: s.data.nonce, credentialId: w.key.credentialId, ...w.key.signMessage(s.data.message!) });
  };
  it("links at the first retry once the network says the old grant can never land", async () => {
    const { w, b } = await deletedHolderWithUnsettledGrant();
    expect(await linkSettling(b, w)).toEqual({ ok: true, data: { address: w.address } });
    expect(await linked(b)).toEqual({ address: w.address, account: w.account });
  });
  it("still holds the vault back while the old grant may land", async () => {
    const { w, b } = await deletedHolderWithUnsettledGrant();
    await db.query("update public.test_dollar_grants set created_at = now()");
    expect(await linkSettling(b, w)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.vaultPending });
    expect(await linked(b)).toBeNull();
  });
});
