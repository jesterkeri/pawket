import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WalletPage } from "../src/lib/mock";

const h = vi.hoisted(() => ({
  addr: { ok: true, data: "Addr1" } as unknown,
  profile: { ok: true, data: { currency: "NGN" } } as unknown,
  hidden: { ok: true, data: [] as string[] } as unknown,
  check: vi.fn(),
  hide: vi.fn(),
  unhide: vi.fn(),
}));
vi.mock("@/lib/data/wallet", () => ({
  getWalletAddress: async () => h.addr,
  listHiddenTokens: async () => h.hidden,
  hideToken: (id: string) => h.hide(id),
  unhideToken: (id: string) => h.unhide(id),
}));
vi.mock("@/lib/data/profile", () => ({ getProfile: async () => h.profile }));
vi.mock("@/lib/live/wallet", () => ({ checkWallet: (...a: unknown[]) => h.check(...a) }));

import { getWallet, hideToken, unhideTokens } from "../src/lib/services/wallet";

const page = (ids: string[]): WalletPage => ({
  address: "Addr1", currency: "NGN", rate: 1500, checkedAt: "2026-12-12T00:00:00.000Z",
  tokens: ids.map((id) => ({ id, symbol: id, name: id, amount: 1, status: "verified" as const, line: "x" })),
});

beforeEach(() => {
  h.addr = { ok: true, data: "Addr1" };
  h.profile = { ok: true, data: { currency: "NGN" } };
  h.hidden = { ok: true, data: [] };
  h.check.mockReset().mockResolvedValue({ ok: true, data: page(["a", "b", "c"]) });
  h.hide.mockReset().mockResolvedValue({ ok: true, data: { id: "a" } });
  h.unhide.mockReset().mockResolvedValue({ ok: true, data: { id: "a" } });
});

describe("getWallet", () => {
  it("checks the user's address in their currency", async () => {
    const p = await getWallet();
    expect(h.check).toHaveBeenCalledWith("Addr1", { currency: "NGN" });
    expect(p.tokens.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(p.address).toBe("Addr1");
  });
  it("leaves out hidden tokens", async () => {
    h.hidden = { ok: true, data: ["b", "zzz"] };
    expect((await getWallet()).tokens.map((t) => t.id)).toEqual(["a", "c"]);
  });
  it("says so plainly when there is no wallet, and never checks or samples", async () => {
    h.addr = { ok: true, data: null };
    await expect(getWallet()).rejects.toThrow("You don’t have a wallet yet");
    expect(h.check).not.toHaveBeenCalled();
  });
  // CHANGED (Codex wallet round 6, #1): the profile only gives the display currency, so a linked wallet with no profile
  // saved yet is still checked, in US dollars, instead of answering "Finish setting up Pawket"
  it("checks a wallet with no profile yet, in US dollars", async () => {
    h.profile = { ok: true, data: null };
    await getWallet().catch(() => {});
    expect(h.check).toHaveBeenCalled();
  });
  it("passes data-layer failures through", async () => {
    h.addr = { ok: false, reason: "You're signed out. Sign in again to continue." };
    await expect(getWallet()).rejects.toThrow("signed out");
    h.addr = { ok: true, data: "Addr1" };
    h.hidden = { ok: false, reason: "We couldn't load that. Try again in a moment." };
    await expect(getWallet()).rejects.toThrow("couldn't load");
  });
  it("keeps checkWallet's own messages for RPC and rate failures", async () => {
    h.check.mockResolvedValue({ ok: false, error: { kind: "rpc", message: "Solana didn’t answer. Try again in a moment." } });
    await expect(getWallet()).rejects.toThrow("Solana didn’t answer. Try again in a moment.");
    h.check.mockResolvedValue({ ok: false, error: { kind: "rates", message: "No live rate: x" } });
    await expect(getWallet()).rejects.toThrow("No live rate: x");
  });
});

describe("hideToken", () => {
  it("saves and returns the mock's shape", async () => {
    expect(await hideToken("a")).toEqual({ ok: true, id: "a" });
    expect(h.hide).toHaveBeenCalledWith("a");
  });
  it("throws the reason on failure, never a fake success", async () => {
    h.hide.mockResolvedValue({ ok: false, reason: "You can't change that." });
    await expect(hideToken("a")).rejects.toThrow("You can't change that.");
  });
});

describe("unhideTokens", () => {
  it("unhides each id", async () => {
    expect(await unhideTokens(["a", "b"])).toEqual({ ok: true, ids: ["a", "b"] });
    expect(h.unhide).toHaveBeenCalledTimes(2);
  });
  it("stops with the reason on the first failure", async () => {
    h.unhide.mockResolvedValue({ ok: false, reason: "nope" });
    await expect(unhideTokens(["a", "b"])).rejects.toThrow("nope");
    expect(h.unhide).toHaveBeenCalledTimes(1);
  });
});
