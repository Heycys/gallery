// The byte builders of the media corpus (tests/fixtures/media/README.md): pictures, PDFs and sounds made here, in plain
// JavaScript and zlib, with no tool and no browser, so that the same bytes come out on every machine (the committed
// samples made by them are checked byte for byte by tests/unit/media-fixtures.mjs). What needs ffmpeg or Chrome is
// made by make.mjs; what a test wants big and never in git (a PDF of a few hundred pages, a long WAV, a PNG over the
// byte limit) is made by writeBigPdf, wavOf and pngPadded below, exported for the tests that want them.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";

export const MiB = 1024 * 1024;

/** A seeded generator of numbers in [0, 1) (the same in every run and on every machine). */
export function rngOf(seed = 1) {
  let state = (seed >>> 0) || 1;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const u16 = (value) => { const bytes = Buffer.alloc(2); bytes.writeUInt16LE(value); return bytes; };
const u32 = (value) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes; };

// ---------- PNG ----------

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** One PNG chunk: its length, type, data and the CRC of the type and data. */
export function pngChunk(type, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** The IHDR chunk of an 8-bit image: `colorType` 6 is RGBA, 2 RGB, 0 gray. */
export function pngHeader(width, height, colorType = 6) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8; // bit depth
  data[9] = colorType;
  return pngChunk("IHDR", data);
}

/** A PNG of `rgba` (width * height * 4 bytes), its rows unfiltered, one IDAT. */
export function pngOf(width, height, rgba) {
  const rows = [];
  for (let row = 0; row < height; row++) rows.push(Buffer.from([0]), rgba.subarray(row * width * 4, (row + 1) * width * 4));
  return Buffer.concat([PNG_SIGNATURE, pngHeader(width, height), pngChunk("IDAT", zlib.deflateSync(Buffer.concat(rows), { level: 9 })), pngChunk("IEND")]);
}

/**
 * A picture with an alpha channel that is plain to see: a diagonal color ramp, fully clear in the four corners, half clear
 * across the right third (what a checkerboard behind the picture shows, and a white or a black one does not).
 */
export function alphaPixels(width, height) {
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const corner = Math.hypot(Math.min(x, width - 1 - x), Math.min(y, height - 1 - y)) < Math.min(width, height) / 6;
      rgba[at] = Math.round((255 * x) / (width - 1));
      rgba[at + 1] = Math.round((255 * y) / (height - 1));
      rgba[at + 2] = 160;
      rgba[at + 3] = corner ? 0 : x > (width * 2) / 3 ? 128 : 255;
    }
  }
  return rgba;
}

/** A PNG whose header says `width` by `height` and whose pixels are `kept` bytes of zeros: the file stays small, the picture it names is not. */
export function pngBomb(width = 50000, height = 50000, kept = 4 * MiB) {
  return Buffer.concat([PNG_SIGNATURE, pngHeader(width, height), pngChunk("IDAT", zlib.deflateSync(Buffer.alloc(kept), { level: 9 })), pngChunk("IEND")]);
}

/** A small valid PNG (`width` by `height`, one color) padded with an ancillary text chunk to `bytes` bytes: a file past a byte limit that is no pixel limit's concern. */
export function pngPadded(bytes, width = 8, height = 8) {
  const rgba = Buffer.alloc(width * height * 4, 0xc0);
  const base = pngOf(width, height, rgba);
  const iend = base.length - 12;
  const room = bytes - base.length - 12 - "Comment\0".length;
  if (room < 0) return base;
  return Buffer.concat([base.subarray(0, iend), pngChunk("tEXt", Buffer.concat([Buffer.from("Comment\0", "latin1"), Buffer.alloc(room, 0x20)])), base.subarray(iend)]);
}

// ---------- BMP, ICO ----------

