// The checks of the media corpus (README.md): what each committed sample is, read by code of this folder alone (a header
// reader, an ISO box reader, pdf.js, ffprobe when it is here, and a Chrome on request), so that a unit which finds the samples
// are what they say does not use the product's code to say it. `checkAll` is what tests/unit/media-fixtures.mjs and
// `node make.mjs --check` run; `compareAgain` makes every sample anew and compares; `checkInBrowser` loads each in Chrome.
// Every function returns a list of problems (strings), empty when all is as intended.
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FILE_LIMIT, MEDIA_DIR, PASSWORD, SAMPLES, TOTAL_LIMIT, samplePath, signatureOk } from "./index.mjs";
import { MAKERS, makeAll, sumsOf, toolsHere } from "./makers.mjs";

const ascii = (bytes, from, to) => bytes.subarray(from, to).toString("latin1");

// ---------- headers ----------

/** The width and height a file's header says, null when it says none (the formats of the pictures the corpus holds). */
export function headerSize(format, bytes) {
  switch (format) {
    case "png": return ascii(bytes, 12, 16) === "IHDR" ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : null;
    case "gif": return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
    case "bmp": return { width: bytes.readInt32LE(18), height: Math.abs(bytes.readInt32LE(22)) };
    case "jpeg": {
      for (let at = 2; at + 9 < bytes.length;) {
        if (bytes[at] !== 0xff) return null;
        const marker = bytes[at + 1];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
        at += 2 + bytes.readUInt16BE(at + 2);
      }
      return null;
    }
    case "webp": {
      const chunk = ascii(bytes, 12, 16);
      if (chunk === "VP8 ") return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L") { const bits = bytes.readUInt32LE(21); return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
      if (chunk === "VP8X") return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
      return null;
    }
    case "avif": {
      const at = bytes.indexOf("ispe", 0, "latin1");
      return at === -1 ? null : { width: bytes.readUInt32BE(at + 8), height: bytes.readUInt32BE(at + 12) };
    }
    case "ico": {
      const sizes = icoSizes(bytes);
      return { width: Math.max(...sizes), height: Math.max(...sizes) };
    }
    case "svg": {
      const root = /<svg\b[^>]*>/.exec(ascii(bytes, 0, bytes.length))?.[0] ?? "";
      const number = (name) => { const found = new RegExp(`\\s${name}="([\\d.]+)(?:px)?"`).exec(root); return found ? Number(found[1]) : null; };
      const box = /viewBox="[\d.\s-]+ [\d.\s-]+ ([\d.]+) ([\d.]+)"/.exec(root);
      const width = number("width") ?? (box ? Number(box[1]) : null);
      const height = number("height") ?? (box ? Number(box[2]) : null);
      return width && height ? { width, height } : null;
    }
    default: return null;
  }
}

/** The sizes of an .ico's pictures in its directory's order (a size byte of 0 is 256). */
export function icoSizes(bytes) {
  return Array.from({ length: bytes.readUInt16LE(4) }, (_, at) => bytes[6 + at * 16] || 256);
}

/** How many frames a GIF has (its image descriptors, read block by block). */
export function gifFrames(bytes) {
  let at = 13 + (bytes[10] & 0x80 ? 3 * 2 ** ((bytes[10] & 7) + 1) : 0);
  let frames = 0;
  const skipBlocks = () => { while (at < bytes.length && bytes[at] !== 0) at += bytes[at] + 1; at += 1; };
  while (at < bytes.length) {
    const block = bytes[at];
    if (block === 0x3b) break;
    if (block === 0x21) { at += 2; skipBlocks(); } else if (block === 0x2c) {
      frames += 1;
      const flags = bytes[at + 9];
      at += 10 + (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0) + 1;
      skipBlocks();
    } else return frames;
  }
  return frames;
}

/** The Exif orientation of a JPEG, null when it has none. */
export function jpegOrientation(bytes) {
  for (let at = 2; at + 4 < bytes.length && bytes[at] === 0xff;) {
    const length = bytes.readUInt16BE(at + 2);
    if (bytes[at + 1] === 0xe1 && ascii(bytes, at + 4, at + 10) === "Exif\0\0") {
      const tiff = at + 10;
      const little = ascii(bytes, tiff, tiff + 2) === "II";
      const read16 = (offset) => (little ? bytes.readUInt16LE(offset) : bytes.readUInt16BE(offset));
      const read32 = (offset) => (little ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset));
      const directory = tiff + read32(tiff + 4);
      for (let entry = 0; entry < read16(directory); entry++) if (read16(directory + 2 + entry * 12) === 0x0112) return read16(directory + 2 + entry * 12 + 8);
    }
    if (bytes[at + 1] === 0xda) break;
    at += 2 + length;
  }
  return null;
}

