import { sha256 } from "@noble/hashes/sha256";

export { sha256 };

const enc = new TextEncoder();
/** First 8 bytes of sha256(preimage): Anchor's instruction, account and event discriminators. */
export function discriminator(preimage: string): Uint8Array {
  return sha256(enc.encode(preimage)).slice(0, 8);
}
