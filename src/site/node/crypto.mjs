// Node's crypto: the synchronous hashes (SHA-256, SHA-1), HMAC and random values Gallery's server uses. The browser's own digests
// are asynchronous, and every caller here is not.
import { Buffer } from "./buffer.mjs";

const K = new Uint32Array(64);
const START = new Uint32Array(8);
{
  const part = (value) => ((value - Math.floor(value)) * 2 ** 32) >>> 0;
  let found = 0;
  for (let n = 2; found < 64; n++) {
    let prime = true;
    for (let by = 2; by * by <= n; by++) if (n % by === 0) { prime = false; break; }
    if (!prime) continue;
    if (found < 8) START[found] = part(Math.sqrt(n));
    K[found++] = part(Math.cbrt(n));
  }
}

function sha256Blocks(state, bytes, from, to, w) {
  for (let at = from; at < to; at += 64) {
    for (let i = 0; i < 16; i++) { const j = at + i * 4; w[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]; }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      w[i] = (w[i - 16] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + w[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i++) {
      const one = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const two = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + one) | 0; d = c; c = b; b = a; a = (one + two) | 0;
    }
    state[0] += a; state[1] += b; state[2] += c; state[3] += d; state[4] += e; state[5] += f; state[6] += g; state[7] += h;
  }
}
function sha1Blocks(state, bytes, from, to, w) {
  const left = (x, n) => (x << n) | (x >>> (32 - n));
  for (let at = from; at < to; at += 64) {
    for (let i = 0; i < 16; i++) { const j = at + i * 4; w[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]; }
    for (let i = 16; i < 80; i++) w[i] = left(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = state;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const next = (left(a, 5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = left(b, 30); b = a; a = next;
    }
    state[0] += a; state[1] += b; state[2] += c; state[3] += d; state[4] += e;
  }
}
const KINDS = {
  sha256: { start: START, run: sha256Blocks, words: 64 },
  sha1: { start: Uint32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0), run: sha1Blocks, words: 80 },
};
const bytesOf = (value, encoding) => (typeof value === "string" ? Buffer.from(value, encoding) : new Uint8Array(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength));

class Hash {
  #kind; #state; #held = new Uint8Array(64); #at = 0; #length = 0; #w;
  constructor(name) {
    this.#kind = KINDS[String(name).toLowerCase().replace("-", "")];
    if (!this.#kind) throw new Error(`Digest method not supported: ${name}`);
    this.#state = this.#kind.start.slice();
    this.#w = new Int32Array(this.#kind.words);
  }
  update(value, encoding) {
    const bytes = bytesOf(value, encoding);
    this.#length += bytes.length;
    let at = 0;
    if (this.#at) {
      at = Math.min(64 - this.#at, bytes.length);
      this.#held.set(bytes.subarray(0, at), this.#at);
      this.#at += at;
      if (this.#at < 64) return this;
      this.#kind.run(this.#state, this.#held, 0, 64, this.#w);
      this.#at = 0;
    }
    const whole = at + ((bytes.length - at) & ~63);
    this.#kind.run(this.#state, bytes, at, whole, this.#w);
    this.#held.set(bytes.subarray(whole));
    this.#at = bytes.length - whole;
    return this;
  }
  copy() {
    const made = new Hash(this.#kind === KINDS.sha1 ? "sha1" : "sha256");
    made.#state = this.#state.slice(); made.#held = this.#held.slice(); made.#at = this.#at; made.#length = this.#length;
    return made;
  }
  digest(encoding) {
    const end = new Uint8Array(this.#at < 56 ? 64 : 128);
    end.set(this.#held.subarray(0, this.#at));
    end[this.#at] = 0x80;
    const view = new DataView(end.buffer);
    view.setUint32(end.length - 8, Math.floor(this.#length / 2 ** 29));
    view.setUint32(end.length - 4, (this.#length << 3) >>> 0);
    this.#kind.run(this.#state, end, 0, end.length, this.#w);
    const out = Buffer.alloc(this.#state.length * 4);
    this.#state.forEach((word, i) => out.writeUInt32BE(word, i * 4));
    return encoding && encoding !== "buffer" ? out.toString(encoding) : out;
  }
}
class Hmac {
  #inner; #outer;
  constructor(name, key) {
    let bytes = bytesOf(key);
    if (bytes.length > 64) bytes = new Hash(name).update(bytes).digest();
    const pad = (by) => { const block = new Uint8Array(64).fill(by); bytes.forEach((byte, i) => { block[i] ^= byte; }); return block; };
    this.#inner = new Hash(name).update(pad(0x36));
    this.#outer = new Hash(name).update(pad(0x5c));
  }
  update(value, encoding) { this.#inner.update(value, encoding); return this; }
  digest(encoding) { return this.#outer.update(this.#inner.digest()).digest(encoding); }
}
export const createHash = (name) => new Hash(name);
export const createHmac = (name, key) => new Hmac(name, key);
export const randomBytes = (size) => { const bytes = Buffer.alloc(size); for (let at = 0; at < size; at += 65536) crypto.getRandomValues(bytes.subarray(at, at + 65536)); return bytes; };
export const randomUUID = () => (crypto.randomUUID ? crypto.randomUUID() : (() => { const b = randomBytes(16); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; return b.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"); })());
export const randomInt = (min, max) => (max === undefined ? randomInt(0, min) : min + (randomBytes(6).readUIntBE(0, 6) % (max - min)));
export const timingSafeEqual = (a, b) => { if (a.byteLength !== b.byteLength) throw new RangeError("Input buffers must have the same byte length"); let differ = 0; for (let at = 0; at < a.length; at++) differ |= a[at] ^ b[at]; return differ === 0; };
export class X509Certificate { constructor() { throw new Error("no certificates here"); } }
export const webcrypto = crypto;
export default { createHash, createHmac, randomBytes, randomUUID, randomInt, timingSafeEqual, X509Certificate, webcrypto };
