// Adversary round 12 against the relayer (commit c3f3884). The real route (POST /api/relay) over a stubbed node and the
// project's real limits SQL (PGlite, test/pay-limits-env.ts). Modelled on adversary-relay-r10 for the harness and the node
// (devnet's simulateTransaction answer read on 15 Dec: Agave 4.5.0, preBalances beside accounts; one passkey wallet costs
// 1,140,575 lamports there) and on web3.js's own sendRawTransaction (a non-200 HTTP answer from the node is thrown as
// "<status> <statusText>: <body>"; any other fetch error is passed through unchanged). The errors a send can fail with
// were produced with Node 22.23.2's own fetch (undici) on this machine, 15 Dec:
//   - a listener whose backlog is full, so the TCP handshake never completes (nothing leaves the machine):
//       TypeError "fetch failed", cause ConnectTimeoutError code UND_ERR_CONNECT_TIMEOUT "Connect Timeout Error" (10 s);
//   - a local https server with a self-signed certificate (the handshake fails before any request is written):
//       TypeError "fetch failed", cause Error code DEPTH_ZERO_SELF_SIGNED_CERT "self-signed certificate".
// Round 12 adds two more real fetch errors from the same Node (22.23.2, 15 Dec), both raised before a byte is written:
//   - fetch("http://[2001:db8::1]:8899/") on a host with no IPv6 route (a lambda with IPv4-only egress resolving an AAAA):
//       TypeError "fetch failed", cause Error code ENETUNREACH "connect ENETUNREACH 2001:db8::1:8899 - Local (:::0)";
//   - a local https server (openssl root, intermediate, leaf; the server sends the leaf only; the root in NODE_EXTRA_CA_CERTS):
//       TypeError "fetch failed", cause Error code UNABLE_TO_VERIFY_LEAF_SIGNATURE "unable to verify the first certificate".
// Sponsor balance assumed: 2 SOL (a devnet faucet top-up), far above the reserve.
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const who = vi.hoisted(() => ({ userId: "user-1" }));
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  return { ...real, session: async () => ({ ok: true, data: { userId: who.userId, db: {} } }) };
});
vi.mock("../src/lib/pay/limits", async (orig) => {
  const real = await orig<typeof import("../src/lib/pay/limits")>();
  const store = async () => (await import("./pay-limits-env")).testLimits() as unknown as import("../src/lib/pay/limits").LimitStore & import("../src/lib/pay/limits").Counter;
  return {
    ...real,
    defaultLimits: {
      attempt: async (...a: Parameters<typeof real.defaultLimits.attempt>) => (await store()).attempt(...a),
      sponsor: async (...a: Parameters<typeof real.defaultLimits.sponsor>) => (await store()).sponsor(...a),
      hit: async (...a: Parameters<typeof real.defaultLimits.hit>) => (await store()).hit(...a),
    },
  };
});

import { POST } from "../src/app/api/relay/route";
import { LAZORKIT_PROGRAM } from "../src/lib/relay/check";
import { testDb } from "./pay-limits-env";

const sdkRequire = createRequire(createRequire(import.meta.url).resolve("@lazorkit/wallet/package.json"));
const ix = sdkRequire(join(dirname(sdkRequire.resolve("@lazorkit/sdk-legacy")), "utils", "instructions.js")) as Record<string, (p: Record<string, unknown>) => TransactionInstruction>;

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const WALLET = 1_140_575;
const BALANCE = 2_000_000_000;
const PROGRAM = new PublicKey(LAZORKIT_PROGRAM.toBase58());
const key = () => Keypair.generate().publicKey;
const okAt = (value: unknown) => ({ jsonrpc: "2.0", result: { context: { slot: 100 }, value } });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** What the node does to the one sendTransaction call: throw (a fetch error) or answer (a Response). */
type SendFate = () => Response | never;
function devnet(onSend: SendFate) {
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith("https://rpc.test")) throw new Error(`unexpected fetch ${String(input)}`);
    const body = JSON.parse(String(init?.body)) as { method: string; id: number };
    if (body.method === "sendTransaction") return onSend();
    const answer = (): object => {
      if (body.method === "getGenesisHash") return { jsonrpc: "2.0", result: DEVNET };
      if (body.method === "getSignatureStatuses") return okAt([null]);
      if (body.method === "simulateTransaction") {
        const after = BALANCE - WALLET;
        return okAt({ err: null, logs: [], preBalances: [BALANCE], postBalances: [after], accounts: [{ lamports: after, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] });
      }
      return { jsonrpc: "2.0", error: { code: -32601, message: `no stub ${body.method}` } };
    };
    return new Response(JSON.stringify({ ...answer(), id: body.id }), { status: 200, headers: { "content-type": "application/json" } });
  });
}

const call = (method: string, params: unknown) =>
  POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-real-ip": "203.0.113.5" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));

const wallet = () =>
  Buffer.from(
    new VersionedTransaction(
      new TransactionMessage({
        payerKey: SPONSOR.publicKey,
        recentBlockhash: "11111111111111111111111111111111",
        instructions: [ix.createCreateWalletIx({ payer: SPONSOR.publicKey, walletPda: key(), vaultPda: key(), authorityPda: key(), userSeed: Keypair.generate().publicKey.toBytes(), authType: 0, authBump: 255, credentialOrPubkey: key().toBytes(), programId: PROGRAM })],
      }).compileToV0Message(),
    ).serialize(),
  ).toString("base64");

async function send(): Promise<{ status: number; signature: string | undefined }> {
  const r = await call("signAndSendTransaction", { transaction: wallet() });
  const body = (await r.json()) as { error?: { data?: { signature?: string } } };
  return { status: r.status, signature: body.error?.data?.signature };
}

beforeEach(() => testDb.exec("truncate public.pay_limit_counters"));

describe("a send that cannot have landed is never reported as maybe-sent (round 12)", () => {
  // README promise 4. neverConnected (relay.ts) lists ECONNREFUSED, ENOTFOUND, EAI_AGAIN, UND_ERR_CONNECT_TIMEOUT and any
  // code containing CERT or starting ERR_TLS / ERR_SSL. Two connect-phase failures Node really raises are not on it.

  it("control: a connection reset after the request was written may have landed: 502 with the signature", async () => {
    devnet(() => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
    });
    const r = await send();
    expect(r.status).toBe(502);
    expect(r.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
  });

  it("ENETUNREACH (no route to the node: connect() failed, nothing was transmitted) is answered 429, not 502 with a signature", async () => {
    devnet(() => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ENETUNREACH 2001:db8::1:8899 - Local (:::0)"), { code: "ENETUNREACH", errno: -101, syscall: "connect", address: "2001:db8::1", port: 8899 }) });
    });
    expect(await send()).toEqual({ status: 429, signature: undefined });
  });

  it("UNABLE_TO_VERIFY_LEAF_SIGNATURE (the node's edge sent an incomplete certificate chain: the handshake failed, nothing was transmitted) is answered 429, not 502 with a signature", async () => {
    devnet(() => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("unable to verify the first certificate"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }) });
    });
    expect(await send()).toEqual({ status: 429, signature: undefined });
  });
});
