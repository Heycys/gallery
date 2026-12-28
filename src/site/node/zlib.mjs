// Node's zlib, its synchronous calls over fflate (a package Gallery's own development already installs).
import { deflateSync as deflate, gunzipSync as gunzip, inflateSync as inflate } from "fflate";
import { Buffer } from "./buffer.mjs";
import { Transform } from "./stream.mjs";

export const deflateRawSync = (bytes, { level = 6 } = {}) => Buffer.over(deflate(bytes, { level: level < 0 ? 6 : level }));
export const inflateRawSync = (bytes, { maxOutputLength = Infinity } = {}) => { const out = inflate(bytes); if (out.length > maxOutputLength) throw Object.assign(new RangeError("Cannot create a Buffer larger than asked"), { code: "ERR_BUFFER_TOO_LARGE" }); return Buffer.over(out); };
export const gunzipSync = (bytes) => Buffer.over(gunzip(bytes));
let table = null;
export function crc32(bytes, start = 0) {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
  let sum = ~start;
  for (const byte of typeof bytes === "string" ? Buffer.from(bytes) : bytes) sum = table[(sum ^ byte) & 255] ^ (sum >>> 8);
  return ~sum >>> 0;
}
const whole = (run) => () => { const parts = []; return new Transform({ transform(part, _encoding, next) { parts.push(part); next(); }, flush(next) { try { next(null, Buffer.over(run(Buffer.concat(parts)))); } catch (error) { next(error); } } }); };
export const createInflateRaw = whole(inflate);
export const createGunzip = whole(gunzip);
export const createDeflateRaw = ({ level = 6 } = {}) => whole((bytes) => deflate(bytes, { level: level < 0 ? 6 : level }))(); // (a workbook's part written back: src/transfer/zip-splice.mjs)
export const createInflate = whole((bytes) => inflate(bytes.subarray(2)));
export const createBrotliDecompress = () => { throw new Error("brotli: not in a browser"); };
export default { createDeflateRaw, deflateRawSync, inflateRawSync, gunzipSync, crc32, createInflateRaw, createGunzip, createInflate, createBrotliDecompress };
