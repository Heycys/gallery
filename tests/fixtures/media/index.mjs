// Usage: node tests/fixtures/media/index.mjs [--readme] [--list]
//
// The media corpus (M0 of the media viewers): the small pictures, PDFs, videos and sounds that the segments which show
// a file as it is (the type table and what reads a picture's size, the byte route, the picture, PDF and player views)
// hold themselves to. Each is here with the facts a test may rely on (its size in pixels, its pages, its codecs, what
// Chrome does with it) and one sentence of what it tests. README.md has the table, made from this list (`--readme`; a unit
// checks it). The bytes are made by make.mjs from nothing but this repository's own code, ffmpeg and Chrome: no one else's
// picture, page or recording is in them. The big files a test wants (a PDF of hundreds of pages, a long WAV, a PNG past the
// byte limit) are made by the test, from build.mjs, and never kept.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MEDIA_DIR = path.dirname(fileURLToPath(import.meta.url));
/** What all the samples together may weigh in git (bytes), and what one may. */
export const TOTAL_LIMIT = 1.5 * 1024 * 1024;
export const FILE_LIMIT = 160 * 1024;
/** The password of pdf/encrypted-r2.pdf. */
export const PASSWORD = "gallery";

/**
 * @typedef {object} Sample
 * @property {string} file        the path under tests/fixtures/media/ (always with "/")
 * @property {"image"|"pdf"|"video"|"audio"} kind
 * @property {string} format      png, jpeg, gif, webp, avif, bmp, ico, svg, pdf, mp4, webm, mov, mp3, wav, ogg, m4a, flac, html (a file that is not what its name says)
 * @property {readonly string[]} traits   what is awkward about it (TRAITS), for choosing samples
 * @property {object} facts       what a test may rely on: width and height (the pixels a reader of its header finds), pages, codecs, seconds, chrome ("plays", "audio-only" or "error": what Chrome does with it as a media element)
 * @property {string} note        one sentence: what it tests
 */
export const TRAITS = Object.freeze({
  alpha: "has an alpha channel",
  animated: "more than one frame",
  "exif-rotated": "an Exif orientation turns it when shown: the pixels stored are not the pixels seen",
  external: "names a resource outside the file (an address)",
  script: "holds a script",
  bomb: "a header that names far more pixels than the file holds",
  truncated: "cut short: the end of the file is missing",
  fake: "the bytes are not what the name says",
  ascii: "nothing but ASCII bytes (a text sniff takes it for text)",
  encrypted: "needs a password",
  "no-text": "no text layer (a scan)",
  outline: "has a table of contents",
  links: "has links (an address and a place in the document)",
  cjk: "Chinese text drawn by a font the file does not carry (pdf.js needs its character maps)",
  faststart: "the index of an MP4 or MOV is before the data (plays while it loads)",
  "moov-end": "the index of an MP4 or MOV is at the end (a player must read the end first)",
  "no-picture": "a video file whose picture the browser cannot decode (its sound plays)",
  "id3": "starts with an ID3 tag",
  "no-id3": "starts at the first audio frame",
});

const png = (file, width, height, facts, traits, note) => ({ file, kind: "image", format: "png", traits, facts: { width, height, ...facts }, note });

