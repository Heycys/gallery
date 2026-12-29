import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decodePng } from "../browser/shift-meter.mjs";
import { asDrawn, iconFiles, packAll, pngOf, readPictures } from "../../desktop/scripts/mac-icons.mjs";
import { ARGB_CHUNKS, ICNS_CHUNKS, argbOf, packRuns, readIcns, rgbaOf, writeIcns } from "../../desktop/scripts/make-icons.mjs";

// The .icns files (docs/desktop.md "Development", **What an .icns holds**): the ten images Apple's iconutil makes of an .iconset, the
// plain 16 and 32 as ARGB data, each one the drawing pixel for pixel; and the step that puts them through iconutil on the Mac they are
// packed on (desktop/scripts/mac-icons.mjs), run here with a stand-in of it.

const build = path.resolve(import.meta.dirname, "..", "..", "desktop", "build");

// ---------- the run-length packing ----------
// The example of the format's description, and the two limits (a run of 130, 128 bytes as they are).
assert.deepEqual([...packRuns(Uint8Array.from([1, 2, 2, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 5]))], [2, 1, 2, 2, 0x80, 3, 0x81, 4, 0x82, 5]);
assert.deepEqual([...packRuns(new Uint8Array(131).fill(7))], [0xff, 7, 0, 7]);
assert.deepEqual([...packRuns(Uint8Array.from({ length: 129 }, (_, at) => at))].filter((_, at) => at === 0 || at === 129), [127, 0]);
let seed = 7;
const next = (below) => (seed = (seed * 48271) % 2147483647) % below;
for (const size of [16, 32]) {
  for (let turn = 0; turn < 60; turn += 1) {
    // Few colours make long runs, many make none.
    const rgba = Buffer.from(Array.from({ length: size * size * 4 }, () => next(1 + turn * 4)));
    assert.ok(rgbaOf(argbOf(rgba), size).equals(rgba), `a picture of ${size}, turn ${turn}, packed and read`);
  }
}
const whole = argbOf(Buffer.alloc(16 * 16 * 4, 9));
for (const broken of [whole.subarray(0, -1), Buffer.concat([whole, Buffer.from([0])]), pngOf(16, Buffer.alloc(16 * 16 * 4)), argbOf(Buffer.alloc(32 * 32 * 4))]) assert.throws(() => rgbaOf(broken, 16), /ARGB data/);

// ---------- the files ----------
const files = iconFiles();
assert.equal(files.length, 10, "the app's and the nine document types'");
/** The pictures of an .ico's 32-bit bitmaps, by size, as RGBA (the document icons are drawn alike in both files up to 32 pixels). */
const bitmaps = (file) => {
  const ico = fs.readFileSync(file);
  return new Map(Array.from({ length: ico.readUInt16LE(4) }, (_, at) => 6 + at * 16).filter((entry) => ico[entry]).map((entry) => {
    const size = ico[entry];
    const data = ico.subarray(ico.readUInt32LE(entry + 12) + 40);
    const rgba = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const from = ((size - 1 - y) * size + x) * 4;
      rgba.set([data[from + 2], data[from + 1], data[from], data[from + 3]], (y * size + x) * 4);
    }
    return [size, rgba];
  }));
};
for (const file of files) {
  const name = path.basename(file);
  const chunks = readIcns(fs.readFileSync(file));
  assert.deepEqual(chunks.map(([type]) => type), ICNS_CHUNKS.map(([type]) => type), `${name}: iconutil's ten, no icp4, icp5 or icp6`);
  for (const [type, data] of chunks) assert.equal(data.toString("latin1", 0, 4) === "ARGB", ARGB_CHUNKS.includes(type), `${name} ${type}: ARGB data in the plain 16 and 32 alone`);
  const drawn = readPictures(file);
  const same = (one, other) => assert.ok(drawn.get(one).rgba.equals(drawn.get(other).rgba), `${name}: ${one} is ${other}, pixel for pixel`);
  same("icon_32x32", "icon_16x16@2x");
  same("icon_256x256", "icon_128x128@2x");
  same("icon_512x512", "icon_256x256@2x");
  if (name !== "icon.icns") {
    const ico = bitmaps(file.replace(/icns$/, "ico"));
    for (const size of [16, 32]) assert.ok(drawn.get(`icon_${size}x${size}`).rgba.equals(ico.get(size)), `${name}: its ${size} is the .ico's`);
  }
  // macOS reads the last value of an app's packed picture as zero: the corner is clear, so it is.
  for (const { rgba } of drawn.values()) assert.equal(rgba.readUInt32BE(rgba.length - 4), 0, `${name}: the last pixel is clear`);
}

