// Adversary round 2 against the demo accounts. Each test quotes the rule it holds the code to
// (apps/web/src/lib/demo/AGENTS.md). Real migrations in PGlite, a fake admin API: no network.
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoAccount, slotOf, type DemoStore, type Slot } from "../src/lib/demo/account";
import { freshDb } from "./pay-limits-env";

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
beforeEach(async () => { await db.exec("truncate public.demo_accounts restart identity"); });
afterEach(() => { vi.restoreAllMocks(); });

/** demo_take_slot as service_role, the way the server calls it. */
async function take(client: string): Promise<Slot> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    const { rows } = await tx.query("select * from public.demo_take_slot($1, 3, 3600, 100)", [client]);
    return slotOf(rows[0]);
  });
}

describe("every answer is true for the person's situation", () => {
  // AGENTS.md: "Every answer is plain English that is true for the person's situation." and "A slot is never given
  // back, even when making the user then fails." So a client whose attempts all failed (the admin API was down) is
  // refused on its next click with no account ever made from its network.
  it("a refusal after only failed attempts does not claim that accounts were made", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let made = 0;
    const store: DemoStore = {
      takeSlot: (c) => take(c),
      createUser: async () => { throw new Error("admin API down"); },
      setUser: async () => { made++; },
      deleteUser: async () => {}, // added with DemoStore.deleteUser (Codex demo r1)
      reap: async () => 0, // added with DemoStore.reap (Codex demo r2)
    };
    for (let i = 0; i < 3; i++) expect(await createDemoAccount(store, "203.0.113.5")).toMatchObject({ ok: false, status: 503 });
    const r = await createDemoAccount(store, "203.0.113.5");
    expect(made).toBe(0);
    expect(r).toMatchObject({ ok: false, status: 429 });
    if (r.ok) return;
    expect(r.message).not.toMatch(/were just made|accounts were made|just made/i);
  });
});
