// The bytes of a picture turned or cropped and written back (docs/workbench.md "File views", the picture view; docs/folders.md
// "A picture turned or cropped"): what of a JPEG, a PNG and a WebP is kept, and what is changed, beside its pixels. Pure: bytes in,
// bytes out, no element, no disk (the workbench makes the new file with it: features/preview/pictureEdit.ts; the server looks at what
// it is sent with it: src/server/picture-write.mjs; tests/unit/picture-bytes.mjs).
//
//   pictureKind(bytes)      what the file is by its own bytes: its format, whether it holds more than one frame, how its EXIF says
//                           it is turned; whether it is whole (its last chunk there: a file cut short is never written)
//   turnedOrientation       the EXIF orientation of a picture shown a quarter further, clockwise (a mirrored one's too)
//   jpegOriented            a JPEG with another orientation, not one pixel of it made again: the tag's two bytes, or an EXIF of its
//                           own put in where it has none (a phone's photograph turned loses nothing)
//   jpegWithMeta, webpWithMeta   a JPEG or a WebP the browser encoded (upright, as it was shown) given the EXIF, the XMP and the color
//                           profile of the picture it was made from: its orientation 1 (it is upright now, and is turned no second
//                           time), its size the new one, the small picture inside the EXIF gone (it shows what was cropped away)
//   jpegQuality, jpegFull   the quality a JPEG was made at, as its tables say, and whether its colors are as fine as its brightness
//                           (4:4:4): what one encoded again is asked for, never a coarser one
//   pngEdited               a PNG turned by quarters and cropped with its own samples: 16 bits a channel stay 16, a palette its palette,
//                           a clear pixel the color it had under it. Nothing goes through a canvas (which holds 8 bits, each color
//                           already multiplied by how clear it is, and gives a picture with no profile). One its EXIF turns is turned
//                           so in the same pass, and says it is upright
//   pngWithMeta             a PNG the browser encoded given the EXIF and the words of the one it was made from (one past what pngEdited
//                           holds: a copy of it alone)

import { unturnedRect } from "./picture-edit.mjs";

const u16be = (b, at) => (b[at] << 8) | b[at + 1];
const u32be = (b, at) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const u32le = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + ((b[at + 3] << 24) >>> 0);
const ascii = (b, at, text) => {
  if (at < 0 || at + text.length > b.length) return false;
  for (let index = 0; index < text.length; index++) if (b[at + index] !== text.charCodeAt(index)) return false;
  return true;
};
const letters = (text) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const joined = (parts) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
// (Never bytes.slice(): a Buffer's is the same bytes, a Uint8Array's a copy.)
const asBytes = (bytes) => (bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []));

// ---------- the EXIF (a TIFF: its header, its first directory's entries of 12 bytes) ----------
const ORIENTATION = 0x0112;
const reader = (tiff) => {
  if (tiff.length < 8) return null;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return null;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const r16 = (at) => view.getUint16(at, little);
  const r32 = (at) => view.getUint32(at, little);
  if (r16(2) !== 42) return null;
  return { little, r16, r32, w16: (at, value) => view.setUint16(at, value, little), w32: (at, value) => view.setUint32(at, value, little) };
};
// A directory at `at` of `tiff`: { count, entries: [{ at, tag, type }], next (where its pointer to the one after stands) }, or null where it leads out.
function directory(tiff, io, at) {
  if (at < 8 || at + 2 > tiff.length) return null;
  const count = io.r16(at);
  if (at + 2 + count * 12 > tiff.length) return null;
  const entries = [];
  for (let index = 0; index < count; index++) entries.push({ at: at + 2 + index * 12, tag: io.r16(at + 2 + index * 12), type: io.r16(at + 4 + index * 12) });
  const next = at + 2 + count * 12;
  return { at, count, entries, next: next + 4 <= tiff.length ? next : null };
}
const firstDirectory = (tiff, io) => directory(tiff, io, io.r32(4));

/** The orientation (1 to 8) the EXIF `tiff` says; 1 where it says none, or none there is. */
export function exifOrientation(tiff) {
  const io = reader(tiff);
  const first = io && firstDirectory(tiff, io);
  const entry = first?.entries.find((each) => each.tag === ORIENTATION);
  const value = entry && entry.type === 3 ? io.r16(entry.at + 8) : 1;
  return value >= 1 && value <= 8 ? value : 1;
}

/**
 * The EXIF `tiff` with its orientation `orientation` (a copy): the tag's own value written, or, where its first directory holds
 * none, that directory written again after the rest with the tag in its place (every other offset in it still true). Null for one
 * that does not read.
 */
export function exifOriented(tiff, orientation) {
  const io = reader(tiff);
  const first = io && firstDirectory(tiff, io);
  if (!first) return null;
  const entry = first.entries.find((each) => each.tag === ORIENTATION);
  if (entry) {
    const out = new Uint8Array(tiff);
    const write = reader(out);
    write.w16(entry.at + 2, 3);
    write.w32(entry.at + 4, 1);
    write.w16(entry.at + 8, orientation);
    write.w16(entry.at + 10, 0);
    return out;
  }
  const start = tiff.length + (tiff.length % 2);
  const out = new Uint8Array(start + 2 + (first.count + 1) * 12 + 4);
  out.set(tiff);
  const write = reader(out);
  write.w32(4, start);
  write.w16(start, first.count + 1);
  const before = first.entries.filter((each) => each.tag < ORIENTATION).length;
  const from = first.at + 2;
  out.set(tiff.subarray(from, from + before * 12), start + 2);
  const own = start + 2 + before * 12;
  write.w16(own, ORIENTATION);
  write.w16(own + 2, 3);
  write.w32(own + 4, 1);
  write.w16(own + 8, orientation);
  out.set(tiff.subarray(from + before * 12, from + first.count * 12), own + 12);
  if (first.next !== null) write.w32(start + 2 + (first.count + 1) * 12, io.r32(first.next));
  return out;
}