/** @type {readonly Sample[]} in the order they are made (a sample made from another comes after it). */
export const SAMPLES = Object.freeze([
  png("image/alpha.png", 96, 64, {}, ["alpha"], "A diagonal color ramp, clear in the four corners and half clear on the right third: what the checkerboard shows and a white or a black background hides."),
  { file: "image/photo.jpg", kind: "image", format: "jpeg", traits: [], facts: { width: 160, height: 120 }, note: "An ordinary JPEG with a JFIF header: size from its SOF, shown as stored." },
  { file: "image/photo-rotated.jpg", kind: "image", format: "jpeg", traits: ["exif-rotated"], facts: { width: 160, height: 120, orientation: 6, shown: { width: 120, height: 160 } }, note: "The same pixels with an Exif orientation of 6: stored 160 by 120, shown 120 by 160 (a size read from the header and the size on the screen differ)." },
  { file: "image/animated.gif", kind: "image", format: "gif", traits: ["animated"], facts: { width: 64, height: 48, frames: 4 }, note: "Four frames, looping: size from the logical screen; copy takes the first frame." },
  { file: "image/lossy.webp", kind: "image", format: "webp", traits: [], facts: { width: 160, height: 120, chunk: "VP8 " }, note: "A lossy WebP in the plain VP8 form: its size is in the frame header." },
  { file: "image/lossless.webp", kind: "image", format: "webp", traits: [], facts: { width: 160, height: 120, chunk: "VP8L" }, note: "A lossless WebP (VP8L): the size is packed in 14-bit fields." },
  { file: "image/alpha.webp", kind: "image", format: "webp", traits: ["alpha"], facts: { width: 96, height: 64, chunk: "VP8X" }, note: "A WebP with an alpha plane in the extended form (VP8X): the canvas size is in the VP8X chunk, minus one." },
  { file: "image/photo.avif", kind: "image", format: "avif", traits: [], facts: { width: 160, height: 120, box: "ispe" }, note: "An AVIF: the size is in the ispe box, inside meta, past an ftyp the other ISO files share." },
  { file: "image/plain.bmp", kind: "image", format: "bmp", traits: [], facts: { width: 41, height: 30 }, note: "A 24-bit BMP 41 pixels wide (a row is padded to four bytes), stored bottom-up." },
  { file: "image/icons.ico", kind: "image", format: "ico", traits: [], facts: { width: 256, height: 256, entries: [16, 256, 32] }, note: "Three pictures, the 256-pixel one (size byte 0) between the others: the size is the largest entry's, not the first's." },
  { file: "image/plain.svg", kind: "image", format: "svg", traits: [], facts: { width: 120, height: 80 }, note: "An SVG with a width, a height and a viewBox." },
  { file: "image/viewbox-only.svg", kind: "image", format: "svg", traits: [], facts: { width: 200, height: 100, shown: { width: 300, height: 150 } }, note: "An SVG with a viewBox and no width or height: a header reader says the viewBox's 200 by 100, Chrome shows it 300 by 150 (the default size of an object, the viewBox's proportion kept)." },
  { file: "image/external-image.svg", kind: "image", format: "svg", traits: ["external"], facts: { width: 120, height: 80 }, note: "An SVG whose <image> names an address on the web (an address that cannot be reached, example.invalid): an img element loads no outside resource, so none is asked." },
  { file: "image/script.svg", kind: "image", format: "svg", traits: ["script"], facts: { width: 120, height: 80 }, note: "An SVG with a script, an onload and a link: shown as a picture none of them runs." },
  { file: "image/bomb.png", kind: "image", format: "png", traits: ["bomb"], facts: { width: 50000, height: 50000, over: "pixels" }, note: "The header says 50000 by 50000 and the file is a few KB: refused from its header, never decoded." },
  { file: "image/truncated.png", kind: "image", format: "png", traits: ["truncated"], facts: { width: 96, height: 64, broken: true }, note: "A PNG cut at two thirds, no IEND: it reads its size and does not decode whole." },
  { file: "image/not-an-image.png", kind: "image", format: "html", traits: ["fake"], facts: { broken: true }, note: "An HTML page named .png: no PNG signature, so it is not a picture (and is never run as a page)." },

  { file: "pdf/outline-3pages.pdf", kind: "pdf", format: "pdf", traits: ["outline", "links"], facts: { pages: 3, outline: ["Chapter one", "Chapter two", "Chapter three"], subOutline: ["Section 1.1", "Section 2.1", "Section 3.1"], find: { needle: 3 }, links: ["https://example.com/"] }, note: "Printed by Chrome: three pages of text with a text layer, an outline two levels deep, an address link and a link to a place in it, and the word needle three times." },
  { file: "pdf/scanned.pdf", kind: "pdf", format: "pdf", traits: ["no-text"], facts: { pages: 1 }, note: "One page that is a picture and nothing else: no text layer, so no find and no selecting." },
  { file: "pdf/truncated.pdf", kind: "pdf", format: "pdf", traits: ["truncated"], facts: { broken: true }, note: "The outline PDF cut at three fifths: no cross-reference table, no trailer; the reader says it is damaged." },
  { file: "pdf/ascii-minimal.pdf", kind: "pdf", format: "pdf", traits: ["ascii"], facts: { pages: 1 }, note: "A hand-written one-page PDF of ASCII bytes only: a sniff for text says it is text, the type table must say it is a PDF." },
  { file: "pdf/encrypted-r2.pdf", kind: "pdf", format: "pdf", traits: ["encrypted"], facts: { pages: 1, password: "gallery" }, note: "Standard security handler, revision 2 (RC4, 40 bits): asks for a password, opens with gallery, says so when it is wrong." },
  { file: "pdf/cjk-nonembedded.pdf", kind: "pdf", format: "pdf", traits: ["ascii", "cjk"], facts: { pages: 1, text: "图片音频视频" }, note: "Chinese in a font the file does not carry (STSong-Light, the GB1 character set, UCS-2 codes): the text is read only through pdf.js's character maps." },

  { file: "video/h264-aac-faststart.mp4", kind: "video", format: "mp4", traits: ["faststart"], facts: { container: "mp4", video: "h264", audio: "aac", width: 320, height: 240, seconds: 3, chrome: "plays" }, note: "H.264 and AAC, the index first: plays while it loads, any seek is one range request." },
  { file: "video/h264-aac-moov-end.mp4", kind: "video", format: "mp4", traits: ["moov-end"], facts: { container: "mp4", video: "h264", audio: "aac", width: 320, height: 240, seconds: 3, chrome: "plays" }, note: "The same, the index last: the browser must read the end of the file first (a range request) before it can play." },
  { file: "video/vp9-opus.webm", kind: "video", format: "webm", traits: [], facts: { container: "webm", video: "vp9", audio: "opus", width: 320, height: 240, seconds: 3, chrome: "plays" }, note: "VP9 and Opus in WebM: no ISO box, an EBML header." },
  { file: "video/h264-aac.mov", kind: "video", format: "mov", traits: ["faststart"], facts: { container: "mov", video: "h264", audio: "aac", width: 320, height: 240, seconds: 3, chrome: "plays" }, note: "H.264 and AAC in a QuickTime container: ftyp says qt, Chrome plays it." },
  { file: "video/mpeg4-aac.mp4", kind: "video", format: "mp4", traits: ["no-picture"], facts: { container: "mp4", video: "mpeg4", audio: "aac", width: 320, height: 240, seconds: 3, chrome: "audio-only" }, note: "MPEG-4 Part 2 for the picture (Chrome has no decoder) and AAC for the sound: the sound plays, videoWidth stays 0, the player must say there is no picture." },
  { file: "video/truncated.mp4", kind: "video", format: "mp4", traits: ["truncated", "moov-end"], facts: { container: "mp4", broken: true, chrome: "error" }, note: "The moov-at-the-end file cut at three fifths: the index is gone, nothing can be played (the error the browser raises is the same as for a codec it lacks)." },

  { file: "audio/tone.mp3", kind: "audio", format: "mp3", traits: ["id3"], facts: { audio: "mp3", seconds: 2, chrome: "plays" }, note: "MP3 with an ID3v2 tag in front: recognised by ID3." },
  { file: "audio/tone-no-id3.mp3", kind: "audio", format: "mp3", traits: ["no-id3"], facts: { audio: "mp3", seconds: 2, chrome: "plays" }, note: "MP3 that starts at the first frame: recognised by the frame sync, 0xFF 0xE0 and up." },
  { file: "audio/tone.wav", kind: "audio", format: "wav", traits: [], facts: { audio: "pcm_s16le", seconds: 2, chrome: "plays" }, note: "PCM in a RIFF/WAVE, 16 kHz mono: plays, and seeks by byte offset." },
  { file: "audio/tone.ogg", kind: "audio", format: "ogg", traits: [], facts: { audio: "vorbis", seconds: 2, chrome: "plays" }, note: "Vorbis in Ogg: OggS." },
  { file: "audio/tone.m4a", kind: "audio", format: "m4a", traits: [], facts: { audio: "aac", seconds: 2, chrome: "plays" }, note: "AAC in an MP4 audio file: ftyp M4A, the same box layout as the videos." },
  { file: "audio/tone.flac", kind: "audio", format: "flac", traits: [], facts: { audio: "flac", seconds: 2, chrome: "plays" }, note: "FLAC: fLaC." },
]);

