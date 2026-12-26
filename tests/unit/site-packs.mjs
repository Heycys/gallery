import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { constants, zstdCompressSync } from "node:zlib";
import { typeOf } from "../../src/site/browser/types.mjs";
import { unzstd } from "../../src/site/browser/zstd.mjs";
import { packOf } from "../../src/site/packs.mjs";
import { answers } from "../../src/site/serve.mjs";

// The website's window travels in packs (docs/internals.md "The site"), unpacked in the page by a decoder of the site's own: here it reads what Node's zlib packs, whatever that is and
// however it is cut on its way; what a pack says of its files; and the local server of the site answers as GitHub Pages does.

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-site-packs-"));
let turn = 7;
const next = (n) => { turn = (turn * 1103515245 + 12345) % 2147483648; return Math.floor((turn / 2147483648) * n); }; // (the same numbers every time)

// ---------- the decoder ----------
const pack = (bytes, level) => zstdCompressSync(bytes, { pledgedSrcSize: bytes.length, params: { [constants.ZSTD_c_compressionLevel]: level, [constants.ZSTD_c_contentSizeFlag]: 1 } });
const unpack = (bytes, piece) => { const { push, out } = unzstd(); let there = 0; for (let at = 0; at < bytes.length; at += piece) there = push(bytes.subarray(at, at + piece)); assert.equal(there, out().length); return Buffer.from(out()); };
const code = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "src", "site", "browser", "server.mjs"));
const KINDS = {
  code: (n) => Buffer.concat(Array.from({ length: Math.ceil(n / code.length) }, () => code)).subarray(0, n),
  "letters, some far more often": (n) => Buffer.from(Array.from({ length: n }, () => 97 + Math.floor((next(1000) / 1000) ** 3 * 20))),
  "one letter": (n) => Buffer.alloc(n, 65),
  "no order at all": (n) => Buffer.from(Array.from({ length: n }, () => next(256))),
  "pieces of what was there": (n) => { const all = []; let size = 0; while (size < n) { const at = next(3000); const part = code.subarray(at, at + 1 + next(80)); all.push(part); size += part.length; } return Buffer.concat(all).subarray(0, n); },
};
for (const [kind, make] of Object.entries(KINDS)) for (const size of [40, 900, 70000, 300000]) for (const level of [-5, 1, 9, 19, 22]) {
  const bytes = make(size);
  const packed = pack(bytes, level);
  if (packed.length < 18) continue; // (nothing the build makes is as small)
  assert.equal(Buffer.compare(unpack(packed, 1 + next(40000)), bytes), 0, `${kind}, ${size} bytes, level ${level}`);
}
assert.throws(() => unpack(Buffer.from("not a frame of zstandard at all"), 1000), /zstd/, "what is none is refused");

// ---------- a pack ----------
const files = { "server.js": "const a = 1;\n".repeat(400), "app/page.css": "a { color: red }", "disk.zh.json": JSON.stringify({ 文件: "内容" }) };
for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); fs.writeFileSync(path.join(folder, name), text); }
const all = unpack(packOf(folder, Object.keys(files)), 64);
const long = all.readUInt32LE(0);
let at = 4 + long;
const found = JSON.parse(all.subarray(4, at).toString("utf8"));
assert.deepEqual(found.map(([name]) => name), Object.keys(files), "a pack's files stand in the order asked for");
for (const [name, size] of found) assert.equal(all.subarray(at, (at += size)).toString("utf8"), files[name], name);
assert.equal(at, all.length, "and nothing is behind the last");
assert.match(typeOf("app/x.mjs"), /^text\/javascript/, "a module is one");
assert.equal(typeOf("app/x.bin"), "application/octet-stream");

// ---------- the local server ----------
const site = path.join(folder, "site");
fs.mkdirSync(path.join(site, "zh"), { recursive: true });
fs.writeFileSync(path.join(site, "zh", "index.html"), "<!doctype html><p>页面</p>".repeat(200));
fs.writeFileSync(path.join(site, "start.zst"), Buffer.alloc(5000, 1));
fs.writeFileSync(path.join(site, "404.html"), "<!doctype html><p>None</p>");
const answer = answers(site, "/gallery/");
const packed = answer("/gallery/zh/", { "accept-encoding": "gzip, deflate, br, zstd" });
assert.equal(packed.status, 200);
assert.equal(packed.headers["content-encoding"], "gzip", "Pages packs with gzip, whatever else the browser reads");
assert.equal(packed.headers["cache-control"], "max-age=600", "and a file is asked after again after ten minutes");
assert.equal(answer("/gallery/start.zst", { "accept-encoding": "gzip" }).headers["content-encoding"], undefined, "a pack is sent as it is");
assert.equal(answer("/gallery/zh/", { "accept-encoding": "gzip", "if-none-match": packed.headers.etag }).status, 304);
assert.equal(answer("/gallery/none", {}).status, 404);

fs.rmSync(folder, { recursive: true, force: true });
console.log("site-packs: ok");
