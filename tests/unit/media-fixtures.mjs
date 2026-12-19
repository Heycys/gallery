import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { MiB, asciiPdf, bmpOf, cjkPdf, encryptedPdf, icoOf, jpegWithOrientation, pngBomb, pngOf, pngPadded, rc4, scannedPdf, wavOf, writeBigPdf } from "../fixtures/media/build.mjs";
import { checkAll, gifFrames, headerSize, icoSizes, isoBoxes, jpegOrientation, openPdf, pdfTexts } from "../fixtures/media/check.mjs";
import { FILE_LIMIT, MEDIA_DIR, SAMPLES, TOTAL_LIMIT, materialize, readSample, readmeWithTable, sampleNamed, samplesOf, samplesWith, signatureOk } from "../fixtures/media/index.mjs";
import { MAKERS, sumsOf } from "../fixtures/media/makers.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// The media corpus (tests/fixtures/media/README.md; M0 of the media viewers): the committed pictures, PDFs, videos and sounds are
// what they say they are, by code that is not the product's (a header reader, an ISO box reader, pdf.js, ffprobe when it is here);
// the ones that no tool makes are made again here and are the committed bytes; the big files a later test makes from build.mjs are
// right; and the checker is not a vacuous one (a sample damaged in a temporary copy of the folder is told, one by one).
// The browser's side of it (what Chrome plays and shows) is `node tests/fixtures/media/make.mjs --check --browser`, run when the
// samples are made again, and its result is in the README.