/** The top-level boxes of an ISO base media file (MP4, MOV, M4A, AVIF): [{ type, start, end }], the last cut where the file ends. */
export function isoBoxes(bytes) {
  const boxes = [];
  for (let at = 0; at + 8 <= bytes.length;) {
    let size = bytes.readUInt32BE(at);
    if (size === 0) size = bytes.length - at;
    if (size === 1) size = Number(bytes.readBigUInt64BE(at + 8));
    if (size < 8) break;
    boxes.push({ type: ascii(bytes, at + 4, at + 8), start: at, end: Math.min(bytes.length, at + size) });
    at += size;
  }
  return boxes;
}

// ---------- ffprobe ----------

/** What ffprobe says of a file: { container, video, audio, width, height, seconds }, or null when it cannot read it (ffprobe takes a second to start here: ask for many at once). */
export function probe(file) {
  return new Promise((resolve) => {
    execFile(process.env.FFPROBE || "ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height:format=format_name,duration", "-of", "json", file], { encoding: "utf8", windowsHide: true }, (error, stdout) => {
      if (error) return resolve(null);
      const { streams = [], format = {} } = JSON.parse(stdout);
      const video = streams.find((stream) => stream.codec_type === "video");
      const audio = streams.find((stream) => stream.codec_type === "audio");
      resolve({ container: format.format_name, video: video?.codec_name ?? null, audio: audio?.codec_name ?? null, width: video?.width ?? null, height: video?.height ?? null, seconds: Number(format.duration) });
    });
  });
}

// ---------- pdf.js ----------

let loaded = null;
/** pdf.js as the product's PDF import loads it (the legacy build, no canvas): { pdfjs, root } */
export async function loadPdfjs() {
  if (loaded) return loaded;
  const build = path.join(path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "legacy", "build");
  globalThis.DOMMatrix ??= class DOMMatrix {};
  globalThis.Path2D ??= class Path2D {};
  const pdfjs = await import(pathToFileURL(path.join(build, "pdf.mjs")).href);
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(build, "pdf.worker.mjs")).href;
  return (loaded = { pdfjs, root: path.dirname(path.dirname(build)).replace(/\\/g, "/") });
}

