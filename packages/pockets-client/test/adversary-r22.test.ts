// Adversary round 22.
import { describe, expect, it } from "vitest";
import { PROGRAM_ID, decodeEventData, discriminator as sha256Disc, eventAuthorityPda, eventsFromInnerInstructions, fillGoals, previewSplit } from "../src/index";

describe("fillGoals reads each room once", () => {
  // Spec: "Inputs that cannot be encoded faithfully are refused with an error ... an object faking its type";
  // split.ts fillGoals doc: "At most MAX_GOALS rooms", rooms "must be u64 values (a room is never negative)".
  // fillGoals validates with byIndex(rooms).every(isU64) and then reads the elements again with byIndex(rooms).map,
  // so an element that answers differently on the second read gets past the u64 check.
  it("a room that is a valid u64 on the first read and -3n on the second is refused or never returned", () => {
    const rooms: unknown[] = [0n];
    let reads = 0;
    Object.defineProperty(rooms, 0, { get: () => (reads++ === 0 ? 5n : -3n), enumerable: true });
    let out: bigint[] | undefined;
    try {
      out = fillGoals(10n, rooms as bigint[]);
    } catch {
      return; // refusing the object is a faithful outcome
    }
    for (const x of out) expect(x >= 0n && x <= 10n).toBe(true);
  });
});

describe("previewSplit reads the rooms length once", () => {
  // Spec: "Hostile input never causes a hang or unbounded work". previewSplit checks rooms.length === 4 and then
  // byIndex(rooms) reads length again; a Proxy that says 4 and then 1e7 makes it allocate and map 1e7 entries.
  it("rooms whose length changes after the check is not copied at the new length", () => {
    let lengthReads = 0;
    const real = [1n, 1n, 1n, 1n];
    const rooms = new Proxy(real, {
      get(t, p, r) {
        if (p === "length") return lengthReads++ === 0 ? 4 : 10_000_000;
        return Reflect.get(t, p, r);
      },
    });
    const t = Date.now();
    try {
      previewSplit(100n, [1000, 1000, 1000, 1000], rooms as unknown as bigint[]);
    } catch {
      // refusing is fine
    }
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe("decodeEventData reads a list of numbers once", () => {
  // Spec: "Inputs that cannot be encoded faithfully are refused with an error ... an object faking its type".
  // decodeEventData checks each element of a number list over one copy and builds the bytes from a second read, so
  // an element of 0x1e4 (not a byte) on the second read is silently truncated to 0xe4 and a real event comes out.
  it("a list whose first element is 0xe4 on the first read and 0x1e4 on the second is refused", () => {
    // InvoiceCancelled: tag, discriminator, profile (32 bytes), id (16 bytes)
    const good = Array.from({ length: 56 }, (_, i) => (i % 7) + 1);
    const arr: number[] = [0xe4, 0x45, 0xa5, 0x2e, 0x51, 0xcb, 0x9a, 0x1d, ...good];
    // the real discriminator of event:InvoiceCancelled
    const disc = Array.from(sha256Disc("event:InvoiceCancelled"));
    arr.splice(8, 8, ...disc);
    let reads = 0;
    Object.defineProperty(arr, 0, { get: () => (reads++ === 0 ? 0xe4 : 0x1e4), enumerable: true });
    expect(() => decodeEventData(arr)).toThrow();
  });
});

describe("hostile base58 of the largest legal length", () => {
  // Spec: "More than 1 s on hostile input of realistic RPC size (about 1 MB of JSON)".
  it("1 MB of this program's own self-CPI instructions with 466-character data is skipped in under a second", () => {
    const keys = [PROGRAM_ID, eventAuthorityPda()[0]];
    const data = "z".repeat(466);
    const n = Math.floor(1_000_000 / (data.length + 40));
    const inner = JSON.parse(
      JSON.stringify([{ index: 0, instructions: Array.from({ length: n }, () => ({ programIdIndex: 0, accounts: [1], data })) }]),
    );
    const t = Date.now();
    expect(eventsFromInnerInstructions(inner, keys)).toEqual([]);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});
