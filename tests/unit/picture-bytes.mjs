import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { crc32, exifOf, exifOrientation, exifOriented, jpegFull, jpegOriented, jpegQuality, jpegWithMeta, keepsProfile, pictureKind, pngEdited, pngWithMeta, turnedOrientation, webpLossless, webpWithMeta } from "../../src/shared/picture-bytes.mjs";
import { imageSize } from "../../src/shared/image-size.mjs";
import { jpegWithOrientation, pngChunk, pngOf, rngOf } from "../fixtures/media/build.mjs";
import { jpegOrientation } from "../fixtures/media/check.mjs";

// The bytes of a picture turned or cropped (src/shared/picture-bytes.mjs; docs/folders.md "A picture turned or cropped"). Held here:
//   1. the orientation: turnedOrientation against the eight ways themselves, each applied to a small picture; an EXIF's tag written
//      where it is, put in where it is not (its other entries and what they lead to as they were), both byte orders;
//   2. a JPEG turned by its EXIF alone: every byte but that tag's (or the segment put in) the original's, its XMP saying the same;
//   3. a JPEG encoded again: the original's density, EXIF (upright, the new size, no small picture of what was cropped), XMP, an RGB
//      profile; no other segment of either;
//   4. a PNG turned and cropped by its own samples: every color type, depth, filter and an interlaced one, against a decoder of this
//      file's own; what goes with it and what does not; the ones it does not do; one its EXIF turns, each of the eight ways;
//   5. a WebP given its EXIF, its profile and its XMP again;
//   6. what a file is: each fixture's format, frames, orientation, whether it is whole.

const media = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "media", "image");
const fixture = (name) => fs.readFile(path.join(media, name));
const same = (a, b, message) => assert.ok(Buffer.from(a).equals(Buffer.from(b)), message);

// ---------- 1. the orientation ----------
// How a stored picture (rows of cells) is shown under each orientation, by the standard's words: where its first row and first column are.
const flipped = (rows) => rows.map((row) => [...row].reverse());
const turned = (rows) => rows[0].map((_, x) => rows.map((row) => row[x]).reverse()); // a quarter clockwise
const SHOWN = { 1: (r) => r, 2: flipped, 3: (r) => turned(turned(r)), 4: (r) => turned(turned(flipped(r))), 5: (r) => turned(turned(turned(flipped(r)))), 6: turned, 7: (r) => turned(flipped(r)), 8: (r) => turned(turned(turned(r))) };
const cells = [["a", "b", "c"], ["d", "e", "f"]];
// The standard's own words for two that are easy to take for each other: 5 is the picture mirrored about its main diagonal, 7 about the other.
assert.deepEqual(SHOWN[5](cells), [["a", "d"], ["b", "e"], ["c", "f"]]);
assert.deepEqual(SHOWN[7](cells), [["f", "c"], ["e", "b"], ["d", "a"]]);
for (let orientation = 1; orientation <= 8; orientation++) {
  let want = SHOWN[orientation](cells);
  for (let turns = 0; turns < 5; turns++) {
    assert.deepEqual(SHOWN[turnedOrientation(orientation, turns)](cells), want, `${orientation} turned ${turns}`);
    want = turned(want);
  }
}
assert.equal(turnedOrientation(0, 1), 6, "an orientation that is none: as 1");
assert.equal(turnedOrientation(9, 0), 1);

