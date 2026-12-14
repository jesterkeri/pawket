// Adversary, wallet link round 8 (commit 692401d). Same rig as walletlink.test.ts and adversary-walletlink-r7.test.ts: PGlite
// with the project's migrations, real P-256 signatures, Pawket's own linkDeps over a stub RPC node. Spec:
// src/lib/walletlink/AGENTS.md ("Every refusal is plain English that is true for the person's situation ... A wallet the
// passkey controls that Pawket cannot use is told so, never to wait") and ("A chain that cannot be read is not a proof").
import type { PGlite } from "@electric-sql/pglite";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { signedMessageChallenge } from "@lazorkit/wallet/core";
import { Keypair } from "@solana/web3.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_MESSAGES, finishLink, linkStoreOver, startLink, type Signed } from "../src/lib/walletlink/link";
import { addUser, clearDb, freshDb, newWallet, pgRpc, walletAccountOf, walletAccountRead } from "./testdollars-env";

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
  vi.unstubAllEnvs();
});

const RP_ID = "pawket.test";
const ORIGIN = `https://${RP_ID}`;
const b64 = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64");
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

function passkey() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const credentialId = b64(Keypair.generate().publicKey.toBytes());
  const signMessage = (message: string): Signed => {
    const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: b64url(signedMessageChallenge(message)), origin: ORIGIN, crossOrigin: false }));
    const authData = Buffer.concat([createHash("sha256").update(RP_ID).digest(), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
    const signature = sign("sha256", Buffer.concat([authData, createHash("sha256").update(clientData).digest()]), { key: privateKey, dsaEncoding: "ieee-p1363" });
    return { signature: b64(signature), clientDataJsonBase64: b64(clientData), authenticatorDataBase64: b64(authData) };
  };
  return { credentialId, signMessage };
}

const store = () => linkStoreOver(pgRpc(db));
const linked = async (user: string) => (await db.query<{ address: string }>("select address from public.wallets where user_id = $1", [user])).rows[0] ?? null;
const open = async (user: string) => Number((await db.query<{ n: string }>("select count(*) as n from public.wallet_link_challenges where user_id = $1 and not used", [user])).rows[0]!.n);

// A passkey that really owns its wallet on chain (LazorKit's check passes: the authority was read), whose wallet account the
// node then fails to show on the next read: a node a slot behind, or another replica behind a load balancer. The wallet is
// fine and will be visible in a moment, yet the person is told it "can't be used with Pawket" and to "set up a new wallet".
// A wallet account that does not exist cannot be a v1 or any other kind of wallet account; "can't be used" is a claim about
// an account that was read, and none was.
describe("a wallet account the node has not shown on the second read", () => {
  it("is not called a wallet that can't be used (waiting would fix it), and links nothing", async () => {
    vi.resetModules();
    // LazorKit's own check has just read the wallet's authority and wallet account, and says yes
    vi.doMock("@lazorkit/wallet/core", () => ({ verifyWalletMessage: async () => true }));
    vi.stubEnv("NEXT_PUBLIC_WALLET_RP_ID", RP_ID);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    const address = newWallet();
    const account = walletAccountOf(address)!;
    // this replica has not seen the wallet account yet (every account read answers "no such account")
    let lagging = true;
    vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: unknown }) => {
      const req = JSON.parse(String(init?.body)) as { id: unknown; method: string; params: unknown[] };
      const result =
        req.method === "getGenesisHash" ? "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"
        : lagging ? { context: { slot: 1 }, value: null }
        : (walletAccountRead(req.method, req.params) ?? { context: { slot: 1 }, value: null });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result }), { headers: { "content-type": "application/json" } });
    });
    const { linkDeps } = await import("../src/lib/walletlink/server");
    const deps = linkDeps(performance.now())!;
    const user = await addUser(db);
    const key = passkey();
    const s = await startLink(store(), user, { address, account });
    if (!s.ok) throw new Error("no challenge");
    const body = { address, account, nonce: s.data.nonce, credentialId: key.credentialId, ...key.signMessage(s.data.message!) };
    const r = await finishLink({ store: store(), verify: deps.verify }, user, body);
    // control: the same node, once it has caught up, links with the same challenge and the same signature (so waiting was the right advice)
    lagging = false;
    const again = await finishLink({ store: store(), verify: deps.verify }, user, body);
    vi.doUnmock("@lazorkit/wallet/core");
    vi.unstubAllGlobals();
    expect(again).toEqual({ ok: true, data: { address } });
    expect(await linked(user)).toEqual({ address });
    // the first answer: nothing about the wallet is known to be wrong, so it must not say the wallet can't be used
    expect(r.ok).toBe(false);
    expect(r).not.toMatchObject({ message: LINK_MESSAGES.unusable });
    expect(await open(user)).toBe(0);
  });
});
