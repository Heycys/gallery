import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { PURPOSE, resolveResource } from "../../core/resources.mjs";
import { loadKatexCss } from "../../render/assets.mjs";
import { pictureSize } from "../../render/picture-sizes.mjs";
import { diskFiles } from "../../shared/disk-files.mjs";
import { escapeMarkup } from "../../shared/escape.mjs";
import { mediaTypeOf } from "../../shared/media.mjs";
import { sameFile } from "../../shared/same-file.mjs";
import { findBrowser, formulaPictures, recodedPictures } from "../browser.mjs";
import { CHART_LINE, MARKER } from "./dialect.mjs";
import { keptLink } from "./normalize.mjs";

// 复制为富文本 and Word, their last step on the server's thread (src/server/folder-rich.mjs): the pictures to come of the dialect's
// HTML (dialect.mjs, the conversion worker's: an image's, a chart's, a formula's) made the bytes another program takes.
//
// An image is the file its address names (`pictureOf`, the caller's: the document's own file by its resource rules, none outside
// them), read when it is 50 MB at most, as a data: address: a PNG, a JPEG, a GIF as they are; an SVG, a WebP, an AVIF, an icon,
// a picture wider than 2000 px, a photo turned by its EXIF drawn again as a PNG or a JPEG (browser.mjs recodedPictures) where the
// machine has a Chrome or Edge. Without one, the clipboard takes the file as it is, Word its name. Shown at the width the page
// showed it, at most as wide as a page of Chinese Word holds text (SHOWN_WIDEST: A4 at its margins of 3.18 cm, 14.65 cm; a Word
// file's at most its own text's, WORD_WIDEST), its width
// and height written (Word reads those, never max-width: a chart's picture of 712 px went past its page's edge, the user's of
// 2026-12-17). A picture of the web (https) is never fetched: the clipboard keeps its address (the program it is pasted into
// fetches it), Word a link to it.
// A chart is its picture (`charts`, the caller's: the whole page's charts at once, a selection's one at a time), else its data's
// table and its words (what the worker wrote for it). A formula is its picture (browser.mjs formulaPictures: KaTeX's markup on
// white at twice its size, an inline one as high as its TeX), else its TeX as the file writes it ($…$). An inline one stands on the
// words' baseline as high as they make it: its height and how far it goes under the line in em (at 16 px a word, what it was taken
// at), and for Word's import, which reads neither vertical-align nor a height in em, its width and height in px and, in the
// clipboard's dialect, a span of mso-text-raise around it (Word's own HTML lowers a picture so; found on this machine's Word).
// The clipboard holds 20 MB of them at most (as base64, in the document's order): what does not fit is written by its name. Word has no
// such bound (a file). 200 charts and 500 formulas at most have a picture, 2000 images are read; past `deadline` nothing more is taken
// or drawn. Each picture to come is put in once: a document may write such a mark itself (an <img src="gallery-chart:0"> in that chart's
// own caption), and a second one is its words alone, so that nothing is filled over and over.
// A file is read through one handle, and only where its name, asked again once it is open, leads to the very file the handle holds (as
// render/media-ref.mjs readResource reads one): a folder swapped for a link out of the root meanwhile hands nothing out of it.
//
// What it gives back says what became of each: notes { pictures (images and charts made bytes), overBudget, chartsAsTables,
// formulasAsText, picturesAsNames, remote }.

const MB = 1024 * 1024;

/**
 * The file a picture of the Gallery document at `place` names (`reference`, as its file writes it), by the document's resource
 * rules (src/core/resources.mjs resolveResource: inside its root, its real path too; a scheme of any kind, a disk's path, a network
 * share none): an image's path, or null. 复制为富文本 (src/server/folder-rich.mjs) and Word (rich/word.mjs) read a picture by it alone.
 */
export function placedPicture(place, reference) {
  const written = String(reference ?? "").trim();
  if (!place || !written || /^[a-z][a-z0-9+.-]*:/i.test(written.replace(/[\u0000- ]/g, ""))) return null;
  const found = resolveResource(place, written, PURPOSE.picture, diskFiles);
  return found.allowed && mediaTypeOf(found.path).startsWith("image/") ? found.path : null;
}