/** A 24-bit uncompressed BMP, bottom-up, each row padded to four bytes (a width that is not a multiple of four shows it). */
export function bmpOf(width, height, pixel) {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const image = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const at = (height - 1 - y) * stride + x * 3;
      image[at] = b;
      image[at + 1] = g;
      image[at + 2] = r;
    }
  }
  const header = Buffer.alloc(54);
  header.write("BM", 0, "latin1");
  header.writeUInt32LE(54 + image.length, 2);
  header.writeUInt32LE(54, 10); // where the pixels start
  header.writeUInt32LE(40, 14); // BITMAPINFOHEADER
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(image.length, 34);
  header.writeInt32LE(2835, 38);
  header.writeInt32LE(2835, 42);
  return Buffer.concat([header, image]);
}

// An ICO entry's picture as a device-independent bitmap (what a small icon is: BGRA rows bottom-up, the header's height
// doubled for the AND mask that follows, all clear here because the alpha says it).
function icoBitmap(size, pixel) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const image = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y, size);
      const at = ((size - 1 - y) * size + x) * 4;
      image.set([b, g, r, a], at);
    }
  }
  return Buffer.concat([header, image, Buffer.alloc(Math.ceil(size / 32) * 4 * size)]);
}

/**
 * An .ico of three pictures: 16 and 32 pixels as bitmaps, 256 as a PNG (its size byte 0, which says 256), the largest in the middle
 * of the directory on purpose: the biggest is neither the first nor the last the directory lists.
 */
export function icoOf() {
  const ring = (x, y, size) => {
    const inside = Math.hypot(x - (size - 1) / 2, y - (size - 1) / 2) < size * 0.45;
    return inside ? [40, 120, 220, 255] : [0, 0, 0, 0];
  };
  const pictures = [
    { size: 16, bytes: icoBitmap(16, ring) },
    { size: 256, bytes: pngOf(256, 256, Buffer.from(Array.from({ length: 256 * 256 }, (_, at) => ring(at % 256, Math.floor(at / 256), 256)).flat())) },
    { size: 32, bytes: icoBitmap(32, ring) },
  ];
  const directory = Buffer.alloc(6 + pictures.length * 16);
  directory.writeUInt16LE(1, 2); // type: icon
  directory.writeUInt16LE(pictures.length, 4);
  let offset = directory.length;
  pictures.forEach(({ size, bytes }, at) => {
    const entry = 6 + at * 16;
    directory[entry] = size === 256 ? 0 : size;
    directory[entry + 1] = size === 256 ? 0 : size;
    directory.writeUInt16LE(1, entry + 4); // planes
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(bytes.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += bytes.length;
  });
  return Buffer.concat([directory, ...pictures.map(({ bytes }) => bytes)]);
}

// ---------- JPEG ----------

/** `jpeg` with an Exif block that says its orientation is `orientation` (6: turned a quarter, so it shows as tall as it is wide), put after the JFIF header if it has one. */
export function jpegWithOrientation(jpeg, orientation = 6) {
  const tiff = Buffer.concat([
    Buffer.from("MM\0*", "latin1"), Buffer.from([0, 0, 0, 8]), // big-endian, the first directory at 8
    Buffer.from([0, 1]), // one entry
    Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0]), // Orientation, SHORT, 1 value
    Buffer.from([0, 0, 0, 0]), // no next directory
  ]);
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([(payload.length + 2) >> 8, (payload.length + 2) & 255]), payload]);
  let at = 2; // after SOI
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 4 + jpeg.readUInt16BE(4);
  return Buffer.concat([jpeg.subarray(0, at), segment, jpeg.subarray(at)]);
}

// ---------- WAV ----------

/** A mono 16-bit PCM WAV of `seconds` of a sine of `hz` at `rate` samples a second (a tenth of a second faded in and out so that it does not click). */
export function wavOf({ seconds = 2, rate = 16000, hz = 440 } = {}) {
  const count = Math.round(seconds * rate);
  const data = Buffer.alloc(count * 2);
  const fade = rate / 10;
  for (let at = 0; at < count; at++) {
    const edge = Math.min(1, at / fade, (count - 1 - at) / fade);
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * at) / rate) * 0.5 * edge * 32767), at * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8, "latin1");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "latin1");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// ---------- PDF ----------

/** A stream object's body: its dictionary (without /Length) and its bytes. */
export const pdfStream = (dictionary, data) => Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]);

