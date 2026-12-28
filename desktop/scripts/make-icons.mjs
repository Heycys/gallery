#!/usr/bin/env node
// Usage: node desktop/scripts/make-icons.mjs [--source desktop/build/icon.svg] [--out desktop/build]
//
// Makes the app's icons from one SVG (the drawing is the "overlap" mark, the dark tile: a white mark on a near-black rounded square):
//   icon.ico   Windows: 16, 20, 24, 32, 40, 48, 64, 128 as 32-bit bitmaps and 256 as PNG, the tile edge to edge (what
//              electron-builder puts in Gallery.exe, the installer and the uninstaller)
//   icon.icns  macOS: the ten images Apple's iconutil makes of an .iconset, 16 to 1024 (ICNS_CHUNKS), the tile at 824/1024 of the
//              canvas with a soft shadow, as Apple's template has it
//   icon.png   512 x 512, the tile edge to edge (a window's icon in a development run, and Linux's)
// Each size is drawn from the vector at its own size (not scaled down from a big picture), and the sizes up to 32 use the
// small cut the design's build.mjs names (the mark 1.18 times as big in its tile), which keeps it readable at 16 pixels.
// Rendered by the machine's Chrome (puppeteer-core, the same browser the qa and export commands use; GALLERY_BROWSER picks
// another), and written by hand, so there is no image library to carry. Run again whenever the SVG changes and commit the three files.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, "..");

/** Sizes of the .ico: PNG at 256, bitmaps below. */
export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
/**
 * The .icns chunks: [type, pixel size, the file of an .iconset it is], what iconutil writes and nothing else. The plain 16 and 32 are
 * ARGB run-length data, never PNG: macOS (10.15 to 26) shows the PNG of an older type (icp4, icp5, icp6) as coloured stripes once the
 * file is an app's (Finder may take the Retina one instead, Chrome's downloads take the plain one). There is no plain 64 (icp6).
 */
export const ICNS_CHUNKS = [
  ["ic04", 16, "icon_16x16"], ["ic05", 32, "icon_32x32"], ["ic07", 128, "icon_128x128"], ["ic08", 256, "icon_256x256"], ["ic09", 512, "icon_512x512"], ["ic10", 1024, "icon_512x512@2x"],
  ["ic11", 32, "icon_16x16@2x"], ["ic12", 64, "icon_32x32@2x"], ["ic13", 256, "icon_128x128@2x"], ["ic14", 512, "icon_256x256@2x"],
];
/** The chunks that hold ARGB data; the others hold a PNG. */
export const ARGB_CHUNKS = ["ic04", "ic05"];
/** At or under this many pixels the mark is drawn in the small cut. */
export const SMALL_UNTIL = 32;
export const SMALL_SCALE = 1.18;
/** The tile's share of the canvas on macOS (824 of 1024). */
export const MAC_TILE = 824 / 1024;

/** The SVG with its mark (the path with fill-rule evenodd) scaled about the middle: the design's small cut. */
export function smallCut(svg, scale = SMALL_SCALE) {
  const box = /viewBox="([\d.\s-]+)"/.exec(svg)?.[1].trim().split(/\s+/).map(Number);
  if (!box || box.length !== 4) throw new Error("the icon SVG has no viewBox");
  const mark = /<path[^>]*fill-rule="evenodd"[^>]*\/>/.exec(svg)?.[0];
  if (!mark) throw new Error('the icon SVG has no mark (a path with fill-rule="evenodd")');
  const cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2;
  return svg.replace(mark, `<g transform="translate(${cx} ${cy}) scale(${scale}) translate(${-cx} ${-cy})">${mark}</g>`);
}

const u32 = (value) => { const b = Buffer.alloc(4); b.writeUInt32BE(value); return b; };

