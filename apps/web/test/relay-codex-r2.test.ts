// Codex relay r2, finding 5: LazorKit's SDK waits 30 s for one relayer request (KoraClient.call), and reads an HTTP 408 as
// maybe sent. Real route, devnet-shaped node stub as in relay-finish.
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const SDK_WAIT_MS = 30_000;
const s = vi.hoisted(() => ({ offset: 0, sponsorHangs: false }));
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  return { ...real, session: async () => ({ ok: true, data: { userId: "user-1", db: {} } }) };
});
vi.mock("../src/lib/pay/limits", () => ({
  defaultLimits: {
    attempt: vi.fn(async () => ({ ok: true as const })),
    hit: vi.fn(async () => ({ ok: true as const })),
    sponsor: vi.fn(() => (s.sponsorHangs ? new Promise(() => {}) : Promise.resolve({ ok: true as const }))),
  },
}));
import { POST } from "../src/app/api/relay/route";

const fx = JSON.parse(readFileSync(new URL("./fixtures/relay/create-execute.json", import.meta.url), "utf8")) as { tx: string };
const signature = (() => {
  const tx = VersionedTransaction.deserialize(Buffer.from(fx.tx, "base64"));
  tx.sign([SPONSOR]);
  return bs58.encode(tx.signatures[0]!);
})();
const realNow = performance.now.bind(performance);
const now = () => realNow() + s.offset;

/** `slowMs`: how long the node takes to simulate. `send`: its answer to the send. */
function node(slowMs: number, send: (init?: RequestInit) => Promise<Response>) {
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { method: string; id: number };
    const json = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200, headers: { "content-type": "application/json" } });
    if (body.method === "getGenesisHash") return json("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
    if (body.method === "getSignatureStatuses") return json({ context: { slot: 1 }, value: [null] });
    if (body.method === "simulateTransaction") {
      s.offset += slowMs;
      const after = 1_000_000_000;
      return json({ context: { slot: 1 }, value: { err: null, logs: [], preBalances: [after + 978_200], postBalances: [after], accounts: [{ lamports: after, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] } });
    }
    return send(init);
  });
}
const ask = () => POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "signAndSendTransaction", params: { transaction: fx.tx } }) }));

beforeEach(() => {
  s.offset = 0;
  s.sponsorHangs = false;
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  vi.spyOn(performance, "now").mockImplementation(now);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the answer reaches the SDK before it stops waiting", () => {
  it("a database that stops answering late in the request", async () => {
    s.sponsorHangs = true;
    node(24_000, async () => new Response("", { status: 500 }));
    const t0 = now();
    const r = await ask();
    expect(r.status).toBe(429);
    expect(now() - t0).toBeLessThan(SDK_WAIT_MS - 3_000);
  });
  it("a send begun late whose node never answers: maybe sent, with its signature, in time", async () => {
    node(18_500, (init) => new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(init.signal!.reason))));
    const t0 = now();
    const r = await ask();
    expect(r.status).toBe(502);
    expect(((await r.json()) as { error: { data?: { signature?: string } } }).error.data?.signature).toBe(signature);
    expect(now() - t0).toBeLessThan(SDK_WAIT_MS - 3_000);
  }, 20_000);
  it("a simulation that used the request's time sends nothing afterwards", async () => {
    const send = vi.fn(async () => new Response("", { status: 500 }));
    node(29_000, send);
    expect((await ask()).status).toBe(429);
    expect(send).not.toHaveBeenCalled();
  });
});

it("an HTTP 408 to a send may have been forwarded: answered with its signature, not as never sent", async () => {
  node(0, async () => new Response("request timeout", { status: 408, statusText: "Request Timeout" }));
  const r = await ask();
  expect(r.status).toBe(502);
  expect(((await r.json()) as { error: { data?: { signature?: string } } }).error.data?.signature).toBe(signature);
});