/** An EXIF that says the orientation alone (a picture that had none). */
export function exifOf(orientation) {
  const tiff = new Uint8Array(26);
  tiff.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation]);
  return tiff;
}

// The EXIF of a picture whose pixels were made again (a copy): orientation 1, the sizes it names the new ones, the small picture
// after its first directory (a camera's thumbnail: it shows the whole of what was cropped) cut off and its bytes zeroed. Null for
// one that does not read (left out then).
function exifRemade(tiff, { width, height }) {
  const out = exifOrientation(tiff) === 1 ? new Uint8Array(tiff) : exifOriented(tiff, 1);
  const io = out && reader(out);
  const first = io && firstDirectory(out, io);
  if (!first) return null;
  const sized = (entry, value) => {
    if (entry.type === 3 && value <= 0xffff) io.w16(entry.at + 8, value);
    else if (entry.type === 4) io.w32(entry.at + 8, value);
  };
  const SIZES = new Map([[0x0100, width], [0x0101, height], [0xa002, width], [0xa003, height]]);
  for (const entry of first.entries) if (SIZES.has(entry.tag)) sized(entry, SIZES.get(entry.tag));
  const inner = first.entries.find((each) => each.tag === 0x8769);
  const photo = inner && directory(out, io, io.r32(inner.at + 8));
  for (const entry of photo?.entries ?? []) if (SIZES.has(entry.tag)) sized(entry, SIZES.get(entry.tag));
  if (first.next !== null) {
    const after = io.r32(first.next);
    const thumb = after ? directory(out, io, after) : null;
    const of = (tag) => thumb?.entries.find((each) => each.tag === tag);
    const [from, length] = [of(0x0201), of(0x0202)].map((entry) => (entry ? io.r32(entry.at + 8) : 0));
    if (from >= 8 && length > 0 && from < out.length) out.fill(0, from, Math.min(out.length, from + length));
    // A thumbnail of plain strips (no JPEG of its own): where they stand, one or several.
    const [strips, counts] = [of(0x0111), of(0x0117)];
    if (strips && counts) {
      const values = (entry) => {
        const count = io.r32(entry.at + 4);
        const wide = entry.type === 4 ? 4 : 2;
        const at = count * wide <= 4 ? entry.at + 8 : io.r32(entry.at + 8);
        const found = [];
        for (let index = 0; index < count && index < 4096 && at + (index + 1) * wide <= out.length; index++) found.push(wide === 4 ? io.r32(at + index * 4) : io.r16(at + index * 2));
        return found;
      };
      const lengths = values(counts);
      values(strips).forEach((at, index) => { if (at >= 8 && at < out.length) out.fill(0, at, Math.min(out.length, at + (lengths[index] ?? 0))); });
    }
    io.w32(first.next, 0);
  }
  return out;
}

