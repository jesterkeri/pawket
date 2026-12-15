// The relay route answers in time (25 s since Codex r2: the SDK waits 30 s; Vercel cuts at 60 s) even when the database is slow late in a request (adversary relay
// r11's suspicion: a 504 on a send reads as maybe sent). Real route, devnet-shaped node stub as in adversary-relay-r5.
import { Keypair } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

const SPONSOR = Keypair.fromSeed(new Uint8Array(32).fill(7));
const clock = vi.hoisted(() => ({ offset: 0 }));
vi.mock("../src/lib/data/shared", async (orig) => {
  const real = await orig<typeof import("../src/lib/data/shared")>();
  return { ...real, session: async () => ({ ok: true, data: { userId: "user-1", db: {} } }) };
});
vi.mock("../src/lib/pay/limits", () => ({
  defaultLimits: {
    attempt: vi.fn(async () => ({ ok: true as const })),
    hit: vi.fn(async () => ({ ok: true as const })),
    // the database answers nothing once the request is late
    sponsor: vi.fn(() => new Promise(() => {})),
  },
}));
import { POST } from "../src/app/api/relay/route";

const fx = JSON.parse(readFileSync(new URL("./fixtures/relay/create-execute.json", import.meta.url), "utf8")) as { tx: string };
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("a request whose database waits come late in its time answers 429 in time, and sends nothing", async () => {
  vi.stubEnv("PAWKET_SOLANA_CLUSTER", "devnet");
  vi.stubEnv("SOLANA_RPC_URL", "https://rpc.test");
  vi.stubEnv("PAWKET_SPONSOR_SECRET_KEY", JSON.stringify(Array.from(SPONSOR.secretKey)));
  const realNow = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => realNow() + clock.offset);
  let sent = 0;
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { method: string; id: number };
    const at = (value: unknown) => ({ jsonrpc: "2.0", id: body.id, result: { context: { slot: 1 }, value } });
    let answer: object;
    if (body.method === "getGenesisHash") answer = { jsonrpc: "2.0", id: body.id, result: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" };
    else if (body.method === "getSignatureStatuses") answer = at([null]);
    else if (body.method === "simulateTransaction") {
      clock.offset = 54_000; // the node was slow: 54 s of the request are gone
      const after = 1_000_000_000;
      answer = at({ err: null, logs: [], preBalances: [after + 978_200], postBalances: [after], accounts: [{ lamports: after, owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] });
    } else {
      sent++;
      answer = { jsonrpc: "2.0", id: body.id, result: "x" };
    }
    return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
  });
  const t0 = realNow();
  const r = await POST(new Request("https://pawket.test/api/relay", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "signAndSendTransaction", params: { transaction: fx.tx } }) }));
  expect(r.status).toBe(429);
  expect(realNow() - t0).toBeLessThan(2_500); // its time is gone, so not the 5 s a database call may take
  expect(sent).toBe(0);
});
