// What makes each sample of the media corpus, and the functions that make them (README.md): make.mjs is the command that runs them,
// check.mjs and tests/unit/media-fixtures.mjs the ones that read them. build.mjs makes the bytes that need no tool (PNG, BMP, ICO, the
// hand-written PDFs, WAV); ffmpeg makes JPEG, GIF, WebP, AVIF, every video and the compressed sounds; Chrome prints the PDF with an
// outline. Each is made with fixed arguments, one thread and no tag that names a version or a time, so that a rerun makes the same bytes.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { alphaPixels, asciiPdf, bmpOf, cjkPdf, encryptedPdf, icoOf, jpegWithOrientation, pngBomb, pngOf, scannedPdf, wavOf } from "./build.mjs";
import { MEDIA_DIR, SAMPLES } from "./index.mjs";

const FFMPEG = process.env.FFMPEG || "ffmpeg";
const FFPROBE = process.env.FFPROBE || "ffprobe";
export const SUMS_FILE = path.join(MEDIA_DIR, "SHA256SUMS");

const toolAt = (command) => spawnSync(command, ["-version"], { encoding: "utf8", windowsHide: true }).status === 0;
const found = {};
/** Whether ffmpeg, ffprobe and (unless `browser` is false, which spares loading the product's browser module) a Chrome are here; asked once. */
export async function toolsHere({ browser = true } = {}) {
  found.ffmpeg ??= toolAt(FFMPEG);
  found.ffprobe ??= toolAt(FFPROBE);
  if (browser) found.chrome ??= Boolean((await import("../../../src/transfer/browser.mjs")).findBrowser());
  return { ffmpeg: found.ffmpeg, ffprobe: found.ffprobe, chrome: found.chrome ?? false };
}

// ---------- ffmpeg ----------

