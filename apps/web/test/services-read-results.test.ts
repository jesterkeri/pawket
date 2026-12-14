import { describe, expect, it, vi } from "vitest";

// The read actions are server actions: Next hides the message of an error thrown out of one in production, so each
// returns its reason as data, and the screens' side (services/read/index.ts) turns it back into an Error.
const deps = { current: {} as Record<string, unknown> };
vi.mock("../src/lib/services/read/deps", () => ({ realDeps: () => deps.current }));

const { loadHome, loadMe } = await import("../src/lib/services/read/actions");
const { getHome } = await import("../src/lib/services/read");

describe("the real Home and Me reads", () => {
  it("return a source's own plain reason as data, not as a thrown error", async () => {
    deps.current = { wallet: async () => ({ ok: false, reason: "We couldn’t reach your account just now." }), profile: async () => ({ ok: true, data: null }) };
    expect(await loadHome()).toEqual({ ok: false, reason: "We couldn’t reach your account just now." });
    await expect(getHome()).rejects.toThrow("We couldn’t reach your account just now.");
  });

  it("never pass on an unexpected error's own text", async () => {
    deps.current = { wallet: async () => { throw new Error("connect ECONNREFUSED 10.0.0.4:5432 key=sk_live_x"); }, profile: async () => ({ ok: true, data: null }) };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await loadMe();
    expect(r).toEqual({ ok: false, reason: "We couldn’t load this just now." });
  });
});
