import { describe, expect, it } from "vitest";
import { createCoinGecko, type FetchLike } from "../src/index";

// Adversary round 1. Real timers: the call must give up on its own.
describe("timeouts", () => {
  it("a fetch that never answers ends in a typed error within 15 seconds", async () => {
    const hang: FetchLike = () => new Promise(() => {});
    const cg = createCoinGecko({ fetch: hang, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
    const out = await Promise.race([
      cg.simplePrice(["tether"], ["usd"]),
      new Promise<"hung">((res) => setTimeout(() => res("hung"), 15_000)),
    ]);
    expect(out).not.toBe("hung");
    if (out !== "hung") expect(out.ok).toBe(false);
  }, 20_000);

  it("a body that never finishes ends in a typed error within 15 seconds", async () => {
    const f: FetchLike = async () => ({ status: 200, headers: { get: () => null }, text: () => new Promise<string>(() => {}) });
    const cg = createCoinGecko({ fetch: f, env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" } });
    const out = await Promise.race([
      cg.simplePrice(["tether"], ["usd"]),
      new Promise<"hung">((res) => setTimeout(() => res("hung"), 15_000)),
    ]);
    expect(out).not.toBe("hung");
  }, 20_000);
});