/**
 * A PDF of `objects` (the bodies of objects 1, 2, 3 …; a string or bytes), a classic cross-reference table and a trailer
 * naming object 1 as the Catalog. `header` is the first line (a PDF that keeps to ASCII has no second line of high bytes after
 * it), `trailer` what goes in the trailer besides /Size and /Root, `bodies` a function from an object's number and its body to
 * the bytes that are written for it (the encrypted one's encryption).
 */
export function pdfOf(objects, { header = "%PDF-1.4\n", trailer = "", bodies = (_number, body) => body } = {}) {
  const parts = [Buffer.from(header, "latin1")];
  let size = parts[0].length;
  const offsets = [];
  objects.forEach((object, at) => {
    offsets.push(size);
    const body = bodies(at + 1, Buffer.isBuffer(object) ? object : Buffer.from(object, "latin1"));
    const piece = Buffer.concat([Buffer.from(`${at + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]);
    parts.push(piece);
    size += piece.length;
  });
  const table = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)].join("");
  parts.push(Buffer.from(`${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer}>>\nstartxref\n${size}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}

/**
 * A one-page PDF of a line of Helvetica, and nothing but ASCII in the file: the shape a text sniff takes for a text file.
 * `width` and `height` are its page's in points (a timeline on one long page, an icon of 24 pt), the line kept on it.
 */
export function asciiPdf(text = "Hello from the media corpus", { width = 300, height = 100 } = {}) {
  const content = `BT /F1 ${Math.min(18, Math.floor(height / 3))} Tf ${Math.min(20, Math.floor(width / 10))} ${Math.min(50, Math.floor(height / 2))} Td (${text}) Tj ET`;
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]);
}

/** A one-page PDF that is nothing but a picture (a gray page of "text" lines, no text in it): what a scan is. */
export function scannedPdf() {
  const width = 150;
  const height = 210;
  const random = rngOf(7);
  const pixels = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    const line = y > 20 && y < height - 20 && y % 12 < 6;
    const lineEnd = 40 + ((y * 37) % 90);
    for (let x = 0; x < width; x++) {
      const ink = line && x > 14 && x < lineEnd && random() < 0.8;
      pixels[y * width + x] = Math.min(255, Math.round((ink ? 40 : 238) + random() * 12));
    }
  }
  const image = zlib.deflateSync(pixels, { level: 9 });
  const content = Buffer.from("q 300 0 0 420 0 0 cm /Im1 Do Q", "latin1");
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 420] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>",
    pdfStream("", content),
    pdfStream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, image),
  ], { header: "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n" });
}

/**
 * A PDF of `pages` pages, each a line of Helvetica ("Page n of pages") and, to make the file as big as `bytes`, a stream of
 * filler no compressor shrinks, written to `file` a page at a time (a few hundred megabytes need no more memory than one page).
 * Made by a test that wants a PDF past the size the reader fetches whole (16 MiB), or past 512 MiB; the same bytes for the same
 * arguments.
 */
export async function writeBigPdf(file, { pages = 300, bytes = 20 * MiB } = {}) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const handle = await fs.open(file, "w");
  const offsets = [];
  let size = 0;
  const put = async (piece) => { const buffer = Buffer.isBuffer(piece) ? piece : Buffer.from(piece, "latin1"); await handle.write(buffer); size += buffer.length; };
  try {
    const fillerEach = Math.max(0, Math.floor((bytes - pages * 400) / pages));
    // objects: 1 catalog, 2 pages, then per page: the page, its text, its filler, 5 + 3n; the font is the last
    const font = 3 + pages * 3;
    const kids = Array.from({ length: pages }, (_, page) => `${3 + page * 3} 0 R`).join(" ");
    const header = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
    await put(header);
    const object = async (number, body) => { offsets[number] = size; await put(`${number} 0 obj\n`); await put(body); await put("\nendobj\n"); };
    await object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    await object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
    const random = rngOf(11);
    for (let page = 0; page < pages; page++) {
      const first = 3 + page * 3;
      const text = `BT /F1 24 Tf 40 700 Td (Page ${page + 1} of ${pages}) Tj ET`;
      await object(first, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${first + 1} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> /GalleryFiller ${first + 2} 0 R >>`);
      await object(first + 1, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
      const filler = Buffer.alloc(fillerEach);
      for (let at = 0; at + 4 <= filler.length; at += 4) filler.writeUInt32LE((random() * 4294967296) >>> 0, at);
      offsets[first + 2] = size;
      await put(`${first + 2} 0 obj\n`);
      await put(`<< /Length ${filler.length} >>\nstream\n`);
      await put(filler);
      await put("\nendstream\nendobj\n");
    }
    await object(font, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    const count = font + 1;
    const table = `xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, at) => `${String(offsets[at + 1]).padStart(10, "0")} 00000 n \n`).join("")}`;
    const start = size;
    await put(`${table}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  } finally {
    await handle.close();
  }
  return { file, size, pages };
}