// ---------- the committed samples ----------
// (no ffprobe here: it takes a second to start on some machines, and the bytes are pinned by SHA256SUMS: the codecs, sizes and lengths
// it reads were checked when the samples were made, `node tests/fixtures/media/make.mjs --check`; the boxes and headers are read here)
const NO_TOOLS = { ffmpeg: false, ffprobe: false, chrome: false };
assert.deepEqual(await checkAll({ tools: NO_TOOLS }), [], "every committed sample is what it says");
assert.equal(SAMPLES.length, 35);
assert.deepEqual(Object.keys(MAKERS), SAMPLES.map((sample) => sample.file), "a maker for every sample, in the list's order (a sample made from another comes after it)");
const total = SAMPLES.reduce((sum, sample) => sum + readSample(sample).length, 0);
assert.ok(total <= TOTAL_LIMIT && TOTAL_LIMIT <= 1.5 * MiB, `the samples weigh ${total}`);
assert.ok(SAMPLES.every((sample) => readSample(sample).length <= FILE_LIMIT));
for (const kind of ["image", "pdf", "video", "audio"]) assert.ok(samplesOf(kind).length >= 5, `${kind}: samples`);
assert.equal(samplesWith("encrypted").length, 1);
assert.equal(sampleNamed("pdf/ascii-minimal.pdf").kind, "pdf");
// what the plan asked for, each present by what it is
const formats = new Set(samplesOf("image").map((sample) => sample.format));
for (const format of ["png", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg"]) assert.ok(formats.has(format), `an image of ${format}`);
for (const trait of ["alpha", "animated", "external", "bomb", "truncated", "fake", "outline", "no-text", "encrypted", "ascii", "faststart", "moov-end", "no-picture", "exif-rotated"]) assert.ok(samplesWith(trait).length >= 1, `a sample that is ${trait}`);
assert.deepEqual(samplesOf("audio").map((sample) => sample.format).sort(), ["flac", "m4a", "mp3", "mp3", "ogg", "wav"]);
assert.deepEqual(samplesOf("video").map((sample) => sample.facts.container).sort(), ["mov", "mp4", "mp4", "mp4", "mp4", "webm"]);

// the ones no tool makes, and the ones cut or changed from another committed sample, are the committed bytes (the same code, the same bytes)
const temp = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-media-unit-")));
let again = 0;
for (const sample of SAMPLES) {
  const maker = MAKERS[sample.file];
  if (maker.tool !== "js" && maker.tool !== "derived") continue;
  assert.ok(Buffer.from(await maker.make({ dir: MEDIA_DIR, temp })).equals(readSample(sample)), `${sample.file}: made again, other bytes (node tests/fixtures/media/make.mjs --write)`);
  again += 1;
}
assert.equal(again, 18, "fourteen made by build.mjs alone, four cut or changed from another sample");
assert.equal(sumsOf(MEDIA_DIR), fs.readFileSync(path.join(MEDIA_DIR, "SHA256SUMS"), "utf8"));
const readme = fs.readFileSync(path.join(MEDIA_DIR, "README.md"), "utf8");
assert.equal(readme, readmeWithTable(readme), "README.md's table is the list's (node tests/fixtures/media/index.mjs --readme)");
assert.ok(SAMPLES.every((sample) => readme.includes(`\`${sample.file}\``)));

// ---------- the facts, said again where a tool gives them ----------
assert.deepEqual(headerSize("png", readSample(sampleNamed("image/bomb.png"))), { width: 50000, height: 50000 });
assert.ok(readSample(sampleNamed("image/bomb.png")).length < 8 * 1024, "the bomb is a few KB and its header names 2.5 billion pixels");
assert.deepEqual(headerSize("jpeg", readSample(sampleNamed("image/photo-rotated.jpg"))), { width: 160, height: 120 });
assert.equal(jpegOrientation(readSample(sampleNamed("image/photo-rotated.jpg"))), 6);
assert.equal(jpegOrientation(readSample(sampleNamed("image/photo.jpg"))), null);
assert.equal(gifFrames(readSample(sampleNamed("image/animated.gif"))), 4);
assert.deepEqual(icoSizes(readSample(sampleNamed("image/icons.ico"))), [16, 256, 32]);
assert.deepEqual(headerSize("webp", readSample(sampleNamed("image/alpha.webp"))), { width: 96, height: 64 });
assert.equal(readSample(sampleNamed("image/not-an-image.png")).toString().startsWith("<!doctype html>"), true);
assert.equal(signatureOk("png", readSample(sampleNamed("image/not-an-image.png"))), false, "a page named .png has no PNG signature");
assert.equal(signatureOk("html", readSample(sampleNamed("image/not-an-image.png"))), true);
// the two MP4s hold the same pictures and sounds, the index first in one and last in the other
const front = isoBoxes(readSample(sampleNamed("video/h264-aac-faststart.mp4"))).map((box) => box.type);
const back = isoBoxes(readSample(sampleNamed("video/h264-aac-moov-end.mp4"))).map((box) => box.type);
assert.deepEqual([front.indexOf("moov") < front.indexOf("mdat"), back.indexOf("moov") > back.indexOf("mdat")], [true, true]);
assert.deepEqual(isoBoxes(readSample(sampleNamed("video/truncated.mp4"))).map((box) => box.type).includes("moov"), false, "the truncated MP4 lost its index");
// a PDF of ASCII bytes alone is text to a sniff; the scan has no text; the encrypted asks; the CJK one needs the character maps
const ascii = readSample(sampleNamed("pdf/ascii-minimal.pdf"));
assert.ok(ascii.every((byte) => byte > 0 && byte < 0x80) && ascii.toString("latin1").startsWith("%PDF-1.4\n1 0 obj"), "no binary-marker line after the header");
assert.deepEqual(await pdfTexts(await openPdf(ascii)), ["Hello from the media corpus"]);
await assert.rejects(openPdf(readSample(sampleNamed("pdf/encrypted-r2.pdf"))), { name: "PasswordException", code: 1 });
await assert.rejects(openPdf(readSample(sampleNamed("pdf/encrypted-r2.pdf")), "wrong"), { name: "PasswordException", code: 2 });
assert.deepEqual(await pdfTexts(await openPdf(readSample(sampleNamed("pdf/encrypted-r2.pdf")), "gallery")), ["A page behind a password"]);
assert.deepEqual(await pdfTexts(await openPdf(readSample(sampleNamed("pdf/cjk-nonembedded.pdf")))), ["图片音频视频"]);
assert.deepEqual(await pdfTexts(await openPdf(readSample(sampleNamed("pdf/scanned.pdf")))), [""]);
await assert.rejects(openPdf(readSample(sampleNamed("pdf/truncated.pdf"))));

// ---------- the builders a test makes a big file with ----------
// RC4: the test vector everyone knows (key "Key", plaintext "Plaintext")
assert.equal(rc4(Buffer.from("Key"), Buffer.from("Plaintext")).toString("hex").toUpperCase(), "BBF316E8D940AF0AD3");
assert.ok(encryptedPdf().equals(encryptedPdf()) && !encryptedPdf().equals(encryptedPdf({ userPassword: "other" })), "the same arguments, the same bytes; another password, another file");
await assert.rejects(openPdf(encryptedPdf({ userPassword: "other" }), "gallery"), { name: "PasswordException" });
assert.deepEqual(await pdfTexts(await openPdf(encryptedPdf({ userPassword: "other", text: "other words" }), "other")), ["other words"]);
// WAV: its header is its size, the seconds a test asks for
const wav = wavOf({ seconds: 3, rate: 8000 });
assert.equal(wav.length, 44 + 3 * 8000 * 2);
assert.equal(wav.readUInt32LE(4), wav.length - 8);
assert.equal(wav.readUInt32LE(40), 3 * 8000 * 2);
assert.ok(wav.equals(wavOf({ seconds: 3, rate: 8000 })));
assert.equal(wav.readInt16LE(44), 0, "faded in: the first sample is silence");
// PNG padded to the size a byte limit asks, and still a picture
const padded = pngPadded(200_000);
assert.equal(padded.length, 200_000);
assert.deepEqual(headerSize("png", padded), { width: 8, height: 8 });
assert.equal(padded.subarray(padded.length - 12).toString("latin1").includes("IEND"), true);
assert.equal(pngPadded(100).length < 200, true, "no room to pad: the plain PNG");
const bomb = pngBomb(40000, 30000, 8192);
assert.deepEqual(headerSize("png", bomb), { width: 40000, height: 30000 });
assert.ok(bomb.length < 400);
// a PNG, a BMP and an ICO read back
const rgba = Buffer.alloc(3 * 2 * 4, 255);
assert.deepEqual(headerSize("png", pngOf(3, 2, rgba)), { width: 3, height: 2 });
assert.deepEqual(headerSize("bmp", bmpOf(5, 4, () => [1, 2, 3])), { width: 5, height: 4 });
assert.equal(bmpOf(5, 4, () => [1, 2, 3]).length, 54 + 4 * 16, "a 5-pixel row (15 bytes) is padded to 16");
assert.deepEqual(icoSizes(icoOf()), [16, 256, 32]);
// a JPEG with an orientation put in and read back, a JFIF header kept in front of it
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
assert.equal(jpegOrientation(jpegWithOrientation(jpeg, 8)), 8);
assert.deepEqual([...jpegWithOrientation(jpeg, 8).subarray(0, 4)], [0xff, 0xd8, 0xff, 0xe0]);
// a PDF of hundreds of pages, written a page at a time: the page count, the last page's words, the size asked for, the same bytes again
const big = path.join(temp, "big.pdf");
const made = await writeBigPdf(big, { pages: 12, bytes: 600_000 });
assert.equal(made.pages, 12);
assert.ok(Math.abs(fs.statSync(big).size - 600_000) < 6000, `${fs.statSync(big).size} bytes for 600000`);
const pdf = await openPdf(fs.readFileSync(big));
assert.equal(pdf.numPages, 12);
assert.deepEqual((await (await pdf.getPage(12)).getTextContent()).items.map((item) => item.str), ["Page 12 of 12"]);
await pdf.loadingTask.destroy();
await writeBigPdf(path.join(temp, "big2.pdf"), { pages: 12, bytes: 600_000 });
assert.ok(fs.readFileSync(big).equals(fs.readFileSync(path.join(temp, "big2.pdf"))), "the same arguments, the same bytes");
// a stream of bytes of the size asked for, though the size is not a multiple of four
await writeBigPdf(path.join(temp, "odd.pdf"), { pages: 3, bytes: 100_003 });
assert.equal((await openPdf(fs.readFileSync(path.join(temp, "odd.pdf")))).numPages, 3);
assert.ok(zlib.crc32(fs.readFileSync(path.join(temp, "odd.pdf"))) !== 0);

// ---------- the checker is not a vacuous one ----------
// a copy of the folder with a sample damaged one at a time: each is told, by its own check (the hashes follow the damage, so that
// what they say is not what is heard), and one damaged with the hashes left, told by them
const copy = materialize(path.join(temp, "copy"));
for (const file of ["README.md", "SHA256SUMS"]) fs.copyFileSync(path.join(MEDIA_DIR, file), path.join(copy, file));
assert.deepEqual(await checkAll({ dir: copy, tools: NO_TOOLS }), [], "an unchanged copy is as intended");
let damaged = 0;
const damage = async (file, change, said, { sums = true } = {}) => {
  const target = path.join(copy, ...file.split("/"));
  const was = fs.readFileSync(target);
  const sumsFile = path.join(copy, "SHA256SUMS");
  const sumsWas = fs.readFileSync(sumsFile);
  fs.writeFileSync(target, change(Buffer.from(was)));
  if (sums) fs.writeFileSync(sumsFile, sumsOf(copy));
  try {
    const problems = (await checkAll({ dir: copy, only: [file], tools: NO_TOOLS })).filter((problem) => problem.startsWith(`${file}:`) || problem.startsWith("SHA256SUMS:"));
    assert.ok(problems.some((problem) => said.test(problem)), `${file}: damaged, not told as ${said} (${JSON.stringify(problems)})`);
    if (sums) assert.ok(!problems.some((problem) => problem.startsWith("SHA256SUMS:")), "the hashes follow the damage");
    damaged += 1;
  } finally {
    fs.writeFileSync(target, was);
    fs.writeFileSync(sumsFile, sumsWas);
  }
};
await damage("image/alpha.png", (bytes) => { bytes.writeUInt32BE(97, 16); return bytes; }, /header size/);
await damage("image/animated.gif", (bytes) => bytes.subarray(0, bytes.length - 400), /frames/);
await damage("image/icons.ico", (bytes) => { bytes[6] = 24; return bytes; }, /entries/);
await damage("image/photo-rotated.jpg", (bytes) => { bytes[bytes.indexOf(0x12, 20) + 8] = 3; return bytes; }, /Exif orientation 3/);
await damage("image/lossless.webp", (bytes) => { bytes.write("VP8 ", 12, "latin1"); return bytes; }, /first chunk/);
await damage("image/truncated.png", (bytes) => Buffer.concat([bytes, Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])]), /cut short/);
await damage("image/bomb.png", (bytes) => Buffer.concat([bytes, Buffer.alloc(20_000)]), /not small for a bomb/);
await damage("pdf/outline-3pages.pdf", (bytes) => Buffer.from(bytes.toString("latin1").replace("/Count 3", "/Count 2"), "latin1"), /2 pages, said 3/);
await damage("pdf/encrypted-r2.pdf", () => asciiPdf(), /opened with no password/);
await damage("pdf/scanned.pdf", () => asciiPdf(), /has text/);
await damage("pdf/ascii-minimal.pdf", (bytes) => Buffer.concat([bytes, Buffer.from([0xe2])]), /past ASCII/);
await damage("pdf/truncated.pdf", () => readSample(sampleNamed("pdf/outline-3pages.pdf")), /opened, and it is cut short/);
await damage("video/h264-aac-faststart.mp4", () => readSample(sampleNamed("video/h264-aac-moov-end.mp4")), /said moov first/);
await damage("video/h264-aac-moov-end.mp4", () => readSample(sampleNamed("video/h264-aac-faststart.mp4")), /said moov last/);
await damage("video/truncated.mp4", () => readSample(sampleNamed("video/h264-aac-moov-end.mp4")), /its moov is there/);
await damage("audio/tone.wav", (bytes) => bytes.subarray(1), /do not start/);
await damage("audio/tone-no-id3.mp3", (bytes) => bytes.subarray(0, bytes.length - 1), /SHA256SUMS/, { sums: false });
// a sample gone
fs.unlinkSync(path.join(copy, "audio", "tone.flac"));
assert.ok((await checkAll({ dir: copy, tools: NO_TOOLS })).some((problem) => problem.startsWith("audio/tone.flac: no file")));

console.log(`Media corpus: ${SAMPLES.length} samples (${(total / 1024).toFixed(0)} KB), ${again} made again, the builders, ${damaged} damaged copies told.`);