/** One channel's bytes run-length packed as iconutil does: n < 128 is the n + 1 bytes after it, else the one byte after it n - 125 times (a run is 3 to 130 long). */
export function packRuns(bytes) {
  const out = [];
  let from = 0; // the first byte not written yet
  const plain = (to) => { for (; from < to; from = Math.min(to, from + 128)) out.push(Math.min(to - from, 128) - 1, ...bytes.subarray(from, Math.min(to, from + 128))); };
  for (let at = 0; at < bytes.length;) {
    let run = 1;
    while (run < 130 && bytes[at + run] === bytes[at]) run += 1;
    if (run < 3) { at += 1; continue; }
    plain(at);
    out.push(run + 125, bytes[at]);
    at += run;
    from = at;
  }
  plain(bytes.length);
  return Buffer.from(out);
}

/** The data of an ARGB chunk from RGBA pixels (alpha not multiplied in): "ARGB", then the alphas, the reds, the greens and the blues, each packed on its own. */
export function argbOf(rgba) {
  const channel = (offset) => packRuns(Uint8Array.from({ length: rgba.length / 4 }, (_, pixel) => rgba[pixel * 4 + offset]));
  return Buffer.concat([Buffer.from("ARGB", "ascii"), channel(3), channel(0), channel(1), channel(2)]);
}

/** The RGBA pixels of an ARGB chunk's data; throws when it does not hold exactly `size` x `size` of them. */
export function rgbaOf(data, size) {
  if (data.toString("latin1", 0, 4) !== "ARGB") throw new Error("no ARGB data");
  const rgba = Buffer.alloc(size * size * 4);
  let at = 4;
  for (const offset of [3, 0, 1, 2]) {
    let pixel = 0;
    const put = (value) => {
      if (value === undefined || pixel === size * size) throw new Error(`ARGB data that is not ${size} x ${size}`);
      rgba[pixel * 4 + offset] = value;
      pixel += 1;
    };
    while (pixel < size * size) {
      const lead = data[at++];
      if (lead < 128) for (let count = 0; count <= lead; count += 1) put(data[at++]);
      else { for (let count = 0; count < lead - 125; count += 1) put(data[at]); at += 1; }
    }
  }
  if (at !== data.length) throw new Error(`ARGB data that is not ${size} x ${size}`);
  return rgba;
}

/** An .icns file from [[type, { png, rgba }]…] (draw's): ARGB data in the types that hold it, the PNG in the others. */
export function writeIcns(images) {
  const parts = images.map(([type, { png, rgba }]) => {
    const data = ARGB_CHUNKS.includes(type) ? argbOf(rgba) : png;
    return Buffer.concat([Buffer.from(type, "ascii"), u32(data.length + 8), data]);
  });
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from("icns", "ascii"), u32(body.length + 8), body]);
}

/** The chunks of an .icns file, [[type, data]…]; throws when a length is not its own. */
export function readIcns(file) {
  if (file.toString("latin1", 0, 4) !== "icns" || file.readUInt32BE(4) !== file.length) throw new Error("not a whole .icns file");
  const chunks = [];
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at + 4);
    if (length < 8 || at + length > file.length) throw new Error("not a whole .icns file");
    chunks.push([file.toString("latin1", at, at + 4), file.subarray(at + 8, at + length)]);
    at += length;
  }
  return chunks;
}

/** One 32-bit bitmap image of an .ico: a BITMAPINFOHEADER of double height (the picture and its mask), bottom-up BGRA, an empty AND mask. */
function bitmapOf(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const from = ((size - 1 - y) * size + x) * 4;
      const to = (y * size + x) * 4;
      pixels[to] = rgba[from + 2]; pixels[to + 1] = rgba[from + 1]; pixels[to + 2] = rgba[from]; pixels[to + 3] = rgba[from + 3];
    }
  }
  return Buffer.concat([header, pixels, Buffer.alloc(maskRow * size)]);
}

