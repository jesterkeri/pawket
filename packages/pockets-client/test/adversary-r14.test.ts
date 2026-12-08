// Adversary round 14.
import { runInNewContext } from "node:vm";
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { decodeProfile, initProfile, profilePda, reconcile } from "../src/index";
import { Chain } from "./harness";

describe("a key from a copy of web3.js loaded in another realm (an iframe, a vm context, a test sandbox)", () => {
  // README / spec: "It accepts keys from any copy of web3.js."
  // A copy of web3.js running in another JavaScript realm returns its key bytes as that realm's Uint8Array, which is
  // not `instanceof` this realm's Uint8Array. The key is a genuine 32-byte key; refusing it as "not a PublicKey" is
  // refusing a copy of web3.js. Built here with node:vm, whose Uint8Array is a different constructor.
  const real = Keypair.generate().publicKey;
  const foreign = (k: PublicKey) => {
    const bytes = runInNewContext("(b) => Uint8Array.from(b)")(Array.from(k.toBytes()));
    expect(bytes instanceof Uint8Array).toBe(false); // control: really another realm
    return { toBytes: () => bytes, equals: (o: PublicKey) => k.equals(o), toBase58: () => k.toBase58() } as unknown as PublicKey;
  };

  it("reconcile builds the same instruction for the other realm's key as for the real one", () => {
    const want = reconcile({ owner: real });
    const got = reconcile({ owner: foreign(real) });
    expect(got.keys.map((k) => k.pubkey.toBase58())).toEqual(want.keys.map((k) => k.pubkey.toBase58()));
  });

  it("profilePda accepts it", () => {
    expect(profilePda(foreign(real))[0].toBase58()).toBe(profilePda(real)[0].toBase58());
  });
});

describe("decoders given account data that is not bytes", () => {
  // Spec: "It throws, quickly, on inputs it cannot encode or decode" and "returns garbage instead of throwing" is a defect.
  // README: "Account decoders ... (wrong discriminator or short data throws)".
  // The discriminator is compared element by element, but the fields are read from the underlying buffer's bytes.
  // For a Uint16Array holding the byte values, the two disagree: the check passes and the fields are read from the
  // wrong bytes (zeros interleaved), so a Profile comes back with a different owner and different balances.
  it("a Uint16Array of a real Profile's bytes throws, or decodes to the same profile", () => {
    const chain = new Chain();
    const owner = Keypair.generate();
    chain.send(initProfile({ payer: chain.sponsor.publicKey, owner: owner.publicKey, cluster: "devnet", shares: [4000, 1500, 1000, 500], order: [0, 1, 2, 3] }), [owner]);
    const bytes = chain.data(profilePda(owner.publicKey)[0])!;
    const want = decodeProfile(bytes);
    let got;
    try {
      got = decodeProfile(Uint16Array.from(bytes) as unknown as Uint8Array);
    } catch {
      return; // refusing is fine
    }
    expect(got).toEqual(want);
  });
});
