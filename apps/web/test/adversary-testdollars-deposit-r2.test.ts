// Adversary round 2 against test dollars (commit 052fedb). Each test states the rule it holds the code to.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Rig, addUser, clearDb, freshDb, newWallet } from "./testdollars-env";

const session = vi.fn();
vi.mock("@/lib/data/shared", () => ({ session: () => session(), UNREACHABLE: "Pawket can't reach its data service right now. Try again in a moment." }));
let injected: unknown = null;
vi.mock("@/lib/testdollars/deps", () => ({ defaultDeps: () => injected }));

let db: PGlite;
let rig: Rig;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await clearDb(db); rig = new Rig(db); injected = rig.deps(); });

describe("the sign-up route's body read is bounded like its other waits", () => {
  // Spec: "Every request ends within 60 seconds (Vercel's limit) and never throws." The pay route reads its body with a
  // size cap and a 1.5 s deadline (readBody); the sign-up route calls request.json(), which waits for the whole body
  // with no deadline and no size cap. A signed-in client that sends its headers and then stalls the body holds the
  // request open until the platform kills it, and nothing it was doing counts against the budget it was promised.
  it("a signed-in client that stalls the body gets an answer well inside the 60-second limit", async () => {
    const user = await addUser(db, newWallet());
    session.mockResolvedValue({ ok: true, data: { userId: user } });
    const { POST } = await import("../src/app/api/test-dollars/signup/route");
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new TextEncoder().encode('{"wallet":')); } }); // never closes
    const req = new Request("http://x/api/test-dollars/signup", { method: "POST", body, duplex: "half" } as RequestInit);
    const outcome = await Promise.race([POST(req).then((r) => `answered ${r.status}`), new Promise<string>((r) => setTimeout(() => r("still open after 15 s"), 15_000))]);
    expect(outcome).toMatch(/^answered/);
    // CHANGED (wallet link): the route reads no body (the wallet is the account's link), so the grant goes ahead
    expect(rig.supply()).toBe(BigInt(50_000_000));
  }, 30_000);
});