// ---------- iconutil ----------
const root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-desktop-icons-"));
try {
  const names = Object.fromEntries(ICNS_CHUNKS.map(([type, , name]) => [type, name]));
  /** A stand-in of iconutil: `reads(type, data)` is the PNG it makes of a chunk, `said` the arguments it was given. */
  const standIn = (reads, said = []) => (args) => {
    said.push(args);
    const [, kind, , out, from] = args;
    if (kind === "iconset") {
      assert.ok(out.endsWith(".iconset") && !fs.existsSync(out), "a folder of its own, by the name iconutil asks for");
      fs.mkdirSync(out);
      for (const [type, data] of readIcns(fs.readFileSync(from))) if (names[type] || type.startsWith("icp")) fs.writeFileSync(path.join(out, `${names[type] ?? { icp4: "icon_16x16", icp5: "icon_32x32", icp6: "icon_64x64" }[type]}.png`), reads(type, data));
      return;
    }
    assert.ok(kind === "icns" && from.endsWith(".iconset") && out.endsWith(".icns"));
    assert.deepEqual(fs.readdirSync(from).sort(), Object.values(names).map((name) => `${name}.png`).sort(), "a standard .iconset, nothing else in it");
    const images = ICNS_CHUNKS.map(([type, , name]) => { const png = fs.readFileSync(path.join(from, `${name}.png`)); return [type, { png, rgba: decodePng(png).data }]; });
    fs.writeFileSync(out, writeIcns(images.reverse()));
  };
  const sizeOf = Object.fromEntries(ICNS_CHUNKS);
  const right = (type, data) => (ARGB_CHUNKS.includes(type) ? pngOf(sizeOf[type], rgbaOf(data, sizeOf[type])) : data);
  const copies = files.map((file) => { const to = path.join(root, path.basename(file)); fs.copyFileSync(file, to); return to; });
  const said = [];
  const lines = packAll({ files: copies, iconutil: standIn(right, said) });
  assert.equal(lines.length, 10);
  assert.match(lines[0], /^icon: 10 sizes, at most 0\.0 of 255 apart as committed, 0\.0 as iconutil packs them$/);
  assert.equal(said.length, 30, "each file unpacked, packed, and that unpacked");
  assert.equal(readIcns(fs.readFileSync(copies[0]))[0][0], "ic14", "iconutil's own file is the one the app is packed with");
  // What iconutil reads otherwise than it was drawn stops the build, and the file stays: a size gone, or stripes in one (the PNG of
  // the plain 16 read as pixels, what the older types' did).
  const kept = path.join(root, "kept.icns");
  fs.copyFileSync(files[1], kept);
  // On the Mac builders iconutil writes the straight channels but divides by alpha on extraction.
  // Use the actual 16px edge pixels, including one whose colours are clipped to white.
  const extracted = (type, data) => {
    if (!ARGB_CHUNKS.includes(type)) return data;
    const pixels = rgbaOf(data, sizeOf[type]);
    for (let i = 0; i < pixels.length; i++) {
      const alpha = pixels[i | 3];
      if ((i & 3) !== 3 && alpha) pixels[i] = Math.min(255, Math.round(pixels[i] * 255 / alpha));
    }
    return pngOf(sizeOf[type], pixels);
  };
  const edge = Buffer.from([14, 14, 14, 18, 152, 152, 152, 139]);
  const sample = decodePng(extracted("ic04", argbOf(Buffer.concat([edge, Buffer.alloc(1016)])))).data;
  assert.deepEqual([...sample.subarray(0, 8)], [198, 198, 198, 18, 255, 255, 255, 139]);
  const samples = files.slice(0, 2).map((file, i) => {
    const fresh = path.join(root, `sample-${i}.icns`);
    fs.copyFileSync(file, fresh);
    return fresh;
  });
  packAll({ files: samples, iconutil: standIn(extracted) });
  // A different stored pixel can be hidden by that clipping. The application's raw channels must still match.
  const altered = path.join(root, "altered.icns");
  const bits = readIcns(fs.readFileSync(kept)).map(([type, data]) => {
    if (type !== "ic04") return [type, { png: data, rgba: ARGB_CHUNKS.includes(type) ? rgbaOf(data, sizeOf[type]) : null }];
    const pixels = rgbaOf(data, 16);
    const at = pixels.findIndex((value, i) => (i & 3) === 0 && pixels[i + 3] && value > pixels[i + 3] && value < 255);
    assert.ok(at >= 0);
    pixels[at] = 255;
    assert.ok(extracted(type, argbOf(pixels)).equals(extracted(type, data)));
    return [type, { rgba: pixels }];
  });
  fs.writeFileSync(altered, writeIcns(bits));
  assert.throws(() => asDrawn(altered, readPictures(kept), { iconutil: standIn(extracted) }), /stored ARGB/);
  const stripes = (type, data) => (type === "ic04" ? pngOf(16, Buffer.from(Array.from({ length: 1024 }, (_, at) => data[at % data.length]))) : right(type, data));
  assert.throws(() => packAll({ files: [kept], iconutil: standIn(stripes) }), /kept\.icns: icon_16x16 is not the drawing as iconutil reads it \(16 x 16, \d+\.\d of 255 apart\)/);
  const without = (skipped) => (args) => { standIn(right)(args); if (args[1] === "iconset") fs.rmSync(path.join(args[3], `${skipped}.png`)); };
  assert.throws(() => asDrawn(kept, readPictures(files[1]), { iconutil: without("icon_32x32") }), /iconutil reads no icon_32x32 in it/);
  assert.ok(fs.readFileSync(kept).equals(fs.readFileSync(files[1])));
  // The files as they were until 0.5.4 (a PNG in icp4, icp5 and icp6) are refused before that.
  const old = path.join(root, "old.icns");
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.write(type, 0, "latin1"); head.writeUInt32BE(data.length + 8, 4); return Buffer.concat([head, data]); };
  const body = Buffer.concat(["icp4", "icp5", "icp6"].map((type) => chunk(type, pngOf(16, Buffer.alloc(1024)))));
  fs.writeFileSync(old, chunk("icns", body));
  assert.throws(() => readPictures(old), /old\.icns holds icp4 icp5 icp6/);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log("Desktop icons passed (iconutil's ten images, the plain 16 and 32 as ARGB, every size the drawing, what iconutil reads otherwise stopped).");
