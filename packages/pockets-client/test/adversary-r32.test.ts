// Adversary round 32: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { describe, expect, it } from "vitest";
import { readList } from "../src/index";

// Spec: "Where its doc says it skips or returns null, it never throws."
// split.ts `readList` is exported (index.ts: export * from "./split") and its doc says: "Null when `v` is not a list,
// has more than `max` entries (before anything is copied), or has an element defined by a getter." A hostile value
// that cannot be inspected (a revoked Proxy, a Proxy whose descriptor trap throws) is not a list, yet `isList`
// (Array.isArray) and `Object.getOwnPropertyDescriptor` run bare inside `readList`, so it throws instead of returning null.
describe("readList returns null for a value that cannot be inspected, as its doc says, and never throws", () => {
  it("returns null for a revoked Proxy of an array", () => {
    const { proxy, revoke } = Proxy.revocable([], {});
    revoke();
    expect(readList(proxy, 4)).toBeNull();
  });

  it("returns null for a Proxy of an array whose descriptor trap throws", () => {
    const proxy = new Proxy([1, 2, 3, 4], {
      getOwnPropertyDescriptor() {
        throw new Error("trap");
      },
    });
    expect(readList(proxy, 4)).toBeNull();
  });
});
