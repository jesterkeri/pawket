// Adversary round 23 on the sign-in journey. Spec: src/lib/demo/AGENTS.md (a demo account request is bounded by its
// platform limit; "Every answer is plain English that is true"), src/app/api/demo-account/route.ts (maxDuration 30, its
// calls "end within 28 s"), and the brief's goal "a request runs past its platform time limit".
// Same harness as adversary-signin-r19.test.ts (a store of slow fakes under fake timers), with one addition: the
// server's wall clock is stepped back (NTP, a VM resumed, a leap smear) while the request is running. Everywhere else a
// request's budget is a performance.now() time (src/lib/testdollars/deps.ts, src/lib/walletlink/server.ts); the demo
// route's budget is Date.now().
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.useRealTimers());

describe("the demo account route ends inside its own deadline when the server's clock is stepped back (brief: 'a request runs past its platform time limit')", () => {
  const CALL_MS = 7_000; // account.ts CALL_MS: the longest the real client waits for one call

  /** Runs one request against a store whose every call takes CALL_MS and whose record and removal fail. `stepBack`
   *  steps the wall clock back an hour once the first record has failed. Returns how long the request ran (virtual ms). */
  async function ran(stepBack: boolean): Promise<{ ms: number; limit: number }> {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const { createDemoAccount } = await import("../src/lib/demo/account");
    const { maxDuration } = await import("../src/app/api/demo-account/route");
    let stepped = false;
    const slow = <T>(then: () => T) => new Promise<T>((res, rej) => setTimeout(() => { try { res(then()); } catch (e) { rej(e); } }, CALL_MS));
    const store = {
      takeSlot: () => slow(() => ({ outcome: "ok" as const, slot: 1 })),
      createUser: () => slow(() => "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f"),
      setUser: () =>
        slow(() => {
          if (stepBack && !stepped) {
            stepped = true;
            vi.setSystemTime(Date.now() - 3_600_000);
          }
          throw new Error("timeout");
        }),
      deleteUser: () => slow(() => { throw new Error("timeout"); }),
      reap: () => slow(() => 0),
    };
    const t0 = performance.now(); // monotonic: setSystemTime does not move it
    let done = false;
    const p = createDemoAccount(store, "203.0.113.7").then((r) => ((done = true), r));
    let guard = 0;
    while (!done && guard < 240) {
      await vi.advanceTimersByTimeAsync(500);
      guard++;
    }
    await p;
    return { ms: performance.now() - t0, limit: maxDuration * 1000 };
  }

  it("control: with the clock running forwards the request ends inside maxDuration", async () => {
    const r = await ran(false);
    expect(r.ms).toBeLessThanOrEqual(r.limit);
  });

  it("a wall clock stepped back by an hour after the first failed record does not let the request make more calls than its budget allows", async () => {
    const r = await ran(true);
    expect(r.ms, `the request ran ${r.ms} ms; the route is cut off at ${r.limit} ms`).toBeLessThanOrEqual(r.limit);
  });
});
