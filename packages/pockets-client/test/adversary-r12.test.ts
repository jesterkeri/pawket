// Adversary round 12.
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { deposit } from "../src/index";

describe("deposit takes a PublicKey from another copy of web3.js, as every other builder does", () => {
  // instructions.ts `key()`: "Only a key is a key: a PublicKey (from any copy of web3.js) whose bytes are exactly 32."
  // Spec: "The client builds every program instruction with the exact accounts ... the program expects."
  // deposit() decides "payer is the owner" with `a.payer instanceof PublicKey`, which is false for a key made by a
  // second copy of the library (the browser build here stands in for a bundle that carries its own web3.js), so the
  // owner's own `useSplit: false` deposit is refused as if a stranger had asked for it.
  const require = createRequire(import.meta.url);
  const other = require("@solana/web3.js/lib/index.browser.cjs.js") as typeof import("@solana/web3.js");
  const owner = other.Keypair.generate().publicKey;
  const token = other.Keypair.generate().publicKey;
  const args = { payer: owner, payerToken: token, profileOwner: owner, cluster: "devnet", goalIds: [], amount: 1n } as const;

  it("control: the same keys build a split deposit", () => {
    expect(deposit({ ...args, useSplit: true }).keys.length).toBe(8);
  });

  it("the owner's useSplit false deposit, with her key from another web3.js copy, is built", () => {
    expect(deposit({ ...args, useSplit: false }).keys.length).toBe(8);
  });
});
