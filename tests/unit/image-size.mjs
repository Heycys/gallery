import assert from "node:assert/strict";

// A picture's size from its file's head (src/shared/image-size.mjs; docs/folders.md "Previews"): each format's header read, never
// decoded, so that a picture too large to show is said before anything decodes it. The pictures are made here byte by byte (the
// header alone each reads): PNG (and Apple's CgBI before its IHDR), GIF, JPEG (its SOFn past the segments before it, an EXIF
// orientation of 5 to 8 swapping the two, one past the first 64 KB asking for `more`), WebP (VP8, VP8L, VP8X), BMP (its two
// headers, one drawn top down), ICO (its largest image, 0 for 256), AVIF (its largest ispe), SVG (width and height, px, a viewBox,
// a unit it cannot take); a bomb (a PNG that says 50000 × 50000 in a hundred bytes: its size read, nothing decoded, previewLimit
// says "pixels"); a file cut short, one of none of these, an empty one: null.

const { imageSize, HEAD_BYTES, JPEG_MOST } = await import("../../src/shared/image-size.mjs");
const { previewLimit, previewById } = await import("../../src/shared/format-rows.mjs");

const bytes = (...parts) => {
  const out = [];
  for (const part of parts) {
    if (typeof part === "string") for (const letter of part) out.push(letter.charCodeAt(0) & 0xff);
    else if (Array.isArray(part)) out.push(...part);
    else out.push(...part);
  }
  return new Uint8Array(out);
};
const be16 = (n) => [(n >>> 8) & 0xff, n & 0xff];
const be32 = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const le16 = (n) => [n & 0xff, (n >>> 8) & 0xff];
const le24 = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff];
const le32 = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (width, height) => bytes(PNG_SIGNATURE, be32(13), "IHDR", be32(width), be32(height), [8, 6, 0, 0, 0], [0, 0, 0, 0]);
const sizeOf = (head) => {
  const found = imageSize(head);
  return found && !found.more ? [found.format, found.width, found.height] : found;
};

// ---------- each format ----------
assert.deepEqual(sizeOf(png(320, 240)), ["png", 320, 240], "PNG: its IHDR");
assert.deepEqual(sizeOf(bytes(PNG_SIGNATURE, be32(4), "CgBI", [0x50, 0, 0x20, 2], [0, 0, 0, 0], be32(13), "IHDR", be32(57), be32(57), [8, 6, 0, 0, 0])), ["png", 57, 57], "PNG: Apple's CgBI chunk before its IHDR");
assert.deepEqual(sizeOf(bytes("GIF89a", le16(640), le16(360), [0xf7, 0, 0])), ["gif", 640, 360], "GIF89a: its logical screen");
assert.deepEqual(sizeOf(bytes("GIF87a", le16(1), le16(2), [0, 0, 0])), ["gif", 1, 2], "GIF87a");