/** The absolute path of a sample (or of a file under the corpus). */
export const samplePath = (sample) => path.join(MEDIA_DIR, ...(typeof sample === "string" ? sample : sample.file).split("/"));
/** The committed bytes of a sample. */
export const readSample = (sample) => fs.readFileSync(samplePath(sample));
export const samplesOf = (kind) => SAMPLES.filter((sample) => sample.kind === kind);
export const samplesWith = (trait) => SAMPLES.filter((sample) => sample.traits.includes(trait));
export const sampleNamed = (file) => SAMPLES.find((sample) => sample.file === file) ?? null;

/** Copies the samples into `directory` (a test's folder), keeping their folders; returns the directory. */
export function materialize(directory, samples = SAMPLES) {
  for (const sample of samples) {
    const to = path.join(directory, ...sample.file.split("/"));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(samplePath(sample), to);
  }
  return directory;
}

// ---------- signatures ----------

const ascii = (bytes, from, to) => bytes.subarray(from, to).toString("latin1");
const isoBrand = (bytes) => (ascii(bytes, 4, 8) === "ftyp" ? ascii(bytes, 8, 12) : null);

/**
 * Whether `bytes` start the way a file of `format` does: the corpus's own check (a sniff of the head), written here to be
 * independent of whatever the product has: a unit that finds the committed samples are what they are called does not use
 * the code under test to say so.
 */