const u16 = (value, little) => { const b = Buffer.alloc(2); little ? b.writeUInt16LE(value) : b.writeUInt16BE(value); return b; };
const u32 = (value, little) => { const b = Buffer.alloc(4); little ? b.writeUInt32LE(value) : b.writeUInt32BE(value); return b; };
// An EXIF: its first directory's entries [tag, type, count, value], an EXIF directory of its own, a thumbnail's directory after it.
function tiffOf({ little = false, entries, inner = [], thumb = null, text = "Gallery test\0" }) {
  const count = entries.length + 2; // with Software (0x0131, a text apart) and the EXIF directory's pointer
  const first = 8;
  const textAt = first + 2 + count * 12 + 4;
  const innerAt = textAt + text.length + (text.length % 2);
  const thumbAt = innerAt + 2 + inner.length * 12 + 4;
  const jpegAt = thumbAt + 2 + 2 * 12 + 4;
  const entry = ([tag, type, n, value]) => Buffer.concat([u16(tag, little), u16(type, little), u32(n, little), type === 3 && n === 1 ? Buffer.concat([u16(value, little), Buffer.alloc(2)]) : u32(value, little)]);
  const all = [...entries, [0x0131, 2, text.length, textAt], [0x8769, 4, 1, innerAt]].sort((a, b) => a[0] - b[0]);
  return Buffer.concat([
    Buffer.from(little ? "II" : "MM"), u16(42, little), u32(first, little),
    u16(count, little), ...all.map(entry), u32(thumb ? thumbAt : 0, little),
    Buffer.from(text), Buffer.alloc(text.length % 2),
    u16(inner.length, little), ...inner.map(entry), u32(0, little),
    ...(thumb ? [u16(2, little), entry([0x0201, 4, 1, jpegAt]), entry([0x0202, 4, 1, thumb.length]), u32(0, little), thumb] : []),
  ]);
}
// What an EXIF says, read here by itself: { tag: value } of the first directory (Software's text), of the EXIF one, and whether a thumbnail follows.
function readTiff(tiff) {
  const little = tiff[0] === 0x49;
  const r16 = (at) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const r32 = (at) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const directory = (at) => {
    const found = {};
    const count = r16(at);
    const order = [];
    for (let index = 0; index < count; index++) {
      const entry = at + 2 + index * 12;
      const [tag, type, n] = [r16(entry), r16(entry + 2), r32(entry + 4)];
      order.push(tag);
      found[tag] = type === 2 ? tiff.toString("latin1", r32(entry + 8), r32(entry + 8) + n) : type === 3 ? r16(entry + 8) : r32(entry + 8);
    }
    assert.deepEqual(order, [...order].sort((a, b) => a - b), "a directory's tags in their order");
    return { found, next: r32(at + 2 + count * 12) };
  };
  const first = directory(r32(4));
  return { first: first.found, inner: first.found[0x8769] ? directory(first.found[0x8769]).found : null, next: first.next, thumb: first.next ? directory(first.next).found : null };
}
for (const little of [false, true]) {
  for (const orientation of [null, 1, 6]) {
    const tiff = tiffOf({ little, entries: [[0x0100, 4, 1, 4000], ...(orientation ? [[0x0112, 3, 1, orientation]] : [])], inner: [[0xa002, 4, 1, 4000], [0xa003, 4, 1, 3000]], thumb: Buffer.from("a small picture") });
    assert.equal(exifOrientation(tiff), orientation ?? 1);
    const out = Buffer.from(exifOriented(tiff, 8));
    assert.equal(exifOrientation(out), 8);
    const [was, now] = [readTiff(tiff), readTiff(out)];
    assert.deepEqual({ ...now.first, 0x0112: 0 }, { ...was.first, 0x0112: 0 }, "its other entries as they were");
    assert.deepEqual([now.inner, now.thumb], [was.inner, was.thumb], "and what they lead to");
    if (orientation) assert.equal(out.length, tiff.length, "the tag's own value");
    else same(out.subarray(8, tiff.length), tiff.subarray(8), "a directory put after the rest: every byte before it but its pointer the same");
  }
}
assert.equal(exifOrientation(exifOf(3)), 3);
assert.equal(exifOriented(Buffer.from("not a tiff"), 3), null);
assert.equal(exifOriented(Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 200]), 3), null, "a directory out of the file");