/** The document pdf.js opens from `bytes` (with `password`, when it is given); rejects as pdf.js does. */
export async function openPdf(bytes, password) {
  const { pdfjs, root } = await loadPdfjs();
  return pdfjs.getDocument({ data: new Uint8Array(bytes), password, cMapUrl: `${root}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${root}/standard_fonts/`, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
}

/** The text of every page of an open document, a string a page. */
export async function pdfTexts(pdf) {
  const texts = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    const content = await (await pdf.getPage(number)).getTextContent();
    texts.push(content.items.map((item) => item.str).join(" "));
  }
  return texts;
}

async function checkPdf(sample, bytes) {
  const problems = [];
  const here = (message) => problems.push(`${sample.file}: ${message}`);
  const f = sample.facts;
  if (f.broken) {
    try { await openPdf(bytes); here("opened, and it is cut short"); } catch { /* pdf.js refuses it, as it should */ }
    return problems;
  }
  if (f.password) {
    for (const [password, name] of [[undefined, "no password"], ["not-the-password", "a wrong one"]]) {
      try { await openPdf(bytes, password); here(`opened with ${name}`); } catch (error) { if (error?.name !== "PasswordException") here(`${name} gave ${error?.name}, not a password exception`); }
    }
    if (f.password !== PASSWORD) here("its password is not the corpus's PASSWORD");
  }
  let pdf;
  try { pdf = await openPdf(bytes, f.password); } catch (error) { here(`does not open: ${error?.message}`); return problems; }
  try {
    if (pdf.numPages !== f.pages) here(`${pdf.numPages} pages, said ${f.pages}`);
    const texts = await pdfTexts(pdf);
    const all = texts.join("\n");
    if (f.outline) {
      const outline = await pdf.getOutline();
      const top = (outline ?? []).map((item) => item.title);
      if (JSON.stringify(top) !== JSON.stringify(f.outline)) here(`outline ${JSON.stringify(top)}, said ${JSON.stringify(f.outline)}`);
      const below = (outline ?? []).flatMap((item) => item.items.map((child) => child.title));
      if (JSON.stringify(below) !== JSON.stringify(f.subOutline)) here(`sub-outline ${JSON.stringify(below)}, said ${JSON.stringify(f.subOutline)}`);
    }
    for (const [word, count] of Object.entries(f.find ?? {})) {
      const found = (all.match(new RegExp(word, "gi")) ?? []).length;
      if (found !== count) here(`${found} of ${JSON.stringify(word)}, said ${count}`);
    }
    if (f.links) {
      const addresses = [];
      let inside = 0;
      for (let number = 1; number <= pdf.numPages; number++) for (const note of await (await pdf.getPage(number)).getAnnotations()) if (note.subtype === "Link") { if (note.url) addresses.push(note.url); else if (note.dest) inside += 1; }
      const distinct = [...new Set(addresses)];
      if (JSON.stringify(distinct) !== JSON.stringify(f.links)) here(`links ${JSON.stringify(distinct)}, said ${JSON.stringify(f.links)}`);
      if (inside < 1) here("no link to a place in the document");
    }
    if (f.text && !all.includes(f.text)) here(`its text is ${JSON.stringify(all)}, not ${JSON.stringify(f.text)}`);
    if (sample.traits.includes("no-text") && all.replace(/\s/g, "") !== "") here(`has text ${JSON.stringify(all)}`);
    if (sample.traits.includes("ascii") && bytes.some((byte) => byte >= 0x80 || byte === 0)) here("a byte past ASCII, said ASCII only");
  } finally {
    await pdf.loadingTask.destroy();
  }
  return problems;
}

// ---------- the committed samples ----------

const near = (value, wanted, within) => Math.abs(value - wanted) <= within;
const CODECS = { h264: ["avc1"], mpeg4: ["mp4v"] };

function checkMedia(sample, bytes, found) {
  const problems = [];
  const here = (message) => problems.push(`${sample.file}: ${message}`);
  const f = sample.facts;
  if (["mp4", "mov", "m4a"].includes(sample.format)) {
    const boxes = isoBoxes(bytes);
    const at = (type) => boxes.findIndex((box) => box.type === type);
    if (sample.traits.includes("faststart") && !(at("moov") !== -1 && at("moov") < at("mdat"))) here("said moov first, it is not");
    if (sample.traits.includes("moov-end") && !sample.traits.includes("truncated") && !(at("moov") > at("mdat") && at("mdat") !== -1)) here("said moov last, it is not");
    if (f.broken && at("moov") !== -1) here("said cut short, its moov is there");
    const moov = boxes.find((box) => box.type === "moov");
    if (moov && f.video) for (const fourcc of CODECS[f.video] ?? []) if (!bytes.subarray(moov.start, moov.end).includes(fourcc)) here(`no ${fourcc} entry in its moov`);
    if (moov && f.audio === "aac" && !bytes.subarray(moov.start, moov.end).includes("mp4a")) here("no mp4a entry in its moov");
  }
  if (sample.format === "webm" && bytes.readUInt32BE(0) !== 0x1a45dfa3) here("no EBML header");
  if (found !== undefined) {
    if (f.broken) { if (found?.video || found?.audio) here(`cut short, and ffprobe reads a stream of it (${JSON.stringify(found)})`); return problems; }
    if (!found) { here("ffprobe cannot read it"); return problems; }
    if (f.video && found.video !== f.video) here(`video ${found.video}, said ${f.video}`);
    if (f.audio && found.audio !== f.audio) here(`audio ${found.audio}, said ${f.audio}`);
    if (f.width && (found.width !== f.width || found.height !== f.height)) here(`${found.width}×${found.height}, said ${f.width}×${f.height}`);
    if (f.seconds && !near(found.seconds, f.seconds, 0.25)) here(`${found.seconds} seconds, said ${f.seconds}`);
    if (f.container && !found.container.split(",").some((name) => name === f.container || (f.container === "mp4" && name === "mov") || (f.container === "mov" && name === "mov"))) here(`container ${found.container}, said ${f.container}`);
  }
  return problems;
}

function checkImage(sample, bytes) {
  const problems = [];
  const here = (message) => problems.push(`${sample.file}: ${message}`);
  const f = sample.facts;
  const found = headerSize(sample.format, bytes);
  if (sample.format === "html") { if (headerSize("png", bytes)) here("an HTML page with a PNG header"); return problems; }
  if (!found || found.width !== f.width || found.height !== f.height) here(`header size ${JSON.stringify(found)}, said ${f.width}×${f.height}`);
  if (f.frames !== undefined && gifFrames(bytes) !== f.frames) here(`${gifFrames(bytes)} frames, said ${f.frames}`);
  if (f.chunk && ascii(bytes, 12, 16) !== f.chunk) here(`first chunk ${ascii(bytes, 12, 16)}, said ${f.chunk}`);
  if (f.box && !bytes.includes(f.box, 0, "latin1")) here(`no ${f.box} box`);
  if (f.entries && JSON.stringify(icoSizes(bytes)) !== JSON.stringify(f.entries)) here(`entries ${JSON.stringify(icoSizes(bytes))}, said ${JSON.stringify(f.entries)}`);
  if (sample.format === "jpeg" && (jpegOrientation(bytes) ?? 1) !== (f.orientation ?? 1)) here(`Exif orientation ${jpegOrientation(bytes)}, said ${f.orientation ?? "none"}`);
  if (sample.traits.includes("bomb") && bytes.length > 16 * 1024) here(`${bytes.length} bytes: not small for a bomb`);
  if (sample.traits.includes("truncated") && ascii(bytes, bytes.length - 8, bytes.length - 4) === "IEND") here("said cut short, it has its IEND");
  if (sample.traits.includes("alpha") && sample.format === "png" && bytes[25] !== 6) here("said alpha, its color type is not RGBA");
  const text = sample.format === "svg" ? ascii(bytes, 0, bytes.length) : "";
  if (sample.traits.includes("external") && !text.includes("http://example.invalid/")) here("said an outside address, it names none");
  if (sample.traits.includes("script") && !/<script>[\s\S]*<\/script>/.test(text)) here("said a script, it holds none");
  return problems;
}

/** Everything about the committed samples that a machine without ffmpeg or Chrome can say too (ffprobe adds the codecs, when it is here). */
export async function checkAll({ tools = null, dir = MEDIA_DIR, only = null } = {}) {
  const here = tools ?? await toolsHere({ browser: false });
  const problems = [];
  let total = 0;
  const known = new Set(SAMPLES.map((sample) => sample.file));
  const probes = new Map(); // ffprobe on every video and sound at once
  if (here.ffprobe) await Promise.all(SAMPLES.filter((sample) => (sample.kind === "video" || sample.kind === "audio") && (!only || only.includes(sample.file))).map(async (sample) => probes.set(sample.file, await probe(path.join(dir, ...sample.file.split("/"))))));
  if (known.size !== SAMPLES.length) problems.push("a file is listed twice");
  for (const sample of SAMPLES) {
    if (only && !only.includes(sample.file)) continue;
    if (!MAKERS[sample.file]) problems.push(`${sample.file}: no maker in make.mjs`);
    const file = path.join(dir, ...sample.file.split("/"));
    if (!fs.existsSync(file)) { problems.push(`${sample.file}: no file`); continue; }
    const bytes = fs.readFileSync(file);
    total += bytes.length;
    if (bytes.length > FILE_LIMIT) problems.push(`${sample.file}: ${bytes.length} bytes, past ${FILE_LIMIT}`);
    if (!signatureOk(sample.format, bytes)) { problems.push(`${sample.file}: its bytes do not start as ${sample.format} (${JSON.stringify(ascii(bytes, 0, 12))})`); if (!sample.traits.includes("fake")) continue; }
    if (sample.kind === "image") problems.push(...checkImage(sample, bytes));
    else if (sample.kind === "pdf") problems.push(...await checkPdf(sample, bytes));
    else problems.push(...checkMedia(sample, bytes, probes.get(sample.file)));
  }
  for (const name of Object.keys(MAKERS)) if (!known.has(name)) problems.push(`${name}: a maker for a file the list does not have`);
  if (total > TOTAL_LIMIT) problems.push(`the samples weigh ${total} bytes, past ${TOTAL_LIMIT}`);
  const sums = path.join(dir, "SHA256SUMS");
  if (!fs.existsSync(sums)) problems.push("SHA256SUMS: no file (node tests/fixtures/media/make.mjs --write)");
  else if (fs.readFileSync(sums, "utf8") !== sumsOf(dir)) problems.push("SHA256SUMS: a sample is not the bytes it was made with (git changed a byte? .gitattributes says -text for this folder)");
  return problems;
}

/** Makes every sample anew in `dir` (with the tools that are here) and tells the ones whose bytes are not the committed ones; the ones whose tool is missing are said, not failed. */
export async function compareAgain(dir, tools = null) {
  const { made, skipped } = await makeAll({ dir, tools });
  const problems = [];
  for (const file of made) if (!fs.readFileSync(path.join(dir, ...file.split("/"))).equals(fs.readFileSync(path.join(MEDIA_DIR, ...file.split("/"))))) problems.push(`${file}: made again, it is other bytes than the committed ones`);
  for (const file of skipped) problems.push(`${file}: not made again`);
  return problems;
}

/**
 * Loads each sample in Chrome: a picture in an img (its size on the screen, no outside request, no script run), a video or a sound in
 * its element (whether it plays, whether it has a picture), and says where that is not what `facts` says. A PNG whose header says
 * 50000 by 50000 is not given to the browser.
 */
export async function checkInBrowser() {
  const { findBrowser, sandboxArguments } = await import("../../../src/transfer/browser.mjs");
  const puppeteer = createRequire(import.meta.url)("puppeteer-core");
  const problems = [];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-media-browser-"));
  const stub = path.join(temp, "page.html");
  fs.writeFileSync(stub, "<!doctype html><body></body>");
  const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required", ...sandboxArguments()] });
  try {
    for (const sample of SAMPLES.filter((each) => each.kind === "image" || each.kind === "video" || each.kind === "audio")) {
      if (sample.traits.includes("bomb")) continue;
      const page = await browser.newPage();
      const asked = [];
      page.on("request", (request) => { if (/example\.invalid/.test(request.url())) asked.push(request.url()); });
      try {
        await page.goto(pathToFileURL(stub).href);
        const url = pathToFileURL(samplePath(sample)).href;
        const result = await page.evaluate(async (url, kind) => {
          const wait = (target, names, ms) => new Promise((resolve) => { const done = (event) => resolve(event?.type ?? "timeout"); for (const name of names) target.addEventListener(name, done, { once: true }); setTimeout(done, ms); });
          if (kind === "image") {
            const image = new Image();
            image.src = url;
            const how = await wait(image, ["load", "error"], 5000);
            return { how, width: image.naturalWidth, height: image.naturalHeight, ran: Boolean(window.__ran) };
          }
          const element = document.createElement(kind === "video" ? "video" : "audio");
          element.muted = true;
          element.preload = "auto";
          element.src = url;
          document.body.append(element);
          const how = await wait(element, ["loadedmetadata", "error"], 5000);
          if (how !== "loadedmetadata") return { how, error: element.error?.code ?? null };
          const played = await element.play().then(() => "ok", (error) => error.name);
          await new Promise((resolve) => setTimeout(resolve, 1200));
          return { how, played, time: element.currentTime, videoWidth: element.videoWidth ?? 0, duration: element.duration };
        }, url, sample.kind);
        const f = sample.facts;
        const here = (message) => problems.push(`${sample.file}: in Chrome ${message}`);
        if (sample.kind === "image") {
          if (f.broken) { if (result.how === "load" && sample.format === "html") here("an HTML page loaded as a picture"); }
          else {
            const shown = f.shown ?? { width: f.width, height: f.height };
            if (result.how !== "load") here(`did not load (${result.how})`);
            else if (result.width !== shown.width || result.height !== shown.height) here(`shows ${result.width}×${result.height}, said ${shown.width}×${shown.height}`);
          }
          if (result.ran) here("a script of the picture ran");
          if (asked.length) here(`asked outside: ${asked.join(", ")}`);
        } else {
          const verdict = result.how !== "loadedmetadata" ? "error" : result.time > 0.3 ? (sample.kind === "video" && result.videoWidth === 0 ? "audio-only" : "plays") : "stalled";
          if (verdict !== f.chrome) here(`${verdict} (${JSON.stringify(result)}), said ${f.chrome}`);
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return problems;
}