// What keeps a rerun's bytes the same: no tags of the writer's name and version or of a time, a muxer that picks no random
// serial number or id (bitexact), the encoders' own threads off.
const EXACT = ["-map_metadata", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact", "-flags:a", "+bitexact"];
const PICTURE = (size, rate, seconds) => ["-f", "lavfi", "-i", `testsrc2=size=${size}:rate=${rate}:duration=${seconds}`];
const SINE = (seconds) => ["-f", "lavfi", "-i", `sine=frequency=440:sample_rate=22050:duration=${seconds}`];
const H264 = ["-c:v", "libx264", "-preset", "veryslow", "-crf", "30", "-pix_fmt", "yuv420p", "-threads", "1", "-x264-params", "threads=1:bframes=0"];
const AAC = ["-c:a", "aac", "-b:a", "32k", "-ac", "1"];

/** ffmpeg's `args` (inputs and outputs written out) run in `ctx.temp`; the file `out` it made, as bytes. */
function ffmpeg(ctx, args, out) {
  const result = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...args, out], { cwd: ctx.temp, encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(`ffmpeg ${args.join(" ")}: ${result.stderr || result.error?.message}`);
  return fs.readFileSync(path.join(ctx.temp, out));
}
/** `file` of the corpus's folder being made, copied where ffmpeg can read it by its name. */
const staged = (ctx, file, as = path.basename(file)) => { fs.copyFileSync(path.join(ctx.dir, ...file.split("/")), path.join(ctx.temp, as)); return as; };

/** The WAV every compressed sound is made from, written where ffmpeg runs. */
const toneWav = (ctx) => { fs.writeFileSync(path.join(ctx.temp, "tone-source.wav"), wavOf({ seconds: 2, rate: 16000, hz: 440 })); return "tone-source.wav"; };

// ---------- Chrome ----------

const FONTS = createRequire(import.meta.url).resolve("katex/package.json").replace(/package\.json$/, "dist/fonts/");
const fontFace = (name, weight) => `@font-face{font-family:"Corpus";font-weight:${weight};src:url(data:font/woff2;base64,${fs.readFileSync(`${FONTS}${name}.woff2`).toString("base64")}) format("woff2")}`;
// Three chapters of a few lines: a heading each, a page each, an outline of the three and a section under each. The words are in
// an open-licensed font (the one the formulas of a document use), so that no one's font is embedded in a file of this repository.
const OUTLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Gallery media corpus</title><style>
${fontFace("KaTeX_Main-Regular", 400)}${fontFace("KaTeX_Main-Bold", 700)}
body{font-family:Corpus,serif;font-size:13pt;line-height:1.5;margin:0}
h1,h2{font-weight:700;margin:0 0 .4em} h1{font-size:22pt;break-before:page} h1:first-child{break-before:auto} h2{font-size:15pt;margin-top:1em}
p{margin:0 0 .8em}
</style></head><body>
<h1>Chapter one</h1><p>The quick brown fox jumps over the lazy dog. This first page holds one needle in this line, and a second needle in the next.</p>
<h2>Section 1.1</h2><p>A page of plain text, to be found, selected and copied. <a href="#three">Jump to chapter three</a>.</p>
<h1>Chapter two</h1><p>The second page. A link to <a href="https://example.com/">an address on the web</a> sits in this line.</p>
<h2>Section 2.1</h2><p>Nothing to find in this section.</p>
<h1 id="three">Chapter three</h1><p>The last page holds the third needle, at its end.</p>
<h2>Section 3.1</h2><p>The end.</p></body></html>`;

/** The outline PDF as Chrome prints it, its two dates (the only bytes that change from one print to the next) set to a fixed one of the same length. */
async function chromeOutlinePdf() {
  const { findBrowser, sandboxArguments } = await import("../../../src/transfer/browser.mjs");
  const puppeteer = createRequire(import.meta.url)("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--no-first-run", "--no-default-browser-check", "--lang=en-US", ...sandboxArguments()] });
  try {
    const page = await browser.newPage();
    await page.setContent(OUTLINE_HTML, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMediaType("print");
    const bytes = Buffer.from(await page.pdf({ width: "5in", height: "7in", margin: { top: "0.6in", right: "0.6in", bottom: "0.6in", left: "0.6in" }, printBackground: true, outline: true, tagged: true }));
    const fixed = bytes.toString("latin1").replace(/\/(CreationDate|ModDate) \(D:\d{14}[+\-Z][^)]*\)/g, (_all, key) => `/${key} (D:20260101000000+00'00')`);
    return Buffer.from(fixed, "latin1");
  } finally {
    await browser.close();
  }
}

// ---------- the samples ----------

const SVG = (attributes, inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"${attributes}>\n${inner}\n</svg>\n`);
const SHAPES = '  <rect width="120" height="80" fill="#e8f0fe"/>\n  <circle cx="40" cy="40" r="24" fill="#4285f4"/>\n  <rect x="70" y="24" width="32" height="32" fill="#ea4335"/>';
const cut = (bytes, part) => bytes.subarray(0, Math.floor(bytes.length * part));

/**
 * What makes each sample: `tool` is "js" (build.mjs alone), "derived" (a cut or a change of another sample's committed bytes),
 * "ffmpeg" or "chrome"; `make(ctx)` returns the bytes (ctx.dir is the folder being made, where the samples it comes from are).
 */
