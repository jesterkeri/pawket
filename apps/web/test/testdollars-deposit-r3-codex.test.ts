// Codex deposit round 3 (REVIEW.md at 639da2f): the reply, stored-expiry and marker-context findings, each by the test
// name the review gave. The link findings (vault, relink while pending, devnet node, wall clock) are in walletlink.test.ts.
import { PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { preflightRefused, proveMarker } from "../src/lib/testdollars/chain";
import { storedHeight } from "../src/lib/testdollars/store";

const message = "Transaction simulation failed";

describe("P0: malformed_preflight_error_object_or_inner_instruction_error_keeps_reservation", () => {
  it("control: whole refusals with Solana's own errors give the reservation back", () => {
    for (const err of [{ InstructionError: [0, "InvalidAccountData"] }, { InstructionError: [3, { Custom: 6 }] }, { InstructionError: [1, { Custom: 4294967295 }] }, { InstructionError: [0, { BorshIoError: "bad" }] }, { InstructionError: [0, "BorshIoError"] }])
      expect(preflightRefused({ code: -32002, message, data: { err } }), JSON.stringify(err)).toBe(true);
  });
  it("an error object without its message text, or with a non-string one, is not a refusal", () => {
    expect(preflightRefused({ code: -32002, data: { err: "AccountNotFound" } })).toBe(false);
    expect(preflightRefused({ code: -32002, message: 7, data: { err: "AccountNotFound" } })).toBe(false);
    expect(preflightRefused({ code: -32002, message: null, data: { err: "AccountNotFound" } })).toBe(false);
    expect(preflightRefused([{ code: -32002, message, data: { err: "AccountNotFound" } }])).toBe(false);
    expect(preflightRefused({ code: -32002, message, data: [{ err: "AccountNotFound" }] })).toBe(false);
  });
  it("an InstructionError whose inner error is not one of Solana's is not a refusal", () => {
    for (const inner of ["NotAnInstructionError", "", {}, { Custom: -1 }, { Custom: 1.5 }, { Custom: 4294967296 }, { Custom: "6" }, { BorshIoError: 1 }, { Custom: 6, extra: 1 }, { Other: 1 }, [], null, 6])
      expect(preflightRefused({ code: -32002, message, data: { err: { InstructionError: [0, inner] } } }), JSON.stringify(inner)).toBe(false);
  });
});

describe("P0: sweep_keeps_reservation_when_database_expiry_is_not_a_bigint_representation", () => {
  it("a bigint as PostgREST gives it is read: a JSON number, or a canonical decimal string", () => {
    expect(storedHeight(123)).toBe(123);
    expect(storedHeight("123")).toBe(123);
    expect(storedHeight("9007199254740991")).toBe(9007199254740991);
  });
  it("anything else is no height at all, so proveMarker keeps the grant reserved", async () => {
    const chain = { finalizedHeight: async () => ({ height: 5000, slot: 6000 }), markerAt: async () => ({ exists: false, slot: 6000 }) };
    for (const raw of [true, false, null, undefined, "", "0", "012", "1e3", "12a", " 12", "-5", "9007199254740993", 0, -1, 1.5, Number.NaN, {}, [7]]) {
      const h = storedHeight(raw);
      expect(Number.isNaN(h), JSON.stringify(raw)).toBe(true);
      expect(await proveMarker(chain, new PublicKey("11111111111111111111111111111112"), h), JSON.stringify(raw)).toBe("unknown");
    }
  });
});

describe("P1: marker_presence_in_a_malformed_context_cannot_confirm_a_grant", () => {
  const marker = new PublicKey("11111111111111111111111111111112");
  const chain = (read: { exists: unknown; slot: unknown }) => ({
    finalizedHeight: async () => ({ height: 200, slot: 300 }),
    markerAt: async () => read as { exists: boolean; slot: number },
  });
  it("control: the marker present in a real finalized read at that slot is landed", async () => {
    expect(await proveMarker(chain({ exists: true, slot: 300 }), marker, 100)).toBe("landed");
  });
  it("present in a read whose slot is missing, not whole, negative or older than the height's proves nothing", async () => {
    for (const slot of [undefined, null, "300", 300.5, -1, Number.NaN, 299, 2 ** 60])
      expect(await proveMarker(chain({ exists: true, slot }), marker, 100), String(slot)).toBe("unknown");
  });
});