export function signatureOk(format, bytes) {
  switch (format) {
    case "png": return bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case "jpeg": return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "gif": return /^GIF8[79]a/.test(ascii(bytes, 0, 6));
    case "webp": return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP";
    case "avif": return /^avi[fs]$/.test(isoBrand(bytes) ?? "");
    case "bmp": return ascii(bytes, 0, 2) === "BM";
    case "ico": return bytes.readUInt16LE(0) === 0 && bytes.readUInt16LE(2) === 1 && bytes.readUInt16LE(4) > 0;
    case "svg": return /<svg[\s>]/.test(ascii(bytes, 0, 1024));
    case "pdf": return ascii(bytes, 0, 1024).includes("%PDF-");
    case "mp4": return /^(?:isom|iso2|mp41|mp42|avc1|M4V )/.test(isoBrand(bytes) ?? "");
    case "mov": return isoBrand(bytes) === "qt  ";
    case "m4a": return isoBrand(bytes) === "M4A ";
    case "webm": return bytes.readUInt32BE(0) === 0x1a45dfa3;
    case "ogg": return ascii(bytes, 0, 4) === "OggS";
    case "flac": return ascii(bytes, 0, 4) === "fLaC";
    case "wav": return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WAVE";
    case "mp3": return ascii(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case "html": return /^\s*<!doctype html|^\s*<html/i.test(ascii(bytes, 0, 256));
    default: return false;
  }
}

// ---------- the README's table ----------

const START = "<!-- samples:start -->";
const END = "<!-- samples:end -->";
const factsLine = (sample) => {
  const f = sample.facts;
  const parts = [];
  if (f.width) parts.push(`${f.width}×${f.height}`);
  if (f.pages) parts.push(`${f.pages} page${f.pages === 1 ? "" : "s"}`);
  if (f.video) parts.push(`${f.video}${f.audio ? ` + ${f.audio}` : ""}, ${f.seconds} s`);
  else if (f.audio) parts.push(`${f.audio}, ${f.seconds} s`);
  if (f.chrome) parts.push(`Chrome: ${f.chrome}`);
  if (f.password) parts.push(`password ${f.password}`);
  return parts.join("; ") || "-";
};

/** The table of README.md: one row to a sample. */
export function readmeTable() {
  return [
    "| File | Kind | Facts | Traits | What it tests |",
    "| --- | --- | --- | --- | --- |",
    ...SAMPLES.map((sample) => `| \`${sample.file}\` | ${sample.kind} | ${factsLine(sample)} | ${sample.traits.join(", ") || "-"} | ${sample.note} |`),
  ].join("\n");
}

/** `text` (README.md) with the table between its two markers made again from the list. */
export function readmeWithTable(text) {
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  if (from === -1 || to === -1 || to < from) throw new Error(`README.md needs ${START} and ${END} around the table`);
  return `${text.slice(0, from + START.length)}\n${readmeTable()}\n${text.slice(to)}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const readme = path.join(MEDIA_DIR, "README.md");
  if (args.includes("--readme")) {
    fs.writeFileSync(readme, readmeWithTable(fs.readFileSync(readme, "utf8")));
    console.log("README.md's table written");
  } else {
    for (const sample of SAMPLES) console.log(`${sample.file}\t${factsLine(sample)}`);
  }
}
