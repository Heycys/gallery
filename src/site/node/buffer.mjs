// Node's Buffer over Uint8Array: what Gallery's server uses of it (site/build.mjs puts this in the place of node:buffer).

const encoder = new TextEncoder();
const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });
const HEX = Array.from({ length: 256 }, (_, at) => at.toString(16).padStart(2, "0"));
const CHUNK = 0x2000;

const latin1Of = (bytes) => {
  let text = "";
  for (let at = 0; at < bytes.length; at += CHUNK) text += String.fromCharCode.apply(null, bytes.subarray(at, at + CHUNK));
  return text;
};
const bytesOfLatin1 = (text) => {
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
  return bytes;
};
const nameOf = (encoding) => String(encoding ?? "utf8").toLowerCase().replace("-", "");

function encode(text, encoding) {
  switch (nameOf(encoding)) {
    case "utf8": return encoder.encode(text);
    case "latin1": case "binary": case "ascii": return bytesOfLatin1(text);
    case "hex": return Uint8Array.from(text.match(/[0-9a-f]{2}/gi) ?? [], (pair) => parseInt(pair, 16));
    case "base64": case "base64url": {
      const plain = text.replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "");
      return bytesOfLatin1(atob(plain.length % 4 === 1 ? plain.slice(0, -1) : plain));
    }
    case "utf16le": case "ucs2": {
      const bytes = new Uint8Array(text.length * 2);
      const view = new DataView(bytes.buffer);
      for (let at = 0; at < text.length; at++) view.setUint16(at * 2, text.charCodeAt(at), true);
      return bytes;
    }
    default: throw new TypeError(`Unknown encoding: ${encoding}`);
  }
}

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export class Buffer extends Uint8Array {
  static get [Symbol.species]() { return Buffer; }

  static from(value, encoding, length) {
    if (typeof value === "string") return Buffer.over(encode(value, encoding));
    if (value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer)) return new Buffer(value, encoding, length);
    if (value?.type === "Buffer" && Array.isArray(value.data)) return Buffer.from(value.data);
    const made = new Buffer(value.length ?? 0);
    made.set(value);
    return made;
  }

  /** The bytes of `bytes`, not copied. */
  static over(bytes) { return new Buffer(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  static alloc(size, fill, encoding) { const made = new Buffer(size); return fill === undefined ? made : made.fill(fill, 0, size, encoding); }
  static allocUnsafe(size) { return new Buffer(size); }
  static allocUnsafeSlow(size) { return new Buffer(size); }
  static isBuffer(value) { return value instanceof Buffer; }
  static isEncoding(name) { return /^(utf-?8|latin1|binary|ascii|hex|base64(url)?|utf-?16le|ucs-?2)$/i.test(name); }
  static byteLength(value, encoding) { return typeof value === "string" ? encode(value, encoding).length : value.byteLength; }

  static concat(list, total = list.reduce((sum, each) => sum + each.length, 0)) {
    const made = new Buffer(total);
    let at = 0;
    for (const each of list) {
      if (at >= total) break;
      const part = at + each.length > total ? each.subarray(0, total - at) : each;
      made.set(part, at);
      at += part.length;
    }
    return made;
  }

  static compare(a, b) {
    const most = Math.min(a.length, b.length);
    for (let at = 0; at < most; at++) if (a[at] !== b[at]) return a[at] < b[at] ? -1 : 1;
    return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
  }

  toString(encoding, start = 0, end = this.length) {
    const bytes = start === 0 && end >= this.length ? this : this.subarray(start, end);
    switch (nameOf(encoding)) {
      case "utf8": return utf8.decode(bytes);
      case "latin1": case "binary": return latin1Of(bytes);
      case "ascii": return latin1Of(bytes.map((byte) => byte & 127));
      case "hex": { let text = ""; for (const byte of bytes) text += HEX[byte]; return text; }
      case "base64": return btoa(latin1Of(bytes));
      case "base64url": return btoa(latin1Of(bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      case "utf16le": case "ucs2": return new TextDecoder("utf-16le", { ignoreBOM: true }).decode(bytes);
      default: throw new TypeError(`Unknown encoding: ${encoding}`);
    }
  }

  toJSON() { return { type: "Buffer", data: [...this] }; }
  equals(other) { return this.length === other.length && Buffer.compare(this, other) === 0; }
  compare(other) { return Buffer.compare(this, other); }
  slice(start, end) { return this.subarray(start, end); }

  copy(target, at = 0, start = 0, end = this.length) {
    const part = this.subarray(start, Math.min(end, start + target.length - at));
    target.set(part, at);
    return part.length;
  }

  write(text, offset = 0, length = this.length - offset, encoding = "utf8") {
    if (typeof offset === "string") [encoding, offset, length] = [offset, 0, this.length];
    if (typeof length === "string") [encoding, length] = [length, this.length - offset];
    const bytes = encode(text, encoding).subarray(0, Math.min(length, this.length - offset));
    this.set(bytes, offset);
    return bytes.length;
  }

  fill(value, start = 0, end = this.length, encoding = "utf8") {
    if (typeof value !== "string") return super.fill(value, start, end);
    const bytes = encode(value, encoding);
    if (!bytes.length) return super.fill(0, start, end);
    for (let at = start; at < end; at++) this[at] = bytes[(at - start) % bytes.length];
    return this;
  }

  indexOf(value, from = 0, encoding = "utf8") {
    if (typeof value === "number") return super.indexOf(value & 255, from);
    const wanted = typeof value === "string" ? encode(value, encoding) : value;
    if (!wanted.length) return from;
    for (let at = super.indexOf(wanted[0], from); at !== -1; at = super.indexOf(wanted[0], at + 1)) {
      let same = 1;
      while (same < wanted.length && this[at + same] === wanted[same]) same++;
      if (same === wanted.length) return at;
    }
    return -1;
  }

  lastIndexOf(value, from = this.length, encoding = "utf8") {
    if (typeof value === "number") return super.lastIndexOf(value & 255, from);
    const wanted = typeof value === "string" ? encode(value, encoding) : value;
    for (let at = Math.min(from, this.length - wanted.length); at >= 0; at--) {
      let same = 0;
      while (same < wanted.length && this[at + same] === wanted[same]) same++;
      if (same === wanted.length) return at;
    }
    return -1;
  }

  includes(value, from, encoding) { return this.indexOf(value, from, encoding) !== -1; }

  readUIntLE(at, bytes) { let value = 0; for (let i = bytes - 1; i >= 0; i--) value = value * 256 + this[at + i]; return value; }
  readUIntBE(at, bytes) { let value = 0; for (let i = 0; i < bytes; i++) value = value * 256 + this[at + i]; return value; }
}

// The numbers' readers and writers: Node's names over DataView's.
for (const [name, method, size] of [["UInt8", "Uint8", 1], ["Int8", "Int8", 1], ["UInt16", "Uint16", 2], ["Int16", "Int16", 2], ["UInt32", "Uint32", 4], ["Int32", "Int32", 4], ["BigUInt64", "BigUint64", 8], ["BigInt64", "BigInt64", 8], ["Float", "Float32", 4], ["Double", "Float64", 8]]) {
  for (const end of size === 1 ? [""] : ["LE", "BE"]) {
    Buffer.prototype[`read${name}${end}`] = function read(at = 0) { return viewOf(this)[`get${method}`](at, end === "LE"); };
    Buffer.prototype[`write${name}${end}`] = function write(value, at = 0) { viewOf(this)[`set${method}`](at, value, end === "LE"); return at + size; };
  }
}

export const constants = { MAX_LENGTH: 2 ** 31 - 1, MAX_STRING_LENGTH: 2 ** 29 - 24 };
export const isUtf8 = (bytes) => {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
};
export default { Buffer, constants, isUtf8 };