/** What the clipboard's pictures may weigh in all (base64), and the biggest file read for one. */
export const CLIPBOARD_BUDGET = 20 * MB;
export const PICTURE_MOST = 50 * MB;
/** The widest a picture is carried (its pixels) and shown (CSS px: what a page of Chinese Word holds across, A4 at 3.18 cm margins). */
export const CARRIED_WIDEST = 2000;
export const SHOWN_WIDEST = 553;
// In Word's dialect the Word file's text width (docx.mjs TEXT_WIDTH: A4 at its margins of 2.54 cm), as before.
export const WORD_WIDEST = 601;
// The size of the words a formula's picture was taken beside (browser.mjs formulaPictures, CSS px).
const WORDS = 16;
/** How many charts and formulas have a picture at most. */
export const CHARTS_MOST = 200;
export const FORMULAS_MOST = 500;
/** How many images are read at most (the rest their names). */
export const IMAGES_MOST = 2000;
/** How long the pictures may take in all (ms), where the caller says none. */
export const PICTURES_TIME = 90_000;
// The most a picture is drawn again of: its file's bytes (it goes to the browser in one message), and its pixels (each four bytes there).
const RECODED_MOST = 40 * MB;
const RECODED_PIXELS = 120_000_000;
// How long before the deadline the browser takes no more charts and formulas (ms), so that those it has come back by then.
const SETTLING = 3000;
const CHUNK = 4; // pictures read and drawn at once