/** An .ico file from [{ size, png, rgba }…]: 256 as PNG, the others as bitmaps. */
export function writeIco(images) {
  const sorted = [...images].sort((a, b) => a.size - b.size);
  const datas = sorted.map((image) => (image.size >= 256 ? image.png : bitmapOf(image.size, image.rgba)));
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sorted.length, 4);
  let offset = 6 + 16 * sorted.length;
  const entries = sorted.map((image, at) => {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size; entry[1] = image.size >= 256 ? 0 : image.size;
    entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(datas[at].length, 8); entry.writeUInt32LE(offset, 12);
    offset += datas[at].length;
    return entry;
  });
  return Buffer.concat([head, ...entries, ...datas]);
}

/** The page the icons are drawn on: draw(svg, size, tile, shadow) -> { png (base64), rgba (base64) }. */
const PAGE = `<!doctype html><meta charset="utf-8"><body><canvas id="c"></canvas><script>
window.draw = async (svg, size, tile, shadow) => {
  const canvas = document.getElementById("c");
  canvas.width = size; canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.clearRect(0, 0, size, size);
  const image = new Image();
  const edge = Math.round(size * tile);
  image.width = edge; image.height = edge;
  image.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg)));
  await image.decode();
  const at = Math.round((size - edge) / 2);
  if (shadow) { context.shadowColor = "rgba(0,0,0,0.30)"; context.shadowBlur = size * 0.0156; context.shadowOffsetY = size * 0.0117; }
  context.drawImage(image, at, at, edge, edge);
  const data = context.getImageData(0, 0, size, size).data;
  let binary = "";
  for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode.apply(null, data.subarray(i, i + 8192));
  return { png: canvas.toDataURL("image/png").split(",")[1], rgba: btoa(binary) };
};
</script>`;

/** Opens the machine's Chrome with the drawing page; returns { draw(svg, size, { tile, shadow }), close() }. */
export async function openDrawing() {
  const { default: puppeteer } = await import("puppeteer-core");
  const { findBrowser } = await import(pathToFileURL(path.join(desktop, "..", "src", "transfer", "browser.mjs")).href);
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("no Chrome or Edge found to draw the icons with (GALLERY_BROWSER names one)");
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-first-run", "--disable-extensions", "--force-device-scale-factor=1"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 64, height: 64, deviceScaleFactor: 1 });
  await page.setContent(PAGE);
  return {
    async draw(svg, size, { tile = 1, shadow = false } = {}) {
      const result = await page.evaluate((s, n, t, sh) => window.draw(s, n, t, sh), svg, size, tile, shadow);
      return { size, png: Buffer.from(result.png, "base64"), rgba: Buffer.from(result.rgba, "base64") };
    },
    close: () => browser.close(),
  };
}

/** The SVG as it is drawn at this many pixels. */
export const svgFor = (svg, size) => (size <= SMALL_UNTIL ? smallCut(svg) : svg);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flag = (name, fallback) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? fallback : path.resolve(process.argv[at + 1]); };
  const source = flag("source", path.join(desktop, "build", "icon.svg"));
  const out = flag("out", path.join(desktop, "build"));
  const svg = fs.readFileSync(source, "utf8");
  fs.mkdirSync(out, { recursive: true });
  const drawing = await openDrawing();
  try {
    const ico = [];
    for (const size of ICO_SIZES) ico.push(await drawing.draw(svgFor(svg, size), size));
    fs.writeFileSync(path.join(out, "icon.ico"), writeIco(ico));
    const chunks = [];
    for (const [type, size] of ICNS_CHUNKS) chunks.push([type, await drawing.draw(svgFor(svg, size), size, { tile: MAC_TILE, shadow: true })]);
    fs.writeFileSync(path.join(out, "icon.icns"), writeIcns(chunks));
    fs.writeFileSync(path.join(out, "icon.png"), (await drawing.draw(svgFor(svg, 512), 512)).png);
  } finally {
    await drawing.close();
  }
  for (const name of ["icon.ico", "icon.icns", "icon.png"]) console.log(`${path.join(out, name)}  ${fs.statSync(path.join(out, name)).size} bytes`);
}