export const MAKERS = {
  "image/alpha.png": { tool: "js", make: () => pngOf(96, 64, alphaPixels(96, 64)) },
  "image/photo.jpg": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, [...PICTURE("160x120", 1, 1), "-frames:v", "1", "-q:v", "5", "-pix_fmt", "yuvj420p", ...EXACT], "photo.jpg") },
  "image/photo-rotated.jpg": { tool: "derived", make: (ctx) => jpegWithOrientation(fs.readFileSync(path.join(ctx.dir, "image", "photo.jpg")), 6) },
  "image/animated.gif": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, [...PICTURE("64x48", 4, 1), "-loop", "0", ...EXACT], "animated.gif") },
  "image/lossy.webp": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, ["-i", staged(ctx, "image/photo.jpg"), "-c:v", "libwebp", "-lossless", "0", "-q:v", "60", "-frames:v", "1", ...EXACT, "-f", "webp"], "lossy.webp") },
  "image/lossless.webp": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, ["-i", staged(ctx, "image/photo.jpg"), "-c:v", "libwebp", "-lossless", "1", "-frames:v", "1", ...EXACT, "-f", "webp"], "lossless.webp") },
  "image/alpha.webp": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, ["-i", staged(ctx, "image/alpha.png"), "-c:v", "libwebp", "-lossless", "0", "-q:v", "60", "-pix_fmt", "yuva420p", "-frames:v", "1", ...EXACT, "-f", "webp"], "alpha.webp") },
  "image/photo.avif": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, ["-i", staged(ctx, "image/photo.jpg"), "-c:v", "libaom-av1", "-still-picture", "1", "-crf", "40", "-cpu-used", "8", "-threads", "1", "-frames:v", "1", ...EXACT, "-f", "avif"], "photo.avif") },
  "image/plain.bmp": { tool: "js", make: () => bmpOf(41, 30, (x, y) => [Math.round((255 * x) / 40), Math.round((255 * y) / 29), (x + y) % 8 < 4 ? 200 : 60]) },
  "image/icons.ico": { tool: "js", make: () => icoOf() },
  "image/plain.svg": { tool: "js", make: () => SVG(' width="120" height="80" viewBox="0 0 120 80"', SHAPES) },
  "image/viewbox-only.svg": { tool: "js", make: () => SVG(' viewBox="0 0 200 100"', '  <rect width="200" height="100" fill="#fef7e0"/>\n  <path d="M20 80 L100 20 L180 80 Z" fill="#fbbc04"/>') },
  "image/external-image.svg": { tool: "js", make: () => SVG(' width="120" height="80" viewBox="0 0 120 80"', `  <style>@import url("http://example.invalid/outside.css");</style>\n${SHAPES}\n  <image href="http://example.invalid/pixel.png" x="4" y="4" width="40" height="40"/>`) },
  "image/script.svg": { tool: "js", make: () => SVG(' width="120" height="80" viewBox="0 0 120 80" onload="window.__ran = true"', `  <script>window.__ran = true; fetch("http://example.invalid/script-ran");</script>\n  <a href="http://example.invalid/clicked">\n${SHAPES}\n  </a>`) },
  "image/bomb.png": { tool: "js", make: () => pngBomb(50000, 50000) },
  "image/truncated.png": { tool: "derived", make: (ctx) => cut(fs.readFileSync(path.join(ctx.dir, "image", "alpha.png")), 2 / 3) },
  "image/not-an-image.png": { tool: "js", make: () => Buffer.from('<!doctype html>\n<html><head><title>not a picture</title></head>\n<body><h1>This is HTML, named .png</h1><script>window.__ran = true;</script></body></html>\n') },

  "pdf/outline-3pages.pdf": { tool: "chrome", make: () => chromeOutlinePdf() },
  "pdf/scanned.pdf": { tool: "js", make: () => scannedPdf() },
  "pdf/truncated.pdf": { tool: "derived", make: (ctx) => cut(fs.readFileSync(path.join(ctx.dir, "pdf", "outline-3pages.pdf")), 0.6) },
  "pdf/ascii-minimal.pdf": { tool: "js", make: () => asciiPdf() },
  "pdf/encrypted-r2.pdf": { tool: "js", make: () => encryptedPdf() },
  "pdf/cjk-nonembedded.pdf": { tool: "js", make: () => cjkPdf() },

  "video/h264-aac-faststart.mp4": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, [...PICTURE("320x240", 15, 3), ...SINE(3), ...H264, ...AAC, "-shortest", ...EXACT, "-movflags", "+faststart"], "faststart.mp4") },
  "video/h264-aac-moov-end.mp4": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, [...PICTURE("320x240", 15, 3), ...SINE(3), ...H264, ...AAC, "-shortest", ...EXACT], "moov-end.mp4") },
  "video/vp9-opus.webm": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, [...PICTURE("320x240", 15, 3), ...SINE(3), "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "40", "-deadline", "good", "-cpu-used", "4", "-threads", "1", "-row-mt", "0", "-pix_fmt", "yuv420p", "-c:a", "libopus", "-b:a", "24k", "-ac", "1", "-shortest", ...EXACT], "vp9-opus.webm") },
  "video/h264-aac.mov": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, [...PICTURE("320x240", 15, 3), ...SINE(3), ...H264, ...AAC, "-shortest", ...EXACT, "-movflags", "+faststart"], "h264-aac.mov") },
  "video/mpeg4-aac.mp4": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, [...PICTURE("320x240", 15, 3), ...SINE(3), "-c:v", "mpeg4", "-q:v", "16", "-pix_fmt", "yuv420p", "-threads", "1", ...AAC, "-shortest", ...EXACT], "mpeg4-aac.mp4") },
  "video/truncated.mp4": { tool: "derived", make: (ctx) => cut(fs.readFileSync(path.join(ctx.dir, "video", "h264-aac-moov-end.mp4")), 0.6) },

  "audio/tone.mp3": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, ["-i", toneWav(ctx), "-c:a", "libmp3lame", "-b:a", "48k", "-ac", "1", ...EXACT, "-metadata", "title=Tone", "-id3v2_version", "3"], "tone.mp3") },
  "audio/tone-no-id3.mp3": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, ["-i", toneWav(ctx), "-c:a", "libmp3lame", "-b:a", "48k", "-ac", "1", ...EXACT, "-write_id3v2", "0"], "tone-no-id3.mp3") },
  "audio/tone.wav": { tool: "js", make: () => wavOf({ seconds: 2, rate: 16000, hz: 440 }) },
  "audio/tone.ogg": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, ["-i", toneWav(ctx), "-c:a", "libvorbis", "-q:a", "1", "-ac", "1", ...EXACT, "-f", "ogg"], "tone.ogg") },
  "audio/tone.m4a": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, ["-i", toneWav(ctx), ...AAC, ...EXACT, "-f", "ipod"], "tone.m4a") },
  "audio/tone.flac": { tool: "ffmpeg", make: (ctx) => ffmpeg(ctx, ["-i", toneWav(ctx), "-c:a", "flac", "-compression_level", "8", "-ac", "1", ...EXACT], "tone.flac") },
};

