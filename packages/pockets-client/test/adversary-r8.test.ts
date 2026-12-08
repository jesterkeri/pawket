// Adversary round 8: attacks on the client, kept as regression tests (fix the code, never the assertion).
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { cancelInvoice, invoicePda, setInvoiceAmount } from "../src/index";

describe("an invoice id of the wrong length is refused by its length, before anything is copied", () => {
  // 50 MB: a caller's mistake or a hostile value. The length check is O(1); the pre-round-2 code threw at once.
  const huge = new Uint8Array(50_000_000);
  const owner = Keypair.generate().publicKey;
  const profile = Keypair.generate().publicKey;
  const cases: [string, () => unknown][] = [
    ["invoicePda", () => invoicePda(profile, huge)],
    ["cancelInvoice", () => cancelInvoice({ owner, id: huge })],
    ["setInvoiceAmount", () => setInvoiceAmount({ owner, id: huge, amount: 1n })],
  ];
  for (const [label, run] of cases) {
    it(`${label} throws on a 50 MB id in well under a second`, () => {
      const t = performance.now();
      expect(run).toThrow();
      const ms = performance.now() - t;
      expect(ms).toBeLessThan(250);
    });
  }
});
