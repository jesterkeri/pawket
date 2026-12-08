// Adversary round 27: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { describe, expect, it } from "vitest";
import { PROGRAM_ID, eventAuthorityPda, eventsFromInnerInstructions } from "../src/index";

describe("eventsFromInnerInstructions does bounded work on a sparse list", () => {
  // Spec: "Hostile input never causes a hang or unbounded work." and events.ts says "RPC JSON can hold anything: a group,
  // instruction or field of the wrong shape is skipped, never thrown on". Every other list the client reads goes through
  // readList (a length cap before any element is touched), but the two `for ... of` loops over `inner` and over each
  // group's `instructions` visit every index of a sparse array: new Array(2 ** 32 - 1) costs about a minute and no memory.
  const keys = [PROGRAM_ID, eventAuthorityPda()[0]];
  const HOLES = 2 ** 27; // about 2 s today; a bounded implementation answers in microseconds

  it("a sparse `inner` of 2^27 holes returns in well under a second", () => {
    const inner = new Array(HOLES);
    const t0 = performance.now();
    const events = eventsFromInnerInstructions(inner as never, keys);
    const ms = performance.now() - t0;
    expect(events).toEqual([]);
    expect(ms).toBeLessThan(500);
  });

  it("a sparse `instructions` of 2^27 holes returns in well under a second", () => {
    const instructions = new Array(HOLES);
    const t0 = performance.now();
    const events = eventsFromInnerInstructions([{ index: 0, instructions }] as never, keys);
    const ms = performance.now() - t0;
    expect(events).toEqual([]);
    expect(ms).toBeLessThan(500);
  });
});
