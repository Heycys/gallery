// A picture's size from its file's head (docs/folders.md "Previews"): the width and height its own header says, read from the first
// bytes alone, never decoded, so that the server says a picture too large to show (src/shared/format-rows.mjs previewLimit: 8192 ×
// 8192 pixels) before any page decodes it (a header of 50000 × 50000 in a file of a few KB is a picture of 10 GB once decoded). Pure:
// bytes in, numbers out; nothing read of a disk (the server reads the head: src/server/folder-entries.mjs entryFacts).
//
//   PNG   its IHDR (after a CgBI chunk too)            GIF   its logical screen
//   JPEG  its SOFn, through the segments before it (an EXIF orientation of 5 to 8 swaps the two, as a browser shows it)
//   WebP  VP8, VP8L, VP8X                               BMP   its DIB header (a negative height is one drawn top down)
//   ICO   its largest image                             AVIF  the largest `ispe` of its boxes
//   SVG   its root's width and height (plain numbers, or px), else its viewBox's
// A PNG or a WebP of more than one frame says so (`animated`: an acTL before the first IDAT, VP8X's own bit): it is never written back.
// A file whose head says none of these, or is cut before its size: null. A JPEG's SOFn may stand past a long head (its EXIF, its
// colour profile): `more` then says to read JPEG_MOST of it and ask once more (a head that long already: null).

/** How much of a file's head is read for its size at first. */
export const HEAD_BYTES = 64 * 1024;
/** How much of a JPEG is read at most to find its SOFn. */
export const JPEG_MOST = 1024 * 1024;

const u16be = (b, at) => (b[at] << 8) | b[at + 1];
const u16le = (b, at) => b[at] | (b[at + 1] << 8);
const u24le = (b, at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32be = (b, at) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const u32le = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + ((b[at + 3] << 24) >>> 0);
const i32le = (b, at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24);
const ascii = (b, at, text) => at + text.length <= b.length && [...text].every((letter, index) => b[at + index] === letter.charCodeAt(0));
const sized = (format, width, height) => (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { format, width, height } : null);

const moving = (found, animated) => (found && animated ? { ...found, animated: true } : found);
// An animated PNG says so before its first picture (acTL), as far as this head reaches.
function framed(b, from) {
  for (let at = from; at + 8 <= b.length && !ascii(b, at + 4, "IDAT");) {
    if (ascii(b, at + 4, "acTL")) return true;
    at += 12 + u32be(b, at);
  }
  return false;
}
function png(b) {
  // The chunks from byte 8: an IHDR first (a CgBI one of Apple's before it).
  for (let at = 8; at + 16 <= b.length && at < 64;) {
    const length = u32be(b, at);
    if (ascii(b, at + 4, "IHDR")) return at + 16 <= b.length ? moving(sized("png", u32be(b, at + 8), u32be(b, at + 12)), framed(b, at + 12 + length)) : null;
    if (!ascii(b, at + 4, "CgBI")) return null;
    at += 12 + length;
  }
  return null;
}

const gif = (b) => (b.length >= 10 ? sized("gif", u16le(b, 6), u16le(b, 8)) : null);

// An EXIF's orientation (APP1 "Exif\0\0", its TIFF's IFD0, tag 0x0112) in the segment at `start` of `length` bytes, or 1.
function orientationOf(b, start, length) {
  if (!ascii(b, start, "Exif\0\0")) return 1;
  const tiff = start + 6;
  const end = Math.min(b.length, start + length);
  if (tiff + 8 > end) return 1;
  const little = ascii(b, tiff, "II");
  if (!little && !ascii(b, tiff, "MM")) return 1;
  const r16 = (at) => (little ? u16le(b, at) : u16be(b, at));
  const r32 = (at) => (little ? u32le(b, at) : u32be(b, at));
  const ifd = tiff + r32(tiff + 4);
  if (ifd + 2 > end) return 1;
  const count = r16(ifd);
  for (let entry = 0; entry < count; entry++) {
    const at = ifd + 2 + entry * 12;
    if (at + 12 > end) return 1;
    if (r16(at) === 0x0112) return r16(at + 8);
  }
  return 1;
}

// A JPEG's SOFn (C0–C3, C5–C7, C9–CB, CD–CF) through its segments; `more` when the head is cut before it.
function jpeg(b) {
  let at = 2;
  let orientation = 1;
  while (at < b.length) {
    if (b[at] !== 0xff) return null;
    while (at < b.length && b[at] === 0xff) at += 1; // fill bytes
    if (at >= b.length) break;
    const marker = b[at];
    at += 1;
    // Markers with no length: RSTn, TEM, SOI.
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xd8) continue;
    if (marker === 0xd9 || marker === 0xda) return null; // the end, or the scan: no SOF before it
    if (at + 2 > b.length) break;
    const length = u16be(b, at);
    if (length < 2) return null;
    const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (sof) {
      if (at + 7 > b.length) break;
      const height = u16be(b, at + 3);
      const width = u16be(b, at + 5);
      return orientation >= 5 && orientation <= 8 ? sized("jpeg", height, width) : sized("jpeg", width, height);
    }
    if (marker === 0xe1 && orientation === 1) orientation = orientationOf(b, at + 2, length - 2);
    at += length;
  }
  return at < JPEG_MOST && b.length < JPEG_MOST ? { format: "jpeg", more: JPEG_MOST } : null;
}

