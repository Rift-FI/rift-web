/**
 * The slice of MessagePack that Hyperliquid's L1 action hash needs.
 *
 * WHY HAND-ROLLED
 * An L1 action (an order, a cancel) is authenticated by
 *   keccak256( msgpack(action) || nonce || vault flag [|| expiry] )
 * so the bytes have to match what Hyperliquid's own SDK produces, exactly.
 * A general msgpack library would do, but this is a wallet: a dependency
 * that sees action payloads is supply-chain surface for no benefit, and
 * the encoder is small enough to pin with test vectors instead.
 *
 * MAP KEY ORDER IS PART OF THE SIGNATURE. Hyperliquid's docs call this
 * out as a common mistake. We encode a plain object in its own insertion
 * order and never sort, so callers must build action objects with fields
 * in the order Hyperliquid documents.
 *
 * Supports exactly what actions contain: null, bool, integers, float64,
 * strings, arrays, plain objects. Anything else throws rather than
 * guessing, because a silently different encoding is a rejected order at
 * best and a wrong order at worst.
 */

export type Packable =
  | null
  | boolean
  | number
  | string
  | Packable[]
  | { [k: string]: Packable };

class Writer {
  private parts: number[] = [];

  byte(b: number): void {
    this.parts.push(b & 0xff);
  }

  bytes(b: Uint8Array): void {
    for (const x of b) this.parts.push(x);
  }

  /** Big-endian, which is what MessagePack uses throughout. */
  uint(value: number, width: number): void {
    for (let i = width - 1; i >= 0; i--) {
      this.parts.push(Math.floor(value / 2 ** (8 * i)) & 0xff);
    }
  }

  done(): Uint8Array {
    return new Uint8Array(this.parts);
  }
}

const utf8 = new TextEncoder();

function packString(w: Writer, s: string): void {
  const bytes = utf8.encode(s);
  const n = bytes.length;
  if (n < 32) w.byte(0xa0 | n);
  else if (n < 0x100) {
    w.byte(0xd9);
    w.uint(n, 1);
  } else if (n < 0x10000) {
    w.byte(0xda);
    w.uint(n, 2);
  } else {
    w.byte(0xdb);
    w.uint(n, 4);
  }
  w.bytes(bytes);
}

function packNumber(w: Writer, n: number): void {
  if (!Number.isFinite(n)) throw new Error("msgpack: cannot encode " + String(n));
  if (!Number.isInteger(n)) {
    // float64. Actions use strings for prices and sizes, so this is rare,
    // but encoding it wrong silently would be worse than not supporting it.
    w.byte(0xcb);
    const buf = new ArrayBuffer(8);
    new DataView(buf).setFloat64(0, n, false);
    w.bytes(new Uint8Array(buf));
    return;
  }
  if (n >= 0) {
    if (n < 0x80) w.byte(n);
    else if (n < 0x100) {
      w.byte(0xcc);
      w.uint(n, 1);
    } else if (n < 0x10000) {
      w.byte(0xcd);
      w.uint(n, 2);
    } else if (n < 0x100000000) {
      w.byte(0xce);
      w.uint(n, 4);
    } else {
      w.byte(0xcf);
      w.uint(n, 8);
    }
    return;
  }
  if (n >= -32) w.byte(0xe0 | (n + 32));
  else if (n >= -0x80) {
    w.byte(0xd0);
    w.uint(n + 0x100, 1);
  } else if (n >= -0x8000) {
    w.byte(0xd1);
    w.uint(n + 0x10000, 2);
  } else if (n >= -0x80000000) {
    w.byte(0xd2);
    w.uint(n + 0x100000000, 4);
  } else {
    w.byte(0xd3);
    const buf = new ArrayBuffer(8);
    new DataView(buf).setBigInt64(0, BigInt(n), false);
    w.bytes(new Uint8Array(buf));
  }
}

function pack(w: Writer, v: Packable): void {
  if (v === null || v === undefined) {
    w.byte(0xc0);
    return;
  }
  if (typeof v === "boolean") {
    w.byte(v ? 0xc3 : 0xc2);
    return;
  }
  if (typeof v === "number") {
    packNumber(w, v);
    return;
  }
  if (typeof v === "string") {
    packString(w, v);
    return;
  }
  if (Array.isArray(v)) {
    const n = v.length;
    if (n < 16) w.byte(0x90 | n);
    else if (n < 0x10000) {
      w.byte(0xdc);
      w.uint(n, 2);
    } else {
      w.byte(0xdd);
      w.uint(n, 4);
    }
    for (const item of v) pack(w, item);
    return;
  }
  if (typeof v === "object") {
    // Insertion order, deliberately not sorted -- see the header.
    const keys = Object.keys(v).filter((k) => (v as any)[k] !== undefined);
    const n = keys.length;
    if (n < 16) w.byte(0x80 | n);
    else if (n < 0x10000) {
      w.byte(0xde);
      w.uint(n, 2);
    } else {
      w.byte(0xdf);
      w.uint(n, 4);
    }
    for (const k of keys) {
      packString(w, k);
      pack(w, (v as any)[k]);
    }
    return;
  }
  throw new Error("msgpack: unsupported value of type " + typeof v);
}

export function encode(value: Packable): Uint8Array {
  const w = new Writer();
  pack(w, value);
  return w.done();
}
