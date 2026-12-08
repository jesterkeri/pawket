import { PublicKey } from "@solana/web3.js";
import { typedArrayKind, typedArrayLength } from "./kind";
import { isList } from "./split";

const U64_MAX = 0xffffffffffffffffn;
const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

export class Writer {
  private parts: number[] = [];
  bytes(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i++) this.parts.push(b[i]!);
    return this;
  }
  u8(n: number) {
    if (!Number.isInteger(n) || n < 0 || n > 0xff) throw new Error("not a u8");
    this.parts.push(n);
    return this;
  }
  u16(n: number) {
    if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new Error("not a u16");
    this.parts.push(n & 0xff, n >> 8);
    return this;
  }
  u64(n: bigint) {
    if (typeof n !== "bigint" || n < 0n || n > U64_MAX) throw new Error("not a u64");
    for (let i = 0n; i < 8n; i++) this.parts.push(Number((n >> (8n * i)) & 0xffn));
    return this;
  }
  i64(n: bigint) {
    if (typeof n !== "bigint" || n < I64_MIN || n > I64_MAX) throw new Error("not an i64");
    return this.u64(BigInt.asUintN(64, n));
  }
  bool(b: boolean) {
    // not truthiness: a missing flag (undefined) must not quietly encode as false
    if (typeof b !== "boolean") throw new Error("not a boolean");
    return this.u8(b ? 1 : 0);
  }
  /** Fixed-size arrays have no length prefix. */
  u16Array(a: readonly number[], len: number) {
    if (!isList(a)) throw new Error("expected a list");
    if (a.length !== len) throw new Error(`expected ${len} entries`);
    // an index loop, so a hole in a sparse array is refused by u16() instead of skipped
    for (let i = 0; i < len; i++) this.u16(a[i]!);
    return this;
  }
  u8Array(a: ArrayLike<number>, len: number) {
    if (!isList(a)) throw new Error("expected a list");
    if (a.length !== len) throw new Error(`expected ${len} entries`);
    for (let i = 0; i < a.length; i++) this.u8(a[i]!);
    return this;
  }
  optU16Array(a: readonly number[] | null | undefined, len: number) {
    if (a == null) return this.u8(0);
    this.u8(1);
    return this.u16Array(a, len);
  }
  out(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

/** A Uint8Array (or Buffer) from any JS realm: instanceof fails for one made in an iframe or vm context, and a
 *  Uint16Array or other typed array must not pass, since its elements are not its bytes. */
export const isBytes = (v: unknown): v is Uint8Array => typedArrayKind(v) === "Uint8Array";
/** A copy of exactly 32 real bytes (counted by the engine, not an own `length`), or null. */
export const key32 = (v: unknown): Uint8Array | null => (isBytes(v) && typedArrayLength(v) === 32 ? new Uint8Array(v) : null);

export class Reader {
  private view: DataView;
  pos = 0;
  private data: Uint8Array;
  constructor(input: Uint8Array) {
    if (!isBytes(input)) throw new Error("data must be a Uint8Array of bytes");
    // A copy made from the engine's own length: an own `length` property on the input can say anything.
    const data = new Uint8Array(input);
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  private need(n: number) {
    if (this.pos + n > this.data.length) throw new Error("data too short");
  }
  u8() {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }
  u16() {
    this.need(2);
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  u32() {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  u64() {
    this.need(8);
    const v = this.view.getBigUint64(this.pos, true);
    this.pos += 8;
    return v;
  }
  i64() {
    this.need(8);
    const v = this.view.getBigInt64(this.pos, true);
    this.pos += 8;
    return v;
  }
  bytes(n: number) {
    this.need(n);
    // a copy: Buffer.slice (what RPC account data is) would share memory with the input
    const v = Uint8Array.from(this.data.subarray(this.pos, this.pos + n));
    this.pos += n;
    return v;
  }
  pubkey() {
    return new PublicKey(this.bytes(32));
  }
  u16Array4(): [number, number, number, number] {
    return [this.u16(), this.u16(), this.u16(), this.u16()];
  }
  u8Array4(): [number, number, number, number] {
    return [this.u8(), this.u8(), this.u8(), this.u8()];
  }
  u64Array(n: number): bigint[] {
    return Array.from({ length: n }, () => this.u64());
  }
  optionTag() {
    const t = this.u8();
    if (t > 1) throw new Error("bad option tag");
    return t === 1;
  }
  bool() {
    const b = this.u8();
    if (b > 1) throw new Error("bad bool");
    return b === 1;
  }
  /** Throws if bytes are left over. */
  end() {
    if (this.pos !== this.data.length) throw new Error("trailing bytes");
  }
}