const jfif = [0xff, 0xe0, ...be16(16), ..."JFIF\0".split("").map((c) => c.charCodeAt(0)), 1, 1, 0, 0, 1, 0, 1, 0, 0];
const sof = (marker, width, height) => [0xff, marker, ...be16(17), 8, ...be16(height), ...be16(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
assert.deepEqual(sizeOf(bytes([0xff, 0xd8], jfif, sof(0xc0, 1920, 1080), [0xff, 0xda])), ["jpeg", 1920, 1080], "JPEG: its SOF0 after JFIF");
assert.deepEqual(sizeOf(bytes([0xff, 0xd8], jfif, [0xff, 0xc4, ...be16(4), 0, 0], sof(0xc2, 800, 600))), ["jpeg", 800, 600], "JPEG: a progressive SOF2 after a DHT (C4 is no SOF)");
assert.deepEqual(sizeOf(bytes([0xff, 0xd8], [0xff, 0xff], sof(0xc1, 30, 20))), ["jpeg", 30, 20], "JPEG: fill bytes before a marker");
// An EXIF (big endian) whose orientation is 6 (turned a quarter): shown 480 wide, 640 high, as a browser draws it.
const exif = (orientation, little = false) => {
  const r16 = little ? le16 : be16;
  const r32 = little ? le32 : be32;
  const tiff = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...r16(42), ...r32(8), ...r16(1), ...r16(0x0112), ...r16(3), ...r32(1), ...r16(orientation), 0, 0, ...r32(0)];
  const body = [..."Exif\0\0".split("").map((c) => c.charCodeAt(0)), ...tiff];
  return [0xff, 0xe1, ...be16(body.length + 2), ...body];
};
assert.deepEqual(sizeOf(bytes([0xff, 0xd8], exif(6), sof(0xc0, 640, 480))), ["jpeg", 480, 640], "JPEG: EXIF orientation 6 swaps width and height");
assert.deepEqual(sizeOf(bytes([0xff, 0xd8], exif(8, true), sof(0xc0, 640, 480))), ["jpeg", 480, 640], "…8, little endian");
assert.deepEqual(sizeOf(bytes([0xff, 0xd8], exif(3), sof(0xc0, 640, 480))), ["jpeg", 640, 480], "…3 (upside down) keeps them");
// Its SOF past the first 64 KB (two segments of a colour profile before it): `more` asks for a longer head, which has it.
const app2 = [0xff, 0xe2, ...be16(65535), ...new Array(65533).fill(0x41)];
const longJpeg = bytes([0xff, 0xd8], app2, app2, sof(0xc0, 4000, 3000), [0xff, 0xd9]);
const first = imageSize(longJpeg.subarray(0, HEAD_BYTES));
assert.equal(first.format, "jpeg");
assert.equal(first.more, JPEG_MOST, "its SOF is further: a longer head asked for");
assert.equal(imageSize(bytes([0xff, 0xd8], app2, app2).subarray(0, 100)).more, JPEG_MOST, "cut inside its first segment: likewise");
assert.deepEqual(sizeOf(longJpeg.subarray(0, first.more)), ["jpeg", 4000, 3000], "…found in the longer head");
assert.deepEqual(sizeOf(longJpeg), ["jpeg", 4000, 3000]);
assert.equal(imageSize(bytes([0xff, 0xd8], jfif, [0xff, 0xda, 0, 2])), null, "JPEG: the scan before any SOF: none");

// WebP: VP8 (lossy), VP8L (lossless: 14 bits each, less one), VP8X (24 bits each, less one).
const riff = (chunk) => bytes("RIFF", le32(chunk.length + 4), "WEBP", chunk);
assert.deepEqual(sizeOf(riff(bytes("VP8 ", le32(10), [0x10, 0x02, 0x00], [0x9d, 0x01, 0x2a], le16(800), le16(450)))), ["webp", 800, 450], "WebP VP8");
const vp8l = (width, height) => { const bits = (width - 1) | ((height - 1) << 14); return bytes("VP8L", le32(5), [0x2f], le32(bits >>> 0)); };
assert.deepEqual(sizeOf(riff(vp8l(321, 123))), ["webp", 321, 123], "WebP VP8L");
assert.deepEqual(sizeOf(riff(bytes("VP8X", le32(10), [0x10, 0, 0, 0], le24(4999), le24(2999)))), ["webp", 5000, 3000], "WebP VP8X");

// BMP: a BITMAPINFOHEADER (a negative height: drawn top down) and the old core header of 12 bytes.
const bmpHead = (header) => bytes("BM", le32(1000), le32(0), le32(54), header);
assert.deepEqual(sizeOf(bmpHead(bytes(le32(40), le32(300), le32(-200 >>> 0), le16(1), le16(24)))), ["bmp", 300, 200], "BMP: a negative height");
assert.deepEqual(sizeOf(bmpHead(bytes(le32(12), le16(64), le16(48), le16(1), le16(24), [0, 0, 0, 0, 0, 0]))), ["bmp", 64, 48], "BMP: the core header");

// ICO: its largest image (0 says 256).
assert.deepEqual(sizeOf(bytes([0, 0, 1, 0], le16(2), [16, 16, 0, 0], le16(1), le16(32), le32(0), le32(38), [0, 0, 0, 0], le16(1), le16(32), le32(0), le32(0))), ["ico", 256, 256], "ICO: 0 is 256, the largest");
assert.deepEqual(sizeOf(bytes([0, 0, 1, 0], le16(1), [48, 32, 0, 0], le16(1), le16(32), le32(0), le32(22))), ["ico", 48, 32]);

// AVIF: an ftyp of avif, then a meta whose ispe boxes say the image's size (the largest of them: a thumbnail's is smaller).
const box = (type, body) => bytes(be32(body.length + 8), type, body);
const ispe = (width, height) => box("ispe", bytes([0, 0, 0, 0], be32(width), be32(height)));
assert.deepEqual(sizeOf(bytes(box("ftyp", bytes("avif", be32(0), "mif1avif")), box("meta", bytes([0, 0, 0, 0], ispe(160, 90), ispe(3840, 2160))))), ["avif", 3840, 2160], "AVIF: its largest ispe");

// SVG: its root's width and height (plain or px), else its viewBox; another unit none, a viewBox standing in.
const svg = (text) => new TextEncoder().encode(text);
assert.deepEqual(sizeOf(svg('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect/></svg>')), ["svg", 120, 80]);
assert.deepEqual(sizeOf(svg('﻿<?xml version="1.0"?>\n<!-- a comment -->\n<!DOCTYPE svg>\n<svg width="12.6px" height=\'7px\' viewBox="0 0 1 1"/>')), ["svg", 13, 7], "a byte-order mark, a declaration, a comment, a doctype, px, rounded");
assert.deepEqual(sizeOf(svg('<svg viewBox="0 0 640 360"></svg>')), ["svg", 640, 360], "a viewBox alone");
assert.deepEqual(sizeOf(svg('<svg width="100%" height="100%" viewBox="0,0,48,24"></svg>')), ["svg", 48, 24], "a unit it cannot take: the viewBox");
assert.deepEqual(sizeOf(svg('<svg width="200" viewBox="0 0 100 50"></svg>')), ["svg", 200, 100], "one side and a viewBox: its ratio");
assert.equal(imageSize(svg('<svg width="10em" height="2em"></svg>')), null, "no number it can take, no viewBox: none");
assert.equal(imageSize(svg("<html><body>not a picture</body></html>")), null, "a page: none");

// ---------- the bomb, the broken ----------
const bomb = png(50000, 50000);
assert.ok(bomb.length < 100, "a hundred bytes");
assert.deepEqual(sizeOf(bomb), ["png", 50000, 50000], "its header read, nothing decoded (a decode would take 10 GB)");
const image = previewById("image");
assert.equal(previewLimit(image, { name: "bomb.png", size: bomb.length, width: 50000, height: 50000 }), "pixels", "said too large by its pixels before anything decodes it");
assert.equal(previewLimit(image, { name: "fine.png", size: bomb.length, width: 8192, height: 8192 }), null, "8192 × 8192 shows");
assert.equal(previewLimit(image, { name: "wide.png", size: 10, width: 16000, height: 4000 }), null, "a panorama of fewer pixels shows (the limit is their count)");
assert.equal(imageSize(bytes(PNG_SIGNATURE, be32(13), "IHDR", be32(1))), null, "a PNG cut inside its IHDR");
assert.equal(imageSize(bytes(PNG_SIGNATURE)), null, "a PNG cut after its signature");
assert.equal(imageSize(bytes(PNG_SIGNATURE, be32(13), "IDAT", be32(1), be32(1))), null, "a PNG whose first chunk is no IHDR");
assert.equal(imageSize(bytes("GIF89a", le16(0), le16(5), [0, 0, 0])), null, "a side of 0");
assert.equal(imageSize(bytes([1, 2, 3, 4, 5, 6, 7, 8])), null, "none of them");
assert.equal(imageSize(new Uint8Array()), null, "empty");
assert.equal(imageSize(bytes("RIFF", le32(4), "WEBP")), null, "a WebP cut before its chunk");
assert.deepEqual(sizeOf(Buffer.from(png(2, 3))), ["png", 2, 3], "a Buffer reads as its bytes");

console.log("image-size: each format's header read (PNG and CgBI, GIF, JPEG past its segments with EXIF orientation and a longer head asked for, WebP's three, BMP's two, ICO's largest, AVIF's largest ispe, SVG's lengths and viewBox), a 50000 × 50000 bomb measured from a hundred bytes and said too large, a file cut short or of no picture none.");