// ---------- an encrypted PDF (the standard security handler, revision 2: RC4, a 40-bit key) ----------

const PADDING = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");
const md5 = (...parts) => createHash("md5").update(Buffer.concat(parts)).digest();

/** RC4 (what revision 2 encrypts with; OpenSSL 3 no longer offers it by default, so it is written here). */
export function rc4(key, data) {
  const state = Uint8Array.from({ length: 256 }, (_, at) => at);
  for (let at = 0, j = 0; at < 256; at++) {
    j = (j + state[at] + key[at % key.length]) & 255;
    [state[at], state[j]] = [state[j], state[at]];
  }
  const out = Buffer.alloc(data.length);
  for (let at = 0, i = 0, j = 0; at < data.length; at++) {
    i = (i + 1) & 255;
    j = (j + state[i]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
    out[at] = data[at] ^ state[(state[i] + state[j]) & 255];
  }
  return out;
}

const padded = (password) => Buffer.concat([Buffer.from(password, "latin1"), PADDING]).subarray(0, 32);

/**
 * A one-page PDF whose content stream is encrypted by the standard security handler, revision 2 (PDF 1.7, 7.6.3: algorithms 1, 2,
 * 3 and 4; a 40-bit key, no permissions withheld), that opens with `userPassword` and, without a password, does not open. The id
 * is fixed, so the same arguments make the same bytes.
 */
export function encryptedPdf({ userPassword = "gallery", ownerPassword = "owner-gallery", text = "A page behind a password" } = {}) {
  const id = md5(Buffer.from("gallery media corpus", "latin1"));
  const owner = rc4(md5(padded(ownerPassword)).subarray(0, 5), padded(userPassword));
  const permissions = -4;
  const key = md5(padded(userPassword), owner, u32(permissions >>> 0), id).subarray(0, 5);
  const user = rc4(key, PADDING);
  const objectKey = (number) => md5(key, Buffer.from([number & 255, (number >> 8) & 255, (number >> 16) & 255, 0, 0])).subarray(0, 10);
  const content = `BT /F1 18 Tf 20 50 Td (${text}) Tj ET`;
  const encryptedObjects = new Set([4]);
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    Buffer.concat([Buffer.from(content, "latin1")]),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Filter /Standard /V 1 /R 2 /O <${owner.toString("hex")}> /U <${user.toString("hex")}> /P ${permissions} >>`,
  ], {
    header: "%PDF-1.3\n%\xe2\xe3\xcf\xd3\n",
    trailer: `/Encrypt 6 0 R /ID [<${id.toString("hex")}> <${id.toString("hex")}>] `,
    bodies: (number, body) => (encryptedObjects.has(number) ? pdfStream("", rc4(objectKey(number), body)) : body),
  });
}

/** A one-page PDF of Chinese in a font the file does not carry (STSong-Light of the Adobe-GB1 character set, UCS-2 codes), ASCII bytes only: pdf.js finds its text through its character maps (cmaps/), as it does for a Chinese PDF made by a scanner's software. */
export function cjkPdf(text = "图片音频视频") {
  const hex = [...text].map((char) => char.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")).join("");
  const content = `BT /F1 20 Tf 20 40 Td <${hex}> Tj ET`;
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light-UniGB-UCS2-H /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 >>",
  ]);
}
