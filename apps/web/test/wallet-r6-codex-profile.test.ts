// Codex wallet round 6, #1: the profile only gives the display currency, so a wallet is checked without one.
import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ profile: { ok: true, data: null } as unknown, asked: [] as string[] }));
vi.mock("@/lib/data/profile", () => ({ getProfile: async () => env.profile }));
vi.mock("@/lib/data/wallet", () => ({
  getWalletAddress: async () => ({ ok: true, data: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB" }),
  listHiddenTokens: async () => ({ ok: true, data: [] }),
  hideToken: async () => ({ ok: true, data: { id: "" } }),
  unhideToken: async () => ({ ok: true, data: { id: "" } }),
}));
vi.mock("@/lib/live/wallet", () => ({
  checkWallet: async (_a: string, o: { currency: string }) => (env.asked.push(o.currency), { ok: true, data: { tokens: [{ id: "m", status: "scam" }] } }),
}));

import { loadWallet } from "../src/lib/services/wallet/actions";

beforeEach(() => (env.asked = []));

describe("a linked wallet is checked whatever the profile's state", () => {
  it.each([
    ["no profile saved yet", { ok: true, data: null }],
    ["the profile not readable just now", { ok: false, reason: "We couldn’t load your settings." }],
  ])("%s: the verdicts show, in US dollars", async (_n, p) => {
    env.profile = p;
    const r = await loadWallet();
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.tokens.map((t) => t.status)).toEqual(["scam"]);
    expect(env.asked).toEqual(["USD"]);
  });
  it("control: a saved profile's currency is used", async () => {
    env.profile = { ok: true, data: { currency: "NGN" } };
    await loadWallet();
    expect(env.asked).toEqual(["NGN"]);
  });
});