let katexCss = null;
// KaTeX's stylesheet with its fonts in it, read once.
const katexStyle = async () => (katexCss ??= await loadKatexCss({ inlineFonts: true }));
/** Whether this computer has a Chrome or Edge to take pictures with (src/transfer/browser.mjs findBrowser). */
export const pictureBrowser = () => {
  const found = findBrowser();
  return Boolean(found && existsSync(found));
};
// `promise`'s value, or `late` once `deadline` is past (what it does goes on alone).
const before = (promise, deadline, late) => {
  if (!Number.isFinite(deadline)) return promise;
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(late), Math.max(0, deadline - Date.now())); timer.unref?.(); })]).finally(() => clearTimeout(timer));
};
// What the file `where()` names (an async path, asked twice: above) holds: { bytes }, { heavy: true } where it is past `most` bytes, null
// for none.
async function fileBytes(where, most) {
  const path = await where();
  const seen = path ? await fs.stat(path).catch(() => null) : null;
  if (!seen?.isFile()) return null; // (a pipe is never opened: that would wait for its writer)
  if (seen.size > most) return { heavy: true };
  const handle = await fs.open(path, "r").catch(() => null);
  if (!handle) return null;
  try {
    const ours = await handle.stat({ bigint: true });
    const now = await where();
    const theirs = now ? await fs.stat(now, { bigint: true }).catch(() => null) : null;
    if (!ours.isFile() || !sameFile(ours, theirs)) return null;
    if (Number(ours.size) > most) return { heavy: true };
    return { bytes: await handle.readFile() };
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => {});
  }
}
// A picture's type by its first bytes: { type, as } (`as`: how it may be carried: "kept", "drawn" again, or "drawn" where a browser is
// there and "kept" where none is), null for no picture.
function sniffed(bytes) {
  const at = (from, length) => bytes.subarray(from, from + length).toString("latin1");
  if (bytes.length >= 8 && bytes.readUInt32BE(0) === 0x89504e47) return { type: "image/png", as: "kept" };
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return { type: "image/jpeg", as: "kept", lossy: true };
  if (/^GIF8[79]a/.test(at(0, 6))) return { type: "image/gif", as: "kept" };
  if (at(0, 4) === "RIFF" && at(8, 4) === "WEBP") return { type: "image/webp", as: "drawn" };
  if (at(4, 4) === "ftyp" && /^(?:avif|avis|mif1|heic|heix)/.test(at(8, 4))) return { type: "image/avif", as: "drawn" };
  if (bytes.length >= 6 && bytes.readUInt32LE(0) === 0x00010000) return { type: "image/x-icon", as: "drawn" };
  const head = bytes.subarray(0, 4096).toString("utf8").replace(/^﻿/, "");
  if (/<svg[\s>]/i.test(head) || (/^\s*(?:<\?xml|<!--|<!doctype)/i.test(head) && /<svg[\s>]/i.test(bytes.subarray(0, 65_536).toString("utf8")))) return { type: "image/svg+xml", as: "drawn" };
  return null;
}
// Its size in pixels ({ width, height }), null for one that does not say it, or that is cut short.
function sizeOf(bytes) {
  try {
    return pictureSize(bytes);
  } catch {
    return null;
  }
}
// A JPEG's turn by its EXIF (1: as it is; 5 to 8 stand on their side).
function turnOf(bytes) {
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (marker === 0xe1 && bytes.subarray(at + 4, at + 10).toString("latin1") === "Exif\0\0") {
      const tiff = at + 10;
      if (tiff + 8 > bytes.length) return 1;
      const little = bytes.subarray(tiff, tiff + 2).toString("latin1") === "II";
      const u16 = (place) => (little ? bytes.readUInt16LE(place) : bytes.readUInt16BE(place));
      const u32 = (place) => (little ? bytes.readUInt32LE(place) : bytes.readUInt32BE(place));
      try {
        const first = tiff + u32(tiff + 4);
        const count = u16(first);
        for (let entry = first + 2; entry < first + 2 + count * 12; entry += 12) if (u16(entry) === 0x0112) return u16(entry + 8) || 1;
      } catch {}
      return 1;
    }
    if (marker === 0xda || marker === 0xd9) break;
    at += 2 + length;
  }
  return 1;
}
// What a data: address of a picture holds (its bytes), or null. (Cut at its comma, no pattern run over the whole: it comes from a
// page, megabytes of it.)
function dataBytes(src) {
  const comma = src.indexOf(",");
  const head = comma > 0 && comma < 300 ? src.slice(0, comma) : "";
  if (!/^data:image\//i.test(head)) return null;
  const rest = src.slice(comma + 1);
  try {
    if (!/;base64$/i.test(head.trim())) return Buffer.from(decodeURIComponent(rest), "utf8");
    return Buffer.from(rest.includes("%") ? decodeURIComponent(rest) : rest, "base64");
  } catch {
    return null;
  }
}

/**
 * The job's result (job.mjs, `dialected`: { html, text, refs, formulas }) with its pictures made bytes: { html, text, notes }.
 * `pictureOf(src, { wiki })`: the path of the document's picture a reference names (as its page serves it: by its resource rules),
 * or null. `charts(refs, { deadline })`: for the charts (their refs: { index } on a whole page, { at } in a selection, at most CHARTS_MOST), { bytes (a
 * PNG), density } or null each, in their order, none more taken past its `deadline`. `browser`: whether this machine has a Chrome or Edge. `budget`: the clipboard's
 * (its Word HTML none). `deadline`: the time (Date.now()) by which the pictures are done. `media({ bytes, type })`: the address a
 * picture made bytes is written at (a Word document's: the mark of its place in a table of them, rich/word.mjs), its data: address by
 * default. In the Word dialect the formulas are those Word does not read (dialect.mjs), each its picture as the clipboard's.
 */
export async function materialized(result, { dialect = "clipboard", lang = result.lang ?? "", pictureOf = async () => null, charts = async () => [], browser = pictureBrowser(), budget = CLIPBOARD_BUDGET, deadline = Date.now() + PICTURES_TIME, media = null } = {}) {
  const word = dialect === "word";
  const english = /^en(?:-|$)/i.test(lang);
  const notes = { pictures: 0, overBudget: 0, chartsAsTables: 0, formulasAsText: 0, picturesAsNames: 0, remote: 0 };
  const refs = result.refs ?? [];
  const formulas = result.formulas ?? [];
  let left = word ? Infinity : budget;
  const fits = (bytes) => {
    const weight = Math.ceil(bytes.length / 3) * 4;
    if (weight > left) return false;
    left -= weight;
    return true;
  };
  // A marker's alt (as the serializer wrote it in the attribute: & and " escaped) as text between tags.
  const textOf = (alt) => alt.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const named = (alt, ref) => `[${english ? "Image" : "图片"}${english ? ": " : "："}${textOf(alt) || escapeMarkup(ref?.name || (english ? "untitled" : "未命名"))}]`;
  const shownAt = ({ width, height }, density = 1, shown = null) => {
    let wide = width / density;
    let high = height / density;
    if (shown?.width) [wide, high] = [shown.width, shown.height ?? (high * shown.width) / wide];
    else if (shown?.height) [wide, high] = [(wide * shown.height) / high, shown.height];
    const scale = Math.min(1, (word ? WORD_WIDEST : SHOWN_WIDEST) / wide);
    return { width: Math.max(1, Math.round(wide * scale)), height: Math.max(1, Math.round(high * scale)) };
  };
  const addressOf = (bytes, type) => (media ? escapeMarkup(String(media({ bytes, type }))) : `data:${type};base64,${bytes.toString("base64")}`);
  const pictured = ({ bytes, type }, alt, size, style = "") => `<img src="${addressOf(bytes, type)}" alt="${alt}"${size ? ` width="${size.width}" height="${size.height}"` : ""}${style ? ` style="${style}"` : ""}>`;

  // ---------- the charts and the formulas, taken at once ----------
  const chartRefs = refs.map((ref, at) => ({ ref, at })).filter(({ ref }) => ref.kind === "chart");
  const asked = browser ? chartRefs.slice(0, CHARTS_MOST) : [];
  const drawn = browser ? formulas.map((formula, at) => ({ formula, at })).filter(({ formula }) => formula.html).slice(0, FORMULAS_MOST) : [];
  const [chartShots, formulaShots] = await Promise.all([
    asked.length ? before(Promise.resolve().then(() => charts(asked.map(({ ref }) => ref), { deadline: deadline - SETTLING })).catch(() => []), deadline, []) : [],
    drawn.length ? before(katexStyle().then((css) => formulaPictures(drawn.map(({ formula }) => formula), { css, deadline: deadline - SETTLING })).catch(() => []), deadline, []) : [],
  ]);
  const chartOf = new Map(asked.map(({ at }, index) => [at, chartShots?.[index] ?? null]));
  const formulaOf = new Map(drawn.map(({ at }, index) => [at, formulaShots?.[index] ?? null]));

  // ---------- the images, read (and drawn again) a few at a time, in the order they stand ----------
  // The order they are met in: the charts' stand-ins' images where a chart has no picture.
  const order = [];
  const met = new Set();
  const meet = (html) => {
    for (const [, kind, at] of html.matchAll(MARKER)) {
      const index = Number(at);
      if (met.has(`${kind}:${index}`)) continue;
      met.add(`${kind}:${index}`);
      if (kind === "image" && order.length < IMAGES_MOST) order.push(index);
      else if (kind === "chart" && !chartOf.get(index) && typeof refs[index]?.html === "string") meet(refs[index].html);
    }
  };
  meet(result.html);
  // (One no chart's stand-in was met for, its chart's picture taken and then finding no room: read by itself when it is met.)
  const ordered = new Set(order);
  let alone = 0;
  const read = new Map(); // ref's index -> { bytes, type, width, height } | { name: true } | { remote: src }, until it is put in (a few held at once)
  let next = 0;
  async function readImage(ref) {
    const src = String(ref?.src ?? "");
    // (An address of this computer's is no picture of the web: its document's file, where it is one its page serves.)
    const kept = /^https?:/i.test(src.trim()) ? keptLink(src.trim()) : null;
    if (kept) return { remote: kept };
    let bytes = null;
    if (/^\s*data:/i.test(src)) bytes = dataBytes(src.trim());
    else {
      // Too big to carry, no room or no time left: never read. (With a browser one may be drawn again smaller, while there is room for any.)
      if (Date.now() > deadline) return { name: true, heavy: true };
      const most = left < 1024 ? 0 : Math.min(PICTURE_MOST, browser ? Infinity : left);
      const found = await fileBytes(() => Promise.resolve().then(() => pictureOf(src, { wiki: Boolean(ref?.wiki) })).catch(() => null), most);
      if (found?.heavy) return { name: true, heavy: true };
      bytes = found?.bytes ?? null;
    }
    if (!bytes?.length) return { name: true };
    const kind = sniffed(bytes);
    if (!kind) return { name: true };
    const size = sizeOf(bytes);
    const turned = kind.type === "image/jpeg" ? turnOf(bytes) : 1;
    const upright = size && turned >= 5 ? { width: size.height, height: size.width } : size;
    return { bytes, type: kind.type, ...(upright ?? {}), kind, turned };
  }
  async function readNext() {
    const chunk = order.slice(next, next + CHUNK).filter((index) => !read.has(index));
    next += CHUNK;
    await readSome(chunk);
  }
  async function readSome(chunk) {
    const found = await Promise.all(chunk.map((index) => readImage(refs[index])));
    const again = [];
    found.forEach((picture, at) => {
      if (!picture.bytes) return;
      const pixels = (picture.width ?? 0) * (picture.height ?? 0);
      const redraw = picture.kind.as === "drawn" || (picture.type !== "image/gif" && ((picture.width ?? 0) > CARRIED_WIDEST || picture.turned > 1));
      if (redraw && browser && picture.bytes.length <= RECODED_MOST && pixels <= RECODED_PIXELS && Date.now() < deadline) again.push({ at, picture });
      else if (redraw && word && picture.kind.as === "drawn") found[at] = { name: true };
    });
    if (again.length) {
      const made = await before(recodedPictures(again.map(({ picture }) => ({ bytes: picture.bytes, type: picture.type, widest: CARRIED_WIDEST, lossy: Boolean(picture.kind.lossy) }))).catch(() => []), deadline, []);
      again.forEach(({ at, picture }, index) => {
        const drawn = made[index];
        if (drawn?.bytes) found[at] = { bytes: drawn.bytes, type: drawn.type, width: picture.width ?? drawn.width, height: picture.height ?? drawn.height, kind: picture.kind };
        else if (word && picture.kind.as === "drawn") found[at] = { name: true };
      });
    }
    chunk.forEach((index, at) => read.set(index, found[at]));
  }
  const imageAt = async (index) => {
    if (!read.has(index) && ordered.has(index)) while (!read.has(index) && next < order.length) await readNext();
    else if (!read.has(index) && order.length + alone < IMAGES_MOST) {
      alone += 1;
      await readSome([index]); // none after it read ahead for it, to be held until each is put in
    }
    const picture = read.get(index) ?? { name: true, heavy: true };
    read.set(index, { name: true });
    return picture;
  };

  // ---------- each put where it stands ----------
  const put = new Set();
  const fill = async (html) => {
    let out = "";
    let last = 0;
    // A chart alone in its paragraph that has no picture: its stand-in takes the paragraph's place.
    const lines = [...html.matchAll(CHART_LINE)].map((match) => ({ from: match.index, to: match.index + match[0].length, index: Number(match[1]) }));
    for (const match of html.matchAll(MARKER)) {
      const [whole, kind, at, alt] = match;
      const index = Number(at);
      let from = match.index;
      let to = match.index + whole.length;
      if (from < last) continue;
      const again = put.has(`${kind}:${index}`);
      put.add(`${kind}:${index}`);
      let made = "";
      if (again) made = kind === "image" ? named(alt, refs[index]) : textOf(alt);
      else if (kind === "image") {
        const picture = await imageAt(index);
        const ref = refs[index];
        if (picture.remote) {
          notes.remote += 1;
          made = word ? `<a href="${escapeMarkup(picture.remote)}">${english ? "Image: " : "图片："}${textOf(alt) || escapeMarkup(ref?.name ?? "")}</a>` : `<img src="${escapeMarkup(picture.remote)}" alt="${alt}"${ref?.shown?.width ? ` width="${Math.min(SHOWN_WIDEST, ref.shown.width)}"` : ""} style="max-width:100%">`;
        } else if (picture.bytes && fits(picture.bytes)) {
          notes.pictures += 1;
          made = pictured(picture, alt, picture.width && picture.height ? shownAt(picture, 1, ref?.shown) : null, "max-width:100%;height:auto");
        } else {
          if (picture.bytes || picture.heavy) notes.overBudget += 1;
          else notes.picturesAsNames += 1;
          made = named(alt, ref);
        }
      } else if (kind === "chart") {
        const ref = refs[index];
        const shot = chartOf.get(index);
        const size = shot?.bytes ? sizeOf(shot.bytes) : null;
        if (size && fits(shot.bytes)) {
          notes.pictures += 1;
          made = pictured({ bytes: shot.bytes, type: "image/png" }, alt, shownAt(size, shot.density ?? 1), "max-width:100%;height:auto");
        } else {
          notes.chartsAsTables += 1;
          const line = lines.find((each) => each.index === index && each.from <= from && each.to >= to);
          if (line) ({ from, to } = line);
          made = typeof ref?.html === "string" && ref.html ? await fill(ref.html) : line ? "" : escapeMarkup(ref?.title ?? "");
        }
      } else {
        const formula = formulas[index];
        const shot = formulaOf.get(index);
        // (Its room taken once: fits() takes it from what is left each time it is asked.)
        const fitting = Boolean(shot?.bytes) && fits(shot.bytes);
        if (fitting && formula.display) made = pictured({ bytes: shot.bytes, type: "image/png" }, alt, { width: shot.width, height: shot.height }, "max-width:100%;height:auto");
        else if (fitting) {
          const em = (px) => String(Math.round((px / WORDS) * 1000) / 1000);
          const depth = shot.depth ?? 0;
          made = pictured({ bytes: shot.bytes, type: "image/png" }, alt, { width: shot.width, height: shot.height }, `height:${em(shot.height)}em;width:auto;vertical-align:${depth ? `-${em(depth)}em` : "baseline"}`);
          if (!word && depth) made = `<span style="mso-text-raise:-${Math.round(depth * 0.75 * 100) / 100}pt">${made}</span>`;
        } else {
          notes.formulasAsText += 1;
          made = escapeMarkup(formula?.words ?? "");
        }
      }
      out += html.slice(last, from) + made;
      last = to;
    }
    return out + html.slice(last);
  };
  const html = await fill(result.html);
  return { html, text: result.text ?? "", notes };
}
