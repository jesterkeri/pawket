// Adversary, wallet link round 4. Attacks the earlier rounds did not run; every one was refused by the code, so they
// stay as regression tests. Same rig as walletlink.test.ts (PGlite, LiteSVM, real P-256 signatures, a double for the chain read).
// Spec: src/lib/walletlink/AGENTS.md ("lasts 5 minutes", "is used once (only when the link is made)", "An account may move
// to another wallet it proves") and src/lib/testdollars/AGENTS.md ("only to the vault linked to the account", "a
// reservation is given back only when the network proves the transaction can never land", "per inbox").
import type { PGlite } from "@electric-sql/pglite";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { signedMessageChallenge, verifySignedMessage } from "@lazorkit/wallet/core";
import { Keypair } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGES } from "../src/lib/testdollars/messages";
import { LINK_MESSAGES, finishLink, linkStoreOver, startLink, type Signed, type Verify } from "../src/lib/walletlink/link";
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

describe("a challenge that expires while the chain is being read", () => {
  it("is refused when the link is made, and nothing is linked (the database checks the 5 minutes again under its lock)", async () => {
    const user = await addUser(db);
    const w = wallet();
    // the chain read is slow: by the time it answers, the challenge is 5 minutes and a second old
    const slow: Verify = async (p) => {
      await db.query("update public.wallet_link_challenges set created_at = now() - interval '5 minutes 1 second'");
      return verify(p);
    };
    expect(await link(user, w, slow)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.expired });
    expect(await linked(user)).toBeNull();
  });
});

describe("an account that moves wallets while its sign-up grant is unconfirmed", () => {
  it("is not paid twice; the grant to the first vault is settled by the chain, and a new one goes only to the vault linked then", async () => {
    const user = await addUser(db);
    const w1 = wallet();
    const w2 = wallet();
    expect((await link(user, w1)).ok).toBe(true);
    // the send goes out but never becomes final in time: reserved, outcome unknown
    rig.failNextSend = new Error("not final yet; the outcome is not known");
    expect(await grantSignupFor(rig.deps(), user)).toMatchObject({ ok: false, status: 502 });
    // CHANGED (Codex deposit r3 P1, wallet_move_waits_for_its_pending_signup_grant_before_releasing_the_vault): the move
    // waits while the first grant may still land; asking again sends nothing
    expect(await link(user, w2)).toEqual({ ok: false, status: 409, message: LINK_MESSAGES.grantPending });
    const sends = rig.sends;
    expect(await grantSignupFor(rig.deps(), user)).toEqual({ ok: false, status: 409, message: MESSAGES.pending });
    expect(rig.sends).toBe(sends);
    expect(rig.balance(w1.address)).toBeNull();
    expect(rig.balance(w2.address)).toBeNull();
    // the chain proves the first transaction can never land (its marker is absent past its last valid height): the
    // sweep (run by any grant request, here another account's) gives it back, the move goes through, and the new grant
    // goes to the vault linked now, never the old one
    await db.query("update public.test_dollar_grants set created_at = now() - interval '6 minutes'");
    await grantSignupFor(rig.deps(), await addUser(db, newWallet()));
    expect((await link(user, w2)).ok).toBe(true);
    expect(await grantSignupFor(rig.deps(), user)).toMatchObject({ ok: true });
    expect(rig.balance(w2.address)).toBe(BigInt(50_000_000));
    expect(rig.balance(w1.address)).toBeNull();
    expect(rig.supply()).toBe(BigInt(100_000_000)); // CHANGED: this one's 50 and the other account's 50
  });
});

describe("one inbox, however each of the four folded providers lets it be written", () => {
  it("takes one grant between all of an inbox's spellings", async () => {
    const sets = [
      ["j.a.n.e.d@gmail.com", "janed@googlemail.com", "JaneD+shop@GMAIL.com", "jane.d+x.y@googlemail.com"],
      ["pat@icloud.com", "pat@me.com", "Pat+a@mac.com"],
      ["p.a_t-p@proton.me", "patp@pm.me", "pat_p+z@protonmail.ch", "p-a-t-p@protonmail.com"],
      ["ivan.petrov@yandex.ru", "ivan-petrov@ya.ru", "Ivan.Petrov+t@yandex.kz", "ivan-petrov@yandex.com.tr"],
    ];
    for (const set of sets) {
      let sent = 0;
      for (const email of set) {
        const user = await addUser(db, newWallet(), email);
        const r = await grantSignupFor(rig.deps(), user);
        if (r.ok) sent++;
      }
      expect(sent, set.join(" ")).toBe(1);
    }
    expect(rig.supply()).toBe(BigInt(4 * 50_000_000));
  });
});