function webp(b) {
  if (ascii(b, 12, "VP8X")) return b.length >= 30 ? moving(sized("webp", u24le(b, 24) + 1, u24le(b, 27) + 1), (b[20] & 2) !== 0) : null;
  if (ascii(b, 12, "VP8L")) {
    if (b.length < 25 || b[20] !== 0x2f) return null;
    const bits = u32le(b, 21);
    return sized("webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (ascii(b, 12, "VP8 ")) {
    if (b.length < 30 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return sized("webp", u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff);
  }
  return null;
}

function bmp(b) {
  if (b.length < 26) return null;
  const header = u32le(b, 14);
  if (header === 12) return sized("bmp", u16le(b, 18), u16le(b, 20));
  return sized("bmp", Math.abs(i32le(b, 18)), Math.abs(i32le(b, 22)));
}

function ico(b) {
  const count = u16le(b, 4);
  let best = null;
  for (let entry = 0; entry < count; entry++) {
    const at = 6 + entry * 16;
    if (at + 16 > b.length) break;
    const width = b[at] || 256;
    const height = b[at + 1] || 256;
    if (!best || width * height > best.width * best.height) best = { format: "ico", width, height };
  }
  return best;
}

// The largest `ispe` (its width and height after its version and flags) among the boxes of the head.
function avif(b) {
  let best = null;
  for (let at = 4; at + 16 <= b.length; at++) {
    if (!ascii(b, at, "ispe")) continue;
    const found = sized("avif", u32be(b, at + 8), u32be(b, at + 12));
    if (found && (!best || found.width * found.height > best.width * best.height)) best = found;
  }
  return best;
}

// A length of an SVG's root: a plain number, or one in px; another unit (%, em, cm) none.
const svgLength = (value) => {
  const match = /^\s*([0-9]*\.?[0-9]+(?:e[+-]?\d+)?)\s*(px)?\s*$/i.exec(value ?? "");
  return match ? Number(match[1]) : null;
};
const attributeOf = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((value) => value !== undefined) ?? null;

function svg(b) {
  if (b.includes(0)) return null;
  const text = new TextDecoder("utf-8").decode(b);
  const tag = /<svg[\s>/][^>]*>?/i.exec(text)?.[0];
  if (!tag) return null;
  let width = svgLength(attributeOf(tag, "width"));
  let height = svgLength(attributeOf(tag, "height"));
  const box = (attributeOf(tag, "viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const boxed = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
  if (width === null && height === null && boxed) [width, height] = [box[2], box[3]];
  else if (width === null && height !== null && boxed) width = (height * box[2]) / box[3];
  else if (height === null && width !== null && boxed) height = (width * box[3]) / box[2];
  return width && height ? sized("svg", Math.max(1, Math.round(width)), Math.max(1, Math.round(height))) : null;
}

/**
 * The size of the picture whose file begins with `head` (a Uint8Array, HEAD_BYTES of it at most is looked at for a raster; a JPEG
 * read further when `more` asks): { format ("png", "jpeg", "gif", "webp", "bmp", "ico", "avif", "svg"), width, height, animated? }, { format:
 * "jpeg", more: n } (its SOFn stands past the head: read its first n bytes and ask again), or null (no picture this reads, or a head
 * cut before its size). Its header alone is read, nothing decoded.
 */
export function imageSize(head) {
  const b = head instanceof Uint8Array ? head : new Uint8Array(head ?? []);
  if (b.length < 4) return null;
  if (ascii(b, 0, "\x89PNG\r\n\x1a\n")) return png(b);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return jpeg(b);
  if (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) return gif(b);
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return webp(b);
  if (ascii(b, 0, "BM")) return bmp(b);
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return ico(b);
  if (ascii(b, 4, "ftyp")) return avif(b);
  return svg(b.subarray(0, Math.min(b.length, HEAD_BYTES)));
}
