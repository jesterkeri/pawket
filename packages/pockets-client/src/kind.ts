/** The typed-array kind ("Uint8Array", ...) from the engine's own slot, or undefined for anything else (a DataView
 *  included). Unlike Object.prototype.toString, an object cannot fake it with its own Symbol.toStringTag. */
const getter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag)!.get!;
export const typedArrayKind = (v: unknown): string | undefined => getter.call(v) as string | undefined;
const lengthGetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), "length")!.get!;
/** A typed array's real element count from the engine's own slot: an own `length` property can say anything. */
export const typedArrayLength = (v: ArrayBufferView): number => lengthGetter.call(v) as number;