// ---------- 2. a JPEG turned by its EXIF alone ----------
const photo = await fixture("photo.jpg");
const rotated = await fixture("photo-rotated.jpg");
const segments = (bytes) => {
  const found = [];
  for (let at = 2; bytes[at] === 0xff && bytes[at + 1] !== 0xda;) {
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    found.push({ marker: bytes[at + 1], start: at, end, bytes: bytes.subarray(at, end) });
    at = end;
  }
  return found;
};
const without = (bytes, match) => {
  const cut = segments(bytes).filter((segment) => match(segment));
  return Buffer.concat([...cut.map((segment, index) => bytes.subarray(index ? cut[index - 1].end : 0, segment.start)), bytes.subarray(cut.at(-1)?.end ?? 0)]);
};
const isExif = (segment) => segment.marker === 0xe1 && segment.bytes.toString("latin1", 4, 10) === "Exif\0\0";
{
  const out = Buffer.from(jpegOriented(photo, 6));
  assert.equal(jpegOrientation(out), 6, "an EXIF of its own put in");
  assert.deepEqual([imageSize(out).width, imageSize(out).height], [imageSize(photo).height, imageSize(photo).width], "shown the other way");
  assert.equal(segments(out)[0].marker, 0xe0, "after its JFIF header");
  same(without(out, isExif), photo, "every other byte the original's");
  const again = Buffer.from(jpegOriented(rotated, 3));
  assert.equal(jpegOrientation(again), 3);
  assert.equal(again.length, rotated.length);
  assert.equal([...again].filter((byte, at) => byte !== rotated[at]).length, 1, "one byte changed: the tag's");
  const xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><rdf:Description tiff:Orientation="6" a="1"/><tiff:Orientation>6</tiff:Orientation></x:xmpmeta>', "latin1");
  const with6 = Buffer.concat([rotated.subarray(0, 2), Buffer.from([0xff, 0xe1]), u16(xmp.length + 2), xmp, rotated.subarray(2)]);
  const said = Buffer.from(jpegOriented(with6, 8));
  assert.equal(jpegOrientation(said), 8);
  assert.deepEqual(said.toString("latin1").match(/tiff:Orientation(?:="|>)\d/g), ['tiff:Orientation="8', "tiff:Orientation>8"], "its XMP says the same");
  assert.equal(jpegOriented(await fixture("alpha.png"), 6), null);
  assert.equal(jpegOriented(photo.subarray(0, 60), 6), null, "one cut before its scan");
}

// ---------- 3. a JPEG encoded again ----------
{
  const profile = (space) => { const icc = Buffer.alloc(200, 7); icc.write(space, 16, "latin1"); return icc; };
  const iccSegment = (space) => { const data = Buffer.concat([Buffer.from("ICC_PROFILE\0", "latin1"), Buffer.from([1, 1]), profile(space)]); return Buffer.concat([Buffer.from([0xff, 0xe2]), u16(data.length + 2), data]); };
  const exif = (tiff) => Buffer.concat([Buffer.from([0xff, 0xe1]), u16(tiff.length + 8), Buffer.from("Exif\0\0", "latin1"), tiff]);
  const extra = Buffer.concat([Buffer.from([0xff, 0xed]), u16(2 + 12), Buffer.from("Photoshop...")]);
  const mpf = Buffer.concat([Buffer.from([0xff, 0xe2]), u16(2 + 8), Buffer.from("MPF\0abcd")]);
  const at = segments(photo)[0].end;
  const secret = Buffer.from("the small picture of what was cropped away");
  const original = (space, tiff = tiffOf({ entries: [[0x0100, 4, 1, 160], [0x0101, 4, 1, 120], [0x0112, 3, 1, 6]], inner: [[0xa002, 4, 1, 160], [0xa003, 3, 1, 120]], thumb: secret })) => {
    const head = Buffer.from(photo.subarray(0, at));
    head.set([1, 0, 72, 0, 72], 13); // 72 dots an inch
    return Buffer.concat([head, exif(tiff), iccSegment(space), extra, mpf, photo.subarray(at)]);
  };
  const out = Buffer.from(jpegWithMeta(photo, original("RGB "), { width: 50, height: 40 }));
  assert.deepEqual(pictureKind(out), { format: "jpeg", animated: false, orientation: 1, whole: true });
  const now = segments(out);
  assert.deepEqual(now.slice(0, 3).map((segment) => segment.marker), [0xe0, 0xe1, 0xe2], "its header, its EXIF, its profile");
  same(now[2].bytes, iccSegment("RGB "), "the profile as it was");
  assert.deepEqual([...now[0].bytes.subarray(11, 16)], [1, 0, 72, 0, 72], "its density");
  assert.ok(!out.includes("Photoshop") && !out.includes("MPF"), "nothing else of the original");
  assert.ok(!out.includes(secret), "no small picture of what was cropped");
  const words = readTiff(now[1].bytes.subarray(10));
  assert.deepEqual([words.first[0x0112], words.first[0x0100], words.first[0x0101], words.inner[0xa002], words.inner[0xa003], words.next], [1, 50, 40, 50, 40, 0], "upright, its size the new one");
  assert.equal(words.first[0x0131], "Gallery test\0", "its other words kept");
  same(out.subarray(out.length - 200), photo.subarray(photo.length - 200), "the encoder's pixels");
  assert.equal(keepsProfile(original("RGB "), "jpeg"), true);
  assert.equal(keepsProfile(original("CMYK"), "jpeg"), false);
  assert.ok(!Buffer.from(jpegWithMeta(photo, original("CMYK"), { width: 50, height: 40 })).includes("ICC_PROFILE"), "a print's profile goes with no RGB picture");
  assert.equal(segments(Buffer.from(jpegWithMeta(photo, photo, { width: 1, height: 1 }))).filter((segment) => segment.marker === 0xe1).length, 0, "no EXIF where it had none");
  const quality = jpegQuality(photo);
  assert.ok(quality >= 50 && quality <= 100, `the quality its tables say (${quality})`);
  assert.equal(typeof jpegFull(photo), "boolean");
}

// ---------- 4. a PNG ----------
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
const paeth = (a, b, c) => { const p = a + b - c; const [x, y, z] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]; return x <= y && x <= z ? a : y <= z ? b : c; };
// Samples (a number each: rows of pixels of channels) written as a PNG of `depth` and `color`, each row by a filter of its own.
function encode({ width, height, depth, color, samples, interlaced = false, chunks = [], after = [] }) {
  const channels = CHANNELS[color];
  const bits = channels * depth;
  const bpp = Math.max(1, bits >> 3);
  const parts = [];
  let kind = 0;
  for (const [x0, y0, dx, dy] of interlaced ? ADAM7 : [[0, 0, 1, 1]]) {
    const across = Math.ceil((width - x0) / dx);
    const down = Math.ceil((height - y0) / dy);
    if (across <= 0 || down <= 0) continue;
    let above = Buffer.alloc(Math.ceil((across * bits) / 8));
    for (let row = 0; row < down; row++) {
      const line = Buffer.alloc(above.length);
      for (let column = 0; column < across; column++) {
        for (let channel = 0; channel < channels; channel++) {
          const value = samples[y0 + row * dy][x0 + column * dx][channel];
          const bit = column * bits + channel * depth;
          if (depth === 16) line.writeUInt16BE(value, bit >> 3);
          else line[bit >> 3] |= value << (8 - depth - (bit & 7));
        }
      }
      kind = (kind + 1) % 5;
      const out = Buffer.alloc(line.length);
      for (let at = 0; at < line.length; at++) {
        const left = at >= bpp ? line[at - bpp] : 0;
        const corner = at >= bpp ? above[at - bpp] : 0;
        out[at] = line[at] - [0, left, above[at], (left + above[at]) >> 1, paeth(left, above[at], corner)][kind];
      }
      parts.push(Buffer.from([kind]), out);
      above = line;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, color, 0, 0, interlaced ? 1 : 0], 8);
  const data = zlib.deflateSync(Buffer.concat(parts));
  const cut = data.length >> 1; // two IDATs, as most encoders write several
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", header), ...chunks, pngChunk("IDAT", data.subarray(0, cut)), pngChunk("IDAT", data.subarray(cut)), ...after, pngChunk("IEND")]);
}
const chunksOf = (bytes) => {
  const found = [];
  for (let at = 8; at < bytes.length;) {
    const size = bytes.readUInt32BE(at);
    const chunk = { id: bytes.toString("latin1", at + 4, at + 8), data: bytes.subarray(at + 8, at + 8 + size) };
    assert.equal(bytes.readUInt32BE(at + 8 + size), zlib.crc32(bytes.subarray(at + 4, at + 8 + size)), `${chunk.id}'s sum`);
    found.push(chunk);
    at += 12 + size;
  }
  return found;
};
function decode(bytes) {
  const found = chunksOf(bytes);
  const header = found[0].data;
  const [width, height, depth, color] = [header.readUInt32BE(0), header.readUInt32BE(4), header[8], header[9]];
  assert.equal(header[12], 0, "written in one pass");
  const channels = CHANNELS[color];
  const bits = channels * depth;
  const bpp = Math.max(1, bits >> 3);
  const row = Math.ceil((width * bits) / 8);
  const raw = zlib.inflateSync(Buffer.concat(found.filter((chunk) => chunk.id === "IDAT").map((chunk) => chunk.data)));
  assert.equal(raw.length, (row + 1) * height);
  let above = Buffer.alloc(row);
  const samples = [];
  for (let y = 0; y < height; y++) {
    const kind = raw[y * (row + 1)];
    const line = Buffer.from(raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)));
    for (let at = 0; at < row; at++) {
      const left = at >= bpp ? line[at - bpp] : 0;
      const corner = at >= bpp ? above[at - bpp] : 0;
      line[at] += [0, left, above[at], (left + above[at]) >> 1, paeth(left, above[at], corner)][kind];
    }
    samples.push(Array.from({ length: width }, (_, x) => Array.from({ length: channels }, (__, channel) => {
      const bit = x * bits + channel * depth;
      return depth === 16 ? line.readUInt16BE(bit >> 3) : (line[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
    })));
    above = line;
  }
  return { width, height, depth, color, samples, chunks: found };
}
assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926, "the CRC's own check value");
{
  const random = rngOf(7);
  const [width, height] = [13, 9];
  let made = 0;
  for (const [color, depths] of [[0, [1, 2, 4, 8, 16]], [2, [8, 16]], [3, [1, 2, 4, 8]], [4, [8, 16]], [6, [8, 16]]]) {
    for (const depth of depths) {
      for (const interlaced of [false, true]) {
        const samples = Array.from({ length: height }, () => Array.from({ length: width }, () => Array.from({ length: CHANNELS[color] }, () => Math.floor(random() * 2 ** depth))));
        const palette = color === 3 ? [pngChunk("PLTE", Buffer.alloc(3 * 2 ** depth, 9)), pngChunk("tRNS", Buffer.from([0]))] : [];
        const bytes = encode({ width, height, depth, color, samples, interlaced, chunks: palette });
        for (const turns of [0, 1, 2, 3]) {
          for (const crop of [null, { x: 3, y: 2, width: 7, height: 5 }, { x: 12, y: 0, width: 1, height: 9 }]) {
            const got = decode(Buffer.from(await pngEdited(bytes, { turns, crop })));
            const part = crop ?? { x: 0, y: 0, width, height };
            let want = samples.slice(part.y, part.y + part.height).map((row) => row.slice(part.x, part.x + part.width));
            for (let turn = 0; turn < turns; turn++) want = turned(want);
            assert.deepEqual([got.width, got.height, got.depth, got.color], [want[0].length, want.length, depth, color]);
            assert.deepEqual(got.samples, want, `color ${color}, ${depth} bits, interlaced ${interlaced}, turned ${turns}, cropped ${JSON.stringify(crop)}`);
            assert.deepEqual(got.chunks.filter((chunk) => ["PLTE", "tRNS"].includes(chunk.id)).map((chunk) => chunk.id), palette.length ? ["PLTE", "tRNS"] : []);
            made += 1;
          }
        }
      }
    }
  }
  assert.equal(made, 15 * 2 * 4 * 3);

  // What goes with it: its colors, its density (its ways changed over), its words; not a program's own chunk, nor a time.
  const samples = [[[1, 2, 3, 0], [4, 5, 6, 255]]];
  const words = pngChunk("tEXt", Buffer.from("Title\0a picture", "latin1"));
  const phys = Buffer.concat([u32(3780), u32(1890), Buffer.from([1])]);
  const full = encode({
    width: 2, height: 1, depth: 8, color: 6, samples,
    chunks: [pngChunk("gAMA", u32(45455)), pngChunk("iCCP", Buffer.from("p\0\0xyz", "latin1")), pngChunk("pHYs", phys), words, pngChunk("prVW", Buffer.from("what it was")), pngChunk("tIME", Buffer.alloc(7))],
    after: [pngChunk("eXIf", tiffOf({ entries: [[0x0112, 3, 1, 1]] })), pngChunk("iTXt", Buffer.from("XML:com.adobe.xmp\0\0\0\0\0<x tiff:Orientation=\"1\"/>", "latin1"))],
  });
  const out = Buffer.from(await pngEdited(full, { turns: 1 }));
  const got = decode(out);
  assert.deepEqual(got.samples, [[[1, 2, 3, 0]], [[4, 5, 6, 255]]], "a clear pixel keeps the color under it");
  assert.deepEqual([...new Set(got.chunks.map((chunk) => chunk.id))], ["IHDR", "gAMA", "iCCP", "pHYs", "tEXt", "iTXt", "eXIf", "IDAT", "IEND"]);
  assert.deepEqual([...got.chunks.find((chunk) => chunk.id === "pHYs").data], [...u32(1890), ...u32(3780), 1], "turned with it");
  assert.equal(pictureKind(out).whole, true);
  // A large one, a pause now and then: the same picture turned four times is the picture it was.
  let pauses = 0;
  const wide = await fixture("alpha.png");
  let round = wide;
  for (let turn = 0; turn < 4; turn++) round = Buffer.from(await pngEdited(round, { turns: 1 }, { pause: async () => { pauses += 1; } }));
  assert.deepEqual(decode(round).samples, decode(wide).samples);
  assert.ok(pauses > 0);
  // Not done here (the browser's own way instead, or none).
  assert.equal(await pngEdited(await fixture("photo.jpg"), { turns: 1 }), null);
  assert.equal(await pngEdited(await fixture("truncated.png"), { turns: 1 }), null, "cut short");
  assert.equal(await pngEdited(wide, { crop: { x: 90, y: 0, width: 10, height: 10 } }), null, "a part out of the picture");
  assert.equal(await pngEdited(wide, { turns: 1 }, { most: 100 }), null, "past what it may hold");
  assert.equal(await pngEdited(encode({ width: 2, height: 1, depth: 8, color: 6, samples, chunks: [pngChunk("acTL", Buffer.alloc(8))] }), { turns: 1 }), null, "an animated one");
}
// One its EXIF turns (the review of 2026-12-23: it went through a canvas, its EXIF and its profile lost, over the file): turned and cropped
// as it is shown, each of the eight ways, sample for sample; upright then, its EXIF saying so, with everything else of it.
{
  const random = rngOf(11);
  const [width, height] = [7, 5];
  const icc = pngChunk("iCCP", Buffer.from("Display P3\0\0xyz", "latin1"));
  const phys = pngChunk("pHYs", Buffer.concat([u32(3780), u32(1890), Buffer.from([1])]));
  for (const [color, depth, interlaced] of [[2, 16, false], [6, 8, true], [3, 4, false], [0, 1, true]]) {
    const samples = Array.from({ length: height }, () => Array.from({ length: width }, () => Array.from({ length: CHANNELS[color] }, () => Math.floor(random() * 2 ** depth))));
    const palette = color === 3 ? [pngChunk("PLTE", Buffer.alloc(48, 9))] : [];
    for (let orientation = 1; orientation <= 8; orientation++) {
      const tiff = tiffOf({ entries: [[0x0112, 3, 1, orientation], [0x0100, 4, 1, width]], inner: [[0xa002, 4, 1, width], [0xa003, 4, 1, height]] });
      const bytes = encode({ width, height, depth, color, samples, interlaced, chunks: [icc, ...palette, phys], after: [pngChunk("eXIf", tiff)] });
      const upright = SHOWN[orientation](samples);
      for (let turns = 0; turns < 4; turns++) {
        for (const crop of [null, { x: 1, y: 2, width: 3, height: 2 }]) {
          const said = `color ${color}, orientation ${orientation}, turned ${turns}, cropped ${Boolean(crop)}`;
          const made = await pngEdited(bytes, { turns, crop });
          assert.ok(made, said);
          const got = decode(Buffer.from(made));
          let want = crop ? upright.slice(crop.y, crop.y + crop.height).map((row) => row.slice(crop.x, crop.x + crop.width)) : upright;
          for (let turn = 0; turn < turns; turn++) want = turned(want);
          assert.deepEqual([got.width, got.height, got.depth, got.color], [want[0].length, want.length, depth, color], said);
          assert.deepEqual(got.samples, want, said);
          const of = (id) => got.chunks.find((chunk) => chunk.id === id)?.data;
          const exif = readTiff(of("eXIf"));
          assert.deepEqual([exif.first[0x0112], exif.first[0x0100], exif.inner[0xa002], exif.inner[0xa003], exif.first[0x0131]], [1, got.width, got.width, got.height, "Gallery test\0"], said);
          same(pngChunk("iCCP", of("iCCP")), icc, said);
          assert.equal(of("pHYs").readUInt32BE(0), (orientation >= 5 ? 1 : 0) ^ (turns % 2) ? 1890 : 3780, `${said}: its density's two ways`);
        }
      }
      // A browser that does not turn a PNG by its EXIF: turned and cropped as it is shown there, as it stands in the file.
      assert.deepEqual(decode(Buffer.from(await pngEdited(bytes, { turns: 1 }, { upright: false }))).samples, turned(samples));
    }
  }
  assert.equal(await pngEdited(encode({ width, height, depth: 1, color: 0, samples: Array.from({ length: height }, () => Array.from({ length: width }, () => [1])), after: [pngChunk("eXIf", exifOf(6))] }), { crop: { x: 0, y: 5, width: 5, height: 3 } }), null, "a part out of the picture as it is shown (5 × 7)");
}
// One the browser encoded (a PNG past what pngEdited holds: a copy of it): the EXIF and the words of the one it was made from.
{
  const samples = [[[1, 2, 3, 255], [4, 5, 6, 255]]];
  const phys = pngChunk("pHYs", Buffer.concat([u32(3780), u32(1890), Buffer.from([1])]));
  const original = encode({ width: 2, height: 1, depth: 8, color: 6, samples, chunks: [pngChunk("iCCP", Buffer.from("p\0\0xyz", "latin1")), phys, pngChunk("tEXt", Buffer.from("Title\0a picture", "latin1"))], after: [pngChunk("eXIf", tiffOf({ entries: [[0x0112, 3, 1, 6], [0x0100, 4, 1, 2]] }))] });
  const drawn = encode({ width: 1, height: 2, depth: 8, color: 6, samples: [[[1, 2, 3, 255]], [[4, 5, 6, 255]]] });
  const out = Buffer.from(pngWithMeta(drawn, original, { width: 1, height: 2 }));
  const got = decode(out);
  assert.deepEqual(got.samples, decode(drawn).samples);
  assert.deepEqual([...new Set(got.chunks.map((chunk) => chunk.id))], ["IHDR", "tEXt", "eXIf", "IDAT", "IEND"], "its colors are the browser's own (sRGB): no profile");
  const exif = readTiff(got.chunks.find((chunk) => chunk.id === "eXIf").data);
  assert.deepEqual([exif.first[0x0112], exif.first[0x0100], exif.first[0x0131]], [1, 1, "Gallery test\0"]);
  assert.equal(pictureKind(out).whole, true);
  same(pngWithMeta(drawn, Buffer.from("no picture"), { width: 1, height: 2 }), drawn, "nothing to give it: as it was encoded");
}

// ---------- 5. a WebP ----------
{
  const lossy = await fixture("lossy.webp");
  const lossless = await fixture("lossless.webp");
  const alpha = await fixture("alpha.webp");
  assert.deepEqual([webpLossless(lossy), webpLossless(lossless)], [false, true]);
  same(webpWithMeta(lossy, lossless, { width: 1, height: 1 }), lossy, "nothing to give it: as it was encoded");
  const chunk = (id, data) => Buffer.concat([Buffer.from(id, "latin1"), u32(data.length, true), data, Buffer.alloc(data.length % 2)]);
  const icc = Buffer.alloc(151, 3);
  icc.write("RGB ", 16, "latin1");
  const head = Buffer.alloc(10);
  head[0] = 0x2c;
  const body = Buffer.concat([Buffer.from("WEBP"), chunk("VP8X", head), chunk("ICCP", icc), lossy.subarray(12), chunk("EXIF", tiffOf({ little: true, entries: [[0x0112, 3, 1, 6], [0x0100, 4, 1, 9]] })), chunk("XMP ", Buffer.from('<x tiff:Orientation="6"/>'))]);
  const original = Buffer.concat([Buffer.from("RIFF"), u32(body.length, true), body]);
  assert.deepEqual(pictureKind(original), { format: "webp", animated: false, orientation: 6, whole: true });
  assert.equal(keepsProfile(original, "webp"), true);
  for (const [encoded, name, flag] of [[lossy, "lossy", 0], [lossless, "lossless", null], [alpha, "with alpha", 0x10]]) {
    const { width, height } = imageSize(encoded);
    const out = Buffer.from(webpWithMeta(encoded, original, { width, height }));
    assert.deepEqual(pictureKind(out), { format: "webp", animated: false, orientation: 1, whole: true }, name);
    assert.deepEqual([imageSize(out).width, imageSize(out).height], [width, height], name);
    assert.equal(out.readUInt32LE(4), out.length - 8, "its length");
    assert.equal(out[20] & 0x2c, 0x2c, "says what it holds");
    if (flag !== null) assert.equal(out[20] & 0x10, flag, `${name}: its alpha`);
    assert.ok(out.includes(icc) && out.includes('tiff:Orientation="1"'), name);
  }
}

// ---------- 6. what a file is ----------
const KINDS = {
  "alpha.png": ["png", false, 1, true], "photo.jpg": ["jpeg", false, 1, true], "photo-rotated.jpg": ["jpeg", false, 6, true], "lossy.webp": ["webp", false, 1, true],
  "lossless.webp": ["webp", false, 1, true], "alpha.webp": ["webp", false, 1, true], "truncated.png": ["png", false, 1, false],
  "animated.gif": [null, false, 1, false], "photo.avif": [null, false, 1, false], "plain.bmp": [null, false, 1, false], "plain.svg": [null, false, 1, false], "not-an-image.png": [null, false, 1, false],
};
for (const [name, [format, animated, orientation, whole]] of Object.entries(KINDS)) assert.deepEqual(pictureKind(await fixture(name)), { format, animated, orientation, whole }, name);
assert.equal(pictureKind(photo.subarray(0, photo.length - 40)).whole, false, "a JPEG with no end");
assert.equal(pictureKind(Buffer.concat([photo, Buffer.from("a film after it")])).whole, true, "a phone's, with more after its end");
assert.equal(pictureKind((await fixture("lossy.webp")).subarray(0, 60)).whole, false);
{
  const spoiled = Buffer.from(await fixture("alpha.png"));
  spoiled[60] ^= 1;
  assert.equal(pictureKind(spoiled).whole, false, "a chunk whose sum is another's");
  const base = pngOf(2, 1, Buffer.alloc(8, 200));
  const moving = Buffer.concat([base.subarray(0, 33), pngChunk("acTL", Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])), base.subarray(33)]);
  assert.equal(pictureKind(moving).animated, true);
  assert.deepEqual(imageSize(moving), { format: "png", width: 2, height: 1, animated: true }, "its head says so too");
  assert.deepEqual(imageSize(base), { format: "png", width: 2, height: 1 });
  const webp = Buffer.from(await fixture("alpha.webp"));
  webp[20] |= 2;
  assert.deepEqual([pictureKind(webp).animated, imageSize(webp).animated], [true, true]);
}
assert.deepEqual(pictureKind(jpegWithOrientation(photo, 5)).orientation, 5);

console.log("picture-bytes: ok");