// ---------- the XMP (a text): its own word of the orientation ----------
const XMP_ORIENTATION = /(tiff:Orientation\s*=\s*["']|<tiff:Orientation>\s*)([1-8])(?=\s*(?:["']|<\/tiff:Orientation>))/g;
// `xmp` (bytes) with each orientation it says `orientation` (a digit for a digit: its length the same); one that says none as it is.
function xmpOriented(xmp, orientation) {
  const text = Array.from({ length: Math.ceil(xmp.length / 32768) }, (_, index) => String.fromCharCode(...xmp.subarray(index * 32768, (index + 1) * 32768))).join("");
  if (!text.includes("tiff:Orientation")) return xmp;
  return letters(text.replace(XMP_ORIENTATION, (_, before) => `${before}${orientation}`));
}
// One that holds a picture of its own (an editor's small picture of what it was before the crop) goes with the pixels it shows.
const xmpPictured = (xmp) => {
  const marks = ["xmpGImg:image", "xmp:Thumbnails", "GImage:Data", "GDepth:Data"].map(letters);
  return marks.some((mark) => {
    outer: for (let at = xmp.indexOf(mark[0]); at >= 0 && at + mark.length <= xmp.length; at = xmp.indexOf(mark[0], at + 1)) {
      for (let index = 1; index < mark.length; index++) if (xmp[at + index] !== mark[index]) continue outer;
      return true;
    }
    return false;
  });
};

// ---------- the orientation, turned ----------
const NEXT = { 1: 6, 6: 3, 3: 8, 8: 1, 2: 7, 7: 4, 4: 5, 5: 2 };
// Each orientation as what it says is done to the picture as it stands to show it: mirrored left to right or not, then turned so many quarters clockwise.
const SHOWN_BY = { 1: [false, 0], 2: [true, 0], 3: [false, 2], 4: [true, 2], 5: [true, 3], 6: [false, 1], 7: [true, 1], 8: [false, 3] };
/** The EXIF orientation of a picture of orientation `orientation` turned `turns` quarters further, clockwise. */
export function turnedOrientation(orientation, turns) {
  let now = NEXT[orientation] ? orientation : 1;
  for (let turn = 0; turn < ((turns % 4) + 4) % 4; turn++) now = NEXT[now];
  return now;
}

// ---------- JPEG ----------
const EXIF_HEAD = letters("Exif\0\0");
const XMP_HEAD = letters("http://ns.adobe.com/xap/1.0/\0");
const ICC_HEAD = letters("ICC_PROFILE\0");
const isExif = (segment, b) => segment.marker === 0xe1 && ascii(b, segment.data, "Exif\0\0");
const isXmp = (segment, b) => segment.marker === 0xe1 && ascii(b, segment.data, "http://ns.adobe.com/xap/1.0/\0");
const isIcc = (segment, b) => segment.marker === 0xe2 && ascii(b, segment.data, "ICC_PROFILE\0");

// A JPEG's segments before its scan: { segments: [{ marker, start, data, end }], scan (where its SOS stands) }, or null.
function jpegParts(b) {
  if (!(b[0] === 0xff && b[1] === 0xd8)) return null;
  const segments = [];
  let at = 2;
  while (at + 1 < b.length) {
    const start = at;
    if (b[at] !== 0xff) return null;
    while (at < b.length && b[at] === 0xff) at += 1;
    const marker = b[at];
    at += 1;
    if (marker === 0xda) return { segments, scan: start };
    if (marker === 0xd9 || marker === undefined) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (at + 2 > b.length) return null;
    const length = u16be(b, at);
    if (length < 2 || at + length > b.length) return null;
    segments.push({ marker, start, data: at + 2, end: at + length });
    at += length;
  }
  return null;
}
const isSof = (marker) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
const segmentOf = (marker, ...parts) => {
  const data = joined(parts);
  if (data.length > 65533) return null;
  return joined([Uint8Array.of(0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff), data]);
};

/**
 * The JPEG `bytes` with orientation `orientation`, its pixels and everything else as they were: null where that cannot be said in it
 * (no JPEG, an EXIF that does not read, one that would be past what a segment holds), which is then encoded again.
 */
export function jpegOriented(bytes, orientation) {
  const b = asBytes(bytes);
  const found = jpegParts(b);
  if (!found) return null;
  const exif = found.segments.find((segment) => isExif(segment, b));
  const parts = [];
  let cursor = 0;
  const swap = (segment, made) => {
    parts.push(b.subarray(cursor, segment.start), made);
    cursor = segment.end;
  };
  if (!exif) {
    // After its JFIF header, which a reader looks for first, else right at its start.
    const jfif = found.segments[0]?.marker === 0xe0 ? found.segments[0] : null;
    const at = jfif ? jfif.end : 2;
    parts.push(b.subarray(0, at), segmentOf(0xe1, EXIF_HEAD, exifOf(orientation)));
    cursor = at;
  }
  for (const segment of found.segments) {
    if (segment === exif) {
      const tiff = exifOriented(b.subarray(segment.data + EXIF_HEAD.length, segment.end), orientation);
      const made = tiff && segmentOf(0xe1, EXIF_HEAD, tiff);
      if (!made) return null;
      swap(segment, made);
    } else if (isXmp(segment, b)) {
      const xmp = b.subarray(segment.data, segment.end);
      const said = xmpOriented(xmp, orientation);
      if (said !== xmp) swap(segment, segmentOf(0xe1, said));
    }
  }
  parts.push(b.subarray(cursor));
  return joined(parts);
}

/** Whether a JPEG's color profile can go with the three channels of one encoded again: { icc: [segment bytes] } of an RGB one, or none (a print's four channels, a gray one). */
function jpegIcc(b, found) {
  const sof = found.segments.find((segment) => isSof(segment.marker));
  const icc = found.segments.filter((segment) => isIcc(segment, b));
  if (!sof || b[sof.data + 5] !== 3 || !icc.length) return [];
  const first = icc.find((segment) => b[segment.data + ICC_HEAD.length] === 1) ?? icc[0];
  return ascii(b, first.data + ICC_HEAD.length + 2 + 16, "RGB ") ? icc.map((segment) => b.subarray(segment.start, segment.end)) : [];
}

/**
 * Whether the picture `bytes` (`format` "jpeg", "webp") has a color profile of its own that the new file keeps: its pixels are then
 * taken as they are stored (the browser asked to convert nothing) and said by the same profile again. Without one, or with one that
 * cannot go with the new file's three channels, the browser's own conversion to sRGB, and no profile.
 */
export function keepsProfile(bytes, format) {
  const b = asBytes(bytes);
  if (format === "jpeg") {
    const found = jpegParts(b);
    return Boolean(found && jpegIcc(b, found).length);
  }
  const icc = format === "webp" ? webpChunks(b)?.find((chunk) => chunk.id === "ICCP") : null;
  return Boolean(icc && ascii(b, icc.data + 16, "RGB "));
}

/**
 * The JPEG `encoded` (made by the browser of the pixels as they were shown) with what the JPEG `original` said of itself: its density,
 * its EXIF (exifRemade), its XMP, its color profile. Nothing else of it (a second picture inside it, an editor's own copy of what it
 * was). `encoded` as it is where either does not read.
 */
export function jpegWithMeta(encoded, original, { width, height }) {
  const b = asBytes(original);
  const e = asBytes(encoded);
  const [from, to] = [jpegParts(b), jpegParts(e)];
  if (!from || !to) return e;
  const parts = [Uint8Array.of(0xff, 0xd8)];
  const jfif = from.segments.find((segment) => segment.marker === 0xe0 && ascii(b, segment.data, "JFIF\0"));
  const own = to.segments.find((segment) => segment.marker === 0xe0 && ascii(e, segment.data, "JFIF\0"));
  const density = jfif ? b.subarray(jfif.data + 7, jfif.data + 12) : own ? e.subarray(own.data + 7, own.data + 12) : Uint8Array.of(0, 0, 1, 0, 1);
  parts.push(segmentOf(0xe0, letters("JFIF\0"), Uint8Array.of(1, 1), density, Uint8Array.of(0, 0)));
  const exif = from.segments.find((segment) => isExif(segment, b));
  if (exif) {
    const tiff = exifRemade(b.subarray(exif.data + EXIF_HEAD.length, exif.end), { width, height });
    const made = tiff && segmentOf(0xe1, EXIF_HEAD, tiff);
    if (made) parts.push(made);
  }
  const xmp = from.segments.find((segment) => isXmp(segment, b));
  if (xmp && !xmpPictured(b.subarray(xmp.data, xmp.end))) parts.push(segmentOf(0xe1, XMP_HEAD, xmpOriented(b.subarray(xmp.data + XMP_HEAD.length, xmp.end), 1)));
  parts.push(...jpegIcc(b, from));
  const rest = to.segments.filter((segment) => !(segment.marker >= 0xe0 && segment.marker <= 0xef) && segment.marker !== 0xfe);
  parts.push(...rest.map((segment) => e.subarray(segment.start, segment.end)), e.subarray(to.scan));
  return joined(parts);
}

// The luminance table of the JPEG standard's annex K, in the order a file writes one (its zigzag).
const LUMINANCE = [16, 11, 12, 14, 12, 10, 16, 14, 13, 14, 18, 17, 16, 19, 24, 40, 26, 24, 22, 22, 24, 49, 35, 37, 29, 40, 58, 51, 61, 60, 57, 51, 56, 55, 64, 72, 92, 78, 64, 68, 87, 69, 55, 56, 80, 109, 81, 87, 95, 98, 103, 104, 103, 62, 77, 113, 121, 112, 100, 120, 92, 101, 103, 99];
/** The quality (1 to 100) JPEG `bytes` was made at, by its first table as the common encoders scale the standard's; 75 where it says none. */
export function jpegQuality(bytes) {
  const b = asBytes(bytes);
  const found = jpegParts(b);
  for (const segment of found?.segments ?? []) {
    if (segment.marker !== 0xdb) continue;
    for (let at = segment.data; at < segment.end;) {
      const wide = b[at] >> 4 ? 2 : 1;
      const table = b[at] & 15;
      if (at + 1 + 64 * wide > segment.end) break;
      if (table === 0) {
        let sum = 0;
        for (let index = 0; index < 64; index++) sum += ((wide === 2 ? u16be(b, at + 1 + index * 2) : b[at + 1 + index]) * 100) / LUMINANCE[index];
        const scale = sum / 64;
        return Math.max(1, Math.min(100, Math.round(scale <= 100 ? (200 - scale) / 2 : 5000 / scale)));
      }
      at += 1 + 64 * wide;
    }
  }
  return 75;
}
/** Whether JPEG `bytes` keeps its colors at the same detail as its brightness (4:4:4: a screenshot's, an editor's best), or holds one channel alone. */
export function jpegFull(bytes) {
  const b = asBytes(bytes);
  const sof = jpegParts(b)?.segments.find((segment) => isSof(segment.marker));
  if (!sof) return false;
  const count = b[sof.data + 5];
  const samplings = Array.from({ length: count }, (_, index) => b[sof.data + 6 + index * 3 + 1]);
  return samplings.every((each) => each === samplings[0]);
}

// ---------- WebP ----------
// A WebP's chunks: [{ id, start, data, size, end (its padding with it) }], or null where one leads out.
function webpChunks(b) {
  if (!ascii(b, 0, "RIFF") || !ascii(b, 8, "WEBP")) return null;
  const chunks = [];
  const last = Math.min(b.length, 8 + u32le(b, 4));
  for (let at = 12; at + 8 <= last;) {
    const size = u32le(b, at + 4);
    if (at + 8 + size > b.length) return null;
    const end = Math.min(b.length, at + 8 + size + (size % 2));
    chunks.push({ id: String.fromCharCode(...b.subarray(at, at + 4)), start: at, data: at + 8, size, end });
    at = end;
  }
  return chunks;
}
const webpChunk = (id, data) => {
  const head = new Uint8Array(8);
  head.set(letters(id));
  new DataView(head.buffer).setUint32(4, data.length, true);
  return joined([head, data, ...(data.length % 2 ? [Uint8Array.of(0)] : [])]);
};
/** Whether WebP `bytes` holds its pixels without loss (VP8L). */
export const webpLossless = (bytes) => Boolean(webpChunks(asBytes(bytes))?.some((chunk) => chunk.id === "VP8L"));

/** The WebP `encoded` (the browser's) with the EXIF, the XMP and the color profile of WebP `original`, as jpegWithMeta; `encoded` as it is where it had none of them. */
export function webpWithMeta(encoded, original, { width, height }) {
  const b = asBytes(original);
  const e = asBytes(encoded);
  const [from, to] = [webpChunks(b), webpChunks(e)];
  if (!from || !to) return e;
  const data = (id) => {
    const chunk = from.find((each) => each.id === id);
    return chunk ? b.subarray(chunk.data, chunk.data + chunk.size) : null;
  };
  const icc = keepsProfile(b, "webp") ? data("ICCP") : null;
  // (Some programs write the JPEG's own head before the TIFF.)
  const said = data("EXIF");
  const exif = said ? exifRemade(ascii(said, 0, "Exif\0\0") ? said.subarray(6) : said, { width, height }) : null;
  const text = data("XMP ");
  const xmp = text && !xmpPictured(text) ? xmpOriented(text, 1) : null;
  if (!icc && !exif && !xmp) return e;
  const pixels = to.filter((chunk) => chunk.id === "ALPH" || chunk.id === "VP8 " || chunk.id === "VP8L");
  const lossless = pixels.find((chunk) => chunk.id === "VP8L");
  // VP8L's own word of its alpha: the bit after its two sizes of 14.
  const alpha = pixels.some((chunk) => chunk.id === "ALPH") || Boolean(lossless && (e[lossless.data + 4] >> 4) & 1);
  const head = new Uint8Array(10);
  head[0] = (icc ? 0x20 : 0) | (alpha ? 0x10 : 0) | (exif ? 0x08 : 0) | (xmp ? 0x04 : 0);
  const w24 = (at, value) => head.set([value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff], at);
  w24(4, width - 1);
  w24(7, height - 1);
  const body = joined([letters("WEBP"), webpChunk("VP8X", head), ...(icc ? [webpChunk("ICCP", icc)] : []), ...pixels.map((chunk) => webpChunk(chunk.id, e.subarray(chunk.data, chunk.data + chunk.size))), ...(exif ? [webpChunk("EXIF", exif)] : []), ...(xmp ? [webpChunk("XMP ", xmp)] : [])]);
  const riff = new Uint8Array(8);
  riff.set(letters("RIFF"));
  new DataView(riff.buffer).setUint32(4, body.length, true);
  return joined([riff, body]);
}

// ---------- PNG ----------
const PNG_HEAD = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
let table = null;
/** The CRC-32 of `bytes` (a PNG chunk's: its name and its data), going on from `crc`. */
export function crc32(bytes, crc = 0) {
  if (!table) {
    table = new Uint32Array(256);
    for (let value = 0; value < 256; value++) {
      let now = value;
      for (let bit = 0; bit < 8; bit++) now = now & 1 ? 0xedb88320 ^ (now >>> 1) : now >>> 1;
      table[value] = now >>> 0;
    }
  }
  let now = ~crc >>> 0;
  for (let at = 0; at < bytes.length; at++) now = table[(now ^ bytes[at]) & 0xff] ^ (now >>> 8);
  return ~now >>> 0;
}
// A PNG's chunks up to its IEND: [{ id, data, size, end }], or null where one leads out or the IEND is not there.
function pngChunks(b) {
  if (!PNG_HEAD.every((byte, at) => b[at] === byte)) return null;
  const chunks = [];
  for (let at = 8; at + 12 <= b.length;) {
    const size = u32be(b, at);
    if (at + 12 + size > b.length) return null;
    chunks.push({ id: String.fromCharCode(...b.subarray(at + 4, at + 8)), start: at, data: at + 8, size, end: at + 12 + size });
    at += 12 + size;
    if (chunks.at(-1).id === "IEND") return chunks;
  }
  return null;
}
const pngChunk = (id, data) => {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(letters(id), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};

const through = async (parts, stream) => {
  const writer = stream.writable.getWriter();
  const put = (async () => {
    try {
      for await (const part of parts) await writer.write(part);
      await writer.close();
    } catch (error) {
      await writer.abort(error).catch(() => {}); // the reading below ends with it, never waits for what is not coming
      throw error;
    }
  })();
  put.catch(() => {}); // said by the reading below
  const chunks = [];
  const from = stream.readable.getReader();
  for (;;) {
    const { done, value } = await from.read();
    if (done) break;
    chunks.push(value);
  }
  await put;
  return chunks;
};
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

// The rows of one pass (or of the whole picture) in `raw` from `at`, their filters undone where they stand.
function unfilter(raw, at, rows, bytesPerRow, bpp) {
  let above = -1;
  for (let row = 0; row < rows; row++) {
    const kind = raw[at];
    const line = at + 1;
    const end = line + bytesPerRow;
    if (kind === 1) for (let x = line + bpp; x < end; x++) raw[x] = (raw[x] + raw[x - bpp]) & 0xff;
    else if (kind === 2) { if (above >= 0) for (let x = line, up = above; x < end; x++, up++) raw[x] = (raw[x] + raw[up]) & 0xff; }
    else if (kind === 3) for (let x = line, up = above; x < end; x++, up++) raw[x] = (raw[x] + (((x - bpp >= line ? raw[x - bpp] : 0) + (above >= 0 ? raw[up] : 0)) >> 1)) & 0xff;
    else if (kind === 4) {
      for (let x = line, up = above; x < end; x++, up++) {
        const left = x - bpp >= line ? raw[x - bpp] : 0;
        const top = above >= 0 ? raw[up] : 0;
        const corner = above >= 0 && x - bpp >= line ? raw[up - bpp] : 0;
        const guess = left + top - corner;
        const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - top), Math.abs(guess - corner)];
        raw[x] = (raw[x] + (a <= b && a <= c ? left : b <= c ? top : corner)) & 0xff;
      }
    } else if (kind !== 0) return false;
    above = line;
    at = end;
  }
  return true;
}

// A row written with the filter that leaves the least in it (the common way of choosing one), after its filter's byte.
function filtered(out, at, rows, from, above, length, bpp, plain) {
  if (plain) {
    out[at] = 0;
    out.set(rows.subarray(from, from + length), at + 1);
    return;
  }
  let best = 0;
  let least = Infinity;
  for (let kind = 0; kind < 5; kind++) {
    let sum = 0;
    for (let x = 0; x < length && sum < least; x++) {
      const value = filterOf(kind, rows, from + x, above < 0 ? -1 : above + x, x >= bpp ? bpp : 0);
      sum += value < 128 ? value : 256 - value;
    }
    if (sum < least) { least = sum; best = kind; }
  }
  out[at] = best;
  for (let x = 0; x < length; x++) out[at + 1 + x] = filterOf(best, rows, from + x, above < 0 ? -1 : above + x, x >= bpp ? bpp : 0);
}
function filterOf(kind, rows, x, up, back) {
  const value = rows[x];
  if (kind === 0) return value;
  const left = back ? rows[x - back] : 0;
  if (kind === 1) return (value - left) & 0xff;
  const top = up >= 0 ? rows[up] : 0;
  if (kind === 2) return (value - top) & 0xff;
  if (kind === 3) return (value - ((left + top) >> 1)) & 0xff;
  const corner = up >= 0 && back ? rows[up - back] : 0;
  const guess = left + top - corner;
  const a = Math.abs(guess - left);
  const b = Math.abs(guess - top);
  const c = Math.abs(guess - corner);
  return (value - (a <= b && a <= c ? left : b <= c ? top : corner)) & 0xff;
}

/** The most bytes a PNG's samples may take for pngEdited (past it: null; a copy of it goes the browser's own way, pngWithMeta). */
export const PNG_MOST = 400 * 1024 * 1024;
// What of a PNG goes with the new one: how its samples are read (their colors), its density, its words. A chunk of a program's own
// (an editor's copy of the picture before it was cropped among them), a histogram, a place on a page, a time stay out.
const KEPT_BEFORE = new Set(["cICP", "iCCP", "sRGB", "gAMA", "cHRM", "sBIT", "mDCV", "cLLI"]);
const KEPT_WORDS = new Set(["tEXt", "zTXt", "iTXt"]);
// The words and the EXIF of PNG `b` as they go with a new one of `size`, upright, its pixels made again: whole chunks.
function wordsOf(b, chunks, size) {
  const parts = [];
  for (const chunk of chunks) {
    if (!KEPT_WORDS.has(chunk.id)) continue;
    const data = b.subarray(chunk.data, chunk.data + chunk.size);
    if (chunk.id === "iTXt" && ascii(data, 0, "XML:com.adobe.xmp\0")) {
      if (!xmpPictured(data)) parts.push(pngChunk("iTXt", xmpOriented(data, 1)));
    } else parts.push(b.subarray(chunk.start, chunk.end));
  }
  const exif = chunks.find((chunk) => chunk.id === "eXIf");
  const tiff = exif && exifRemade(b.subarray(exif.data, exif.data + exif.size), size);
  if (tiff) parts.push(pngChunk("eXIf", tiff));
  return parts;
}
/** The PNG `encoded` (the browser's, upright, in sRGB) with the EXIF and the words of PNG `original`, as jpegWithMeta; `encoded` as it is where either does not read. */
export function pngWithMeta(encoded, original, size) {
  const b = asBytes(original);
  const e = asBytes(encoded);
  const [from, to] = [pngChunks(b), pngChunks(e)];
  if (!from || !to || to[0]?.id !== "IHDR") return e;
  return joined([e.subarray(0, to[0].end), ...wordsOf(b, from, size), e.subarray(to[0].end)]);
}

/**
 * The PNG `bytes` with the part `crop` ({ x, y, width, height } of the picture as it is shown: as its EXIF turns it; none: all of it)
 * turned `turns` quarters clockwise, every sample as it was: its depth, its palette, its clear pixels, its color profile, its density
 * (its two ways changed over with the picture's), its words, its EXIF (upright now). Resolves to the new file's bytes; null for one this
 * does not do (no PNG, more than one frame, one past `most`, one that does not read, a part out of it).
 * `pause()`: awaited now and then as it works (the page goes on drawing meanwhile). `upright`: whether it is shown as its EXIF turns it
 * (not every browser does so for a PNG); false: `crop` is of the picture as it stands in the file.
 * @param {Uint8Array} bytes @param {{ turns?: number, crop?: { x: number, y: number, width: number, height: number } | null }} [edit]
 * @param {{ pause?: (() => unknown) | null, most?: number, upright?: boolean }} [options] @returns {Promise<Uint8Array<ArrayBuffer> | null>}
 */
export async function pngEdited(bytes, { turns = 0, crop = null } = {}, { pause = null, most = PNG_MOST, upright = true } = {}) {
  const b = asBytes(bytes);
  const chunks = pngChunks(b);
  if (!chunks || chunks[0]?.id !== "IHDR" || chunks[0].size !== 13 || chunks.some((chunk) => chunk.id === "acTL" || chunk.id === "CgBI")) return null;
  const head = chunks[0].data;
  const [width, height, depth, color, interlaced] = [u32be(b, head), u32be(b, head + 4), b[head + 8], b[head + 9], b[head + 12]];
  const channels = CHANNELS[color];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth) || b[head + 10] !== 0 || b[head + 11] !== 0 || interlaced > 1 || !width || !height) return null;
  if ((color === 3 && depth === 16) || ((color === 2 || color === 4 || color === 6) && depth < 8)) return null;
  // How it is shown: mirrored or not, then turned; the edit's own quarters on top of those.
  const exif = upright && chunks.find((chunk) => chunk.id === "eXIf");
  const [mirrored, first] = SHOWN_BY[exif ? exifOrientation(b.subarray(exif.data, exif.data + exif.size)) : 1];
  const small = depth < 8;
  const bpp = small ? 1 : (channels * depth) / 8; // a pixel's bytes as they are moved: samples under 8 bits a byte each
  const bitsPerPixel = channels * depth;
  const rowBytes = (pixels) => Math.ceil((pixels * bitsPerPixel) / 8);
  if (width * height * bpp > most) return null;
  // The part as it stands in the file: turned back, mirrored back.
  const region = crop ? unturnedRect(crop, { width, height }, first) : { x: 0, y: 0, width, height };
  if (mirrored) region.x = width - region.x - region.width;
  if (![region.x, region.y, region.width, region.height].every(Number.isInteger) || region.x < 0 || region.y < 0 || region.width < 1 || region.height < 1 || region.x + region.width > width || region.y + region.height > height) return null;

  // Its samples: one pass, or the seven of an interlaced one.
  const passes = (interlaced ? ADAM7 : [[0, 0, 1, 1]])
    .map(([x, y, dx, dy]) => ({ x, y, dx, dy, across: Math.ceil((width - x) / dx), down: Math.ceil((height - y) / dy) }))
    .filter((pass) => pass.across > 0 && pass.down > 0);
  const total = passes.reduce((sum, pass) => sum + pass.down * (rowBytes(pass.across) + 1), 0);
  let inflated;
  try {
    inflated = await through(chunks.filter((chunk) => chunk.id === "IDAT").map((chunk) => b.subarray(chunk.data, chunk.data + chunk.size)), new DecompressionStream("deflate"));
  } catch {
    return null;
  }
  const raw = new Uint8Array(total);
  let got = 0;
  for (const part of inflated) {
    if (got >= total) break;
    const taken = part.subarray(0, total - got);
    raw.set(taken, got);
    got += taken.length;
  }
  inflated = null;
  if (got < total) return null;
  let at = 0;
  for (const pass of passes) {
    pass.row = rowBytes(pass.across);
    pass.at = at;
    if (!unfilter(raw, at, pass.down, pass.row, Math.max(1, bitsPerPixel >> 3))) return null;
    at += pass.down * (pass.row + 1);
    await pause?.();
  }
  // A pixel of the picture as it stands: where it is in `raw`, and how it is read there.
  const mask = (1 << depth) - 1;
  const put = (out, to, pass, line, column) => {
    if (small) {
      const bit = column * depth;
      out[to] = (raw[line + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask;
      return;
    }
    const from = line + column * bpp;
    for (let index = 0; index < bpp; index++) out[to + index] = raw[from + index];
  };
  const quarter = (((first + turns) % 4) + 4) % 4;
  const [outWidth, outHeight] = quarter % 2 ? [region.height, region.width] : [region.width, region.height];
  const pixels = new Uint8Array(outWidth * outHeight * bpp);
  // Pixel (u, v) of the part (mirrored: (w − 1 − u, v)), turned: a quarter puts it at (h − 1 − v, u), a half at (w − 1 − u, h − 1 − v), three at (v, w − 1 − u).
  const turnedTo = quarter === 0 ? (u, v) => v * outWidth + u
    : quarter === 1 ? (u, v) => u * outWidth + (region.height - 1 - v)
    : quarter === 2 ? (u, v) => (region.height - 1 - v) * outWidth + (region.width - 1 - u)
    : (u, v) => (region.width - 1 - u) * outWidth + v;
  const placeOf = mirrored ? (u, v) => turnedTo(region.width - 1 - u, v) : turnedTo;
  let worked = 0;
  for (const pass of passes) {
    for (let row = 0; row < pass.down; row++) {
      const v = pass.y + row * pass.dy - region.y;
      if (v < 0 || v >= region.height) continue;
      const line = pass.at + row * (pass.row + 1) + 1;
      const from = Math.max(0, Math.ceil((region.x - pass.x) / pass.dx));
      const last = Math.min(pass.across - 1, Math.floor((region.x + region.width - 1 - pass.x) / pass.dx));
      if (quarter === 0 && !mirrored && !small && pass.dx === 1) {
        if (last >= from) pixels.set(raw.subarray(line + from * bpp, line + (last + 1) * bpp), placeOf(pass.x + from - region.x, v) * bpp);
      } else {
        for (let column = from; column <= last; column++) put(pixels, placeOf(pass.x + column * pass.dx - region.x, v) * bpp, pass, line, column);
      }
      worked += last - from + 1;
      if (worked > 2_000_000) { worked = 0; await pause?.(); }
    }
  }
  // Written: each row packed again where its samples are under a byte, filtered, in one stream.
  const outRow = rowBytes(outWidth);
  const lines = small ? new Uint8Array(outRow * outHeight) : pixels;
  if (small) {
    for (let y = 0; y < outHeight; y++) {
      for (let x = 0; x < outWidth; x++) {
        const bit = x * depth;
        lines[y * outRow + (bit >> 3)] |= pixels[y * outWidth + x] << (8 - depth - (bit & 7));
      }
    }
  }
  const batch = Math.max(1, Math.floor((1 << 20) / (outRow + 1)));
  const deflated = await through((async function* () {
    for (let y = 0; y < outHeight; y += batch) {
      const count = Math.min(batch, outHeight - y);
      const part = new Uint8Array(count * (outRow + 1));
      for (let index = 0; index < count; index++) {
        const line = (y + index) * outRow;
        filtered(part, index * (outRow + 1), lines, line, y + index > 0 ? line - outRow : -1, outRow, Math.max(1, bitsPerPixel >> 3), color === 3 || small);
      }
      await pause?.();
      yield part;
    }
  })(), new CompressionStream("deflate"));

  const ihdr = new Uint8Array(b.subarray(head, head + 13));
  new DataView(ihdr.buffer).setUint32(0, outWidth);
  new DataView(ihdr.buffer).setUint32(4, outHeight);
  ihdr[12] = 0;
  const parts = [PNG_HEAD, pngChunk("IHDR", ihdr)];
  const whole = (chunk) => b.subarray(chunk.start, chunk.end);
  const of = (id) => chunks.filter((chunk) => chunk.id === id);
  for (const chunk of chunks) if (KEPT_BEFORE.has(chunk.id)) parts.push(whole(chunk));
  for (const id of ["PLTE", "tRNS", "bKGD"]) for (const chunk of of(id).slice(0, 1)) parts.push(whole(chunk));
  const density = of("pHYs")[0];
  if (density?.size === 9) {
    const data = new Uint8Array(b.subarray(density.data, density.data + 9));
    if (quarter % 2) data.set([...b.subarray(density.data + 4, density.data + 8), ...b.subarray(density.data, density.data + 4)]);
    parts.push(pngChunk("pHYs", data));
  }
  parts.push(...wordsOf(b, chunks, { width: outWidth, height: outHeight }));
  for (const part of deflated) parts.push(pngChunk("IDAT", part));
  parts.push(pngChunk("IEND", new Uint8Array(0)));
  return joined(parts);
}

// ---------- what a file is ----------
/**
 * What the picture `bytes` is by its own bytes: { format ("png", "jpeg", "webp": the three written back; null for anything else),
 * animated (more than one frame), orientation (its EXIF's, 1 to 8), whole (its parts all there to its last one: a file cut short,
 * or one whose parts do not add up, is not) }.
 */
export function pictureKind(bytes) {
  const b = asBytes(bytes);
  const none = { format: null, animated: false, orientation: 1, whole: false };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    const found = jpegParts(b);
    const exif = found?.segments.find((segment) => isExif(segment, b));
    // Its end: the last EOI (a phone writes a film, a second picture after the first one's).
    let end = b.length - 2;
    while (found && end > found.scan && !(b[end] === 0xff && b[end + 1] === 0xd9)) end -= 1;
    return { format: "jpeg", animated: false, orientation: exif ? exifOrientation(b.subarray(exif.data + EXIF_HEAD.length, exif.end)) : 1, whole: Boolean(found && found.segments.some((segment) => isSof(segment.marker)) && end > found.scan) };
  }
  if (PNG_HEAD.every((byte, at) => b[at] === byte)) {
    const chunks = pngChunks(b);
    const exif = chunks?.find((chunk) => chunk.id === "eXIf");
    const sound = Boolean(chunks) && chunks[0].id === "IHDR" && chunks.some((chunk) => chunk.id === "IDAT") && chunks.every((chunk) => crc32(b.subarray(chunk.start + 4, chunk.data + chunk.size)) === u32be(b, chunk.data + chunk.size));
    return { format: "png", animated: Boolean(chunks?.some((chunk) => chunk.id === "acTL")), orientation: exif ? exifOrientation(b.subarray(exif.data, exif.data + exif.size)) : 1, whole: sound };
  }
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) {
    const chunks = webpChunks(b);
    const exif = chunks?.find((chunk) => chunk.id === "EXIF");
    const tiff = exif && b.subarray(exif.data + (ascii(b, exif.data, "Exif\0\0") ? 6 : 0), exif.data + exif.size);
    const animated = Boolean(chunks?.some((chunk) => chunk.id === "ANIM" || chunk.id === "ANMF" || (chunk.id === "VP8X" && b[chunk.data] & 2)));
    return { format: "webp", animated, orientation: tiff ? exifOrientation(tiff) : 1, whole: Boolean(chunks?.some((chunk) => ["VP8 ", "VP8L", "ANMF"].includes(chunk.id))) && 8 + u32le(b, 4) <= b.length };
  }
  return none;
}
