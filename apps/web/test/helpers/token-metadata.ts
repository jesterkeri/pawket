import { getAddressEncoder } from "@solana/kit";
import { address as toAddress } from "@solana/kit";

// A token-metadata interface account as the SPL layout writes it: a list of entries, each an 8-byte type, a 4-byte
// little-endian length and that many bytes. The metadata entry holds the update authority, the mint, then
// length-prefixed name, symbol and uri, then the additional metadata (a length-prefixed list, empty here).
export const METADATA_TYPE = Buffer.from([112, 132, 90, 90, 11, 88, 157, 87]);

const u32 = (n: number) => {
  const l = Buffer.alloc(4);
  l.writeUInt32LE(n);
  return l;
};
const str = (s: string) => {
  const b = Buffer.from(s, "utf8");
  return Buffer.concat([u32(b.length), b]);
};

export const tlv = (type: Buffer, value: Buffer) => Buffer.concat([type, u32(value.length), value]);

export const metadataEntry = (mint: string, name: string, symbol: string, uri = "") =>
  tlv(METADATA_TYPE, Buffer.concat([Buffer.alloc(32), Buffer.from(getAddressEncoder().encode(toAddress(mint)) as Uint8Array), str(name), str(symbol), str(uri), u32(0)]));

/** An entry of another type, `bytes` long in all (at least 12), to put before the metadata entry. */
export const filler = (bytes: number) => tlv(Buffer.alloc(8, 9), Buffer.alloc(bytes - 12));