/**
 * Makes `samples` (every sample, by default) into `dir`, in their order: a sample made from another finds it there. A sample whose
 * tool is missing is left out and named in `skipped`. Returns { made, skipped }.
 */
export async function makeAll({ dir = MEDIA_DIR, only = null, tools = null } = {}) {
  const here = tools ?? await toolsHere();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-media-corpus-"));
  const made = [];
  const skipped = [];
  try {
    for (const sample of SAMPLES) {
      if (only && !only.includes(sample.file)) continue;
      const maker = MAKERS[sample.file];
      if (!maker) throw new Error(`${sample.file}: no maker in make.mjs`);
      const missing = { ffmpeg: !here.ffmpeg, chrome: !here.chrome }[maker.tool];
      if (missing) { skipped.push(`${sample.file} (needs ${maker.tool})`); continue; }
      const bytes = await maker.make({ dir, temp });
      const to = path.join(dir, ...sample.file.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, bytes);
      made.push(sample.file);
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return { made, skipped };
}

/** The SHA256SUMS text of the samples under `dir`: the format `sha256sum` writes, one line a sample, in the list's order. */
export function sumsOf(dir = MEDIA_DIR) {
  return SAMPLES.filter((sample) => fs.existsSync(path.join(dir, ...sample.file.split("/")))).map((sample) => `${createHash("sha256").update(fs.readFileSync(path.join(dir, ...sample.file.split("/")))).digest("hex")}  ${sample.file}\n`).join("");
}
