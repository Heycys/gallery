#!/usr/bin/env node
// Usage (on a Mac): node desktop/scripts/mac-icons.mjs
//
// The .icns files of desktop/build through Apple's own iconutil, before the app is packed (.github/workflows/desktop.yml). For each:
//   1. iconutil unpacks the committed file into an .iconset, and each of its ten pictures must be the drawing (the pixels
//      make-icons.mjs packed: readPictures),
//   2. iconutil packs the ten drawings into an .icns of its own; unpacked again, that must be the drawings too, and it takes the
//      committed file's place in desktop/build, so that the icons in the app are Apple's own output.
// Exit 1, with the icon and the size, when a picture is missing or differs: nothing is packed with an icon macOS reads otherwise
// than it was drawn (tests/unit/desktop-icons.mjs runs this with a stand-in of iconutil).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { decodePng } from "../../tests/browser/shift-meter.mjs";
import { ARGB_CHUNKS, ICNS_CHUNKS, readIcns, rgbaOf } from "./make-icons.mjs";

const build = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "build");
/** The most a channel may differ by, of 255, its alpha multiplied in: rounding, never a stripe. */
const MOST = 12;

/** The .icns files of `folder` (desktop/build): the app's and each document type's. */
export const iconFiles = (folder = build) => [path.join(folder, "icon.icns"), ...fs.readdirSync(path.join(folder, "doc-icons")).filter((name) => name.endsWith(".icns")).sort().map((name) => path.join(folder, "doc-icons", name))];

/** The pictures of an .icns file by the name each has in an .iconset: Map name → { size, rgba }. Throws unless it holds ICNS_CHUNKS, each as its type says. */
export function readPictures(file) {
  const chunks = readIcns(fs.readFileSync(file));
  if (chunks.map(([type]) => type).join() !== ICNS_CHUNKS.map(([type]) => type).join()) throw new Error(`${path.basename(file)} holds ${chunks.map(([type]) => type).join(" ")}`);
  return new Map(ICNS_CHUNKS.map(([type, size, name], at) => {
    if (ARGB_CHUNKS.includes(type)) return [name, { size, rgba: rgbaOf(chunks[at][1], size) }];
    const { width, height, data } = decodePng(chunks[at][1]);
    if (width !== size || height !== size) throw new Error(`${path.basename(file)}: ${type} is ${width} x ${height}`);
    return [name, { size, rgba: data }];
  }));
}

/** The most two pictures differ by in a channel (0 to 255), alpha multiplied in: the colour of a clear pixel is nobody's. */
export function apart(a, b) {
  let most = 0;
  for (let at = 0; at < a.length; at += 4) {
    most = Math.max(most, Math.abs(a[at + 3] - b[at + 3]));
    for (let channel = at; channel < at + 3; channel += 1) most = Math.max(most, Math.abs(a[channel] * a[at + 3] - b[channel] * b[at + 3]) / 255);
  }
  return most;
}

/** A PNG of RGBA pixels. */
export function pngOf(size, rgba) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  const lines = Buffer.concat(Array.from({ length: size }, (_, y) => Buffer.concat([Buffer.from([0]), rgba.subarray(y * size * 4, (y + 1) * size * 4)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(lines)), chunk("IEND", Buffer.alloc(0))]);
}

const macs = (args) => execFileSync("/usr/bin/iconutil", args, { stdio: ["ignore", "inherit", "inherit"] });

// iconutil stores straight RGB in ic04 and ic05. Some versions unpack them as if the channels had already
// been multiplied by alpha: (14, 14, 14, 18) comes back as (198, 198, 198, 18). Clipping can lose information,
// so check the stored drawing independently before accepting that conversion for the whole image.
function unpackedArgb(rgba) {
  const result = Buffer.from(rgba);
  for (let i = 0; i < result.length; i += 4) {
    const alpha = rgba[i + 3];
    if (alpha === 0 || alpha === 255) continue;
    for (let c = i; c < i + 3; c++) result[c] = Math.min(255, Math.round(255 * rgba[c] / alpha));
  }
  return result;
}

/**
 * The most the ten pictures iconutil reads in `file` differ from `drawings` (readPictures), 0 to 255. Throws, with the size, at one
 * that is missing or is not its drawing. `iconutil(args)` runs iconutil.
 */
export function asDrawn(file, drawings, { iconutil = macs } = {}) {
  const chunks = readIcns(fs.readFileSync(file));
  for (const [type, size, name] of ICNS_CHUNKS) {
    if (!ARGB_CHUNKS.includes(type)) continue;
    const entries = chunks.filter(([key]) => key === type);
    if (entries.length !== 1 || apart(rgbaOf(entries[0][1], size), drawings.get(name).rgba) !== 0) {
      throw new Error(`${path.basename(file)}: ${name} stored ARGB differs from the drawing`);
    }
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-icons-"));
  try {
    const folder = path.join(work, "read.iconset");
    iconutil(["-c", "iconset", "-o", folder, file]);
    let most = 0;
    for (const [name, { size, rgba }] of drawings) {
      const picture = path.join(folder, `${name}.png`);
      if (!fs.existsSync(picture)) throw new Error(`${path.basename(file)}: iconutil reads no ${name} in it`);
      const { width, height, data } = decodePng(fs.readFileSync(picture));
      let differs = width === size && height === size ? apart(data, rgba) : Infinity;
      if (Number.isFinite(differs) && differs > 1 && ICNS_CHUNKS.some(([type, , key]) => key === name && ARGB_CHUNKS.includes(type))) {
        const converted = apart(data, unpackedArgb(rgba));
        if (converted <= 1) differs = converted;
      }
      if (differs > MOST) throw new Error(`${path.basename(file)}: ${name} is not the drawing as iconutil reads it (${width} x ${height}, ${differs.toFixed(1)} of 255 apart)`);
      most = Math.max(most, differs);
    }
    return most;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Checks each of `files` and puts iconutil's own packing of its drawings in its place; returns a line for each. */
export function packAll({ files = iconFiles(), iconutil = macs } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-icons-"));
  try {
    return files.map((file) => {
      const name = path.basename(file, ".icns");
      const drawings = readPictures(file);
      const committed = asDrawn(file, drawings, { iconutil });
      const folder = path.join(work, `${name}.iconset`);
      fs.mkdirSync(folder);
      for (const [picture, { size, rgba }] of drawings) fs.writeFileSync(path.join(folder, `${picture}.png`), pngOf(size, rgba));
      const packed = path.join(work, `${name}.icns`);
      iconutil(["-c", "icns", "-o", packed, folder]);
      const own = asDrawn(packed, drawings, { iconutil });
      fs.copyFileSync(packed, file);
      return `${name}: ${drawings.size} sizes, at most ${committed.toFixed(1)} of 255 apart as committed, ${own.toFixed(1)} as iconutil packs them`;
    });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== "darwin") throw new Error("iconutil is macOS's");
  for (const line of packAll()) console.log(line);
}
