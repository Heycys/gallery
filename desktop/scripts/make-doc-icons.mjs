#!/usr/bin/env node
// Usage: node desktop/scripts/make-doc-icons.mjs [--out desktop/build/doc-icons] [--preview <folder>]
//
// Makes the document icons of the file types the system offers Gallery for (docs/desktop.md "Opening files from the system",
// **Document icons**): one design, nine formats (file-types.mjs TYPE_ICONS: the extensions of one format share its icon). Each is a
// white page with a folded corner, the format's own drawing in the middle (braces for JSON, braces round lines for JSON Lines, a grid
// for CSV, columns of dashes for TSV, lines for text, indented items for YAML, a line of events for a log, M and an arrow for
// Markdown, angle brackets for HTML), and at the bottom the format's short name and Gallery's own mark (the app icon's tile). The
// format is told by the drawing, never by a colour: every icon is black and white. Three cuts, by size:
//   small (16 to 32 pixels)   the page and a bolder, simpler drawing; nothing else (a name or a mark would only be a smudge there)
//   middle (40 to 64)         the page and the drawing, its lines a whole number of pixels; at 64 the mark too
//   large (from 96)           the page, the drawing, the short name and the mark
// Each size is drawn from the vector at its own size. Written beside the app icon's, the way make-icons.mjs writes those (Chrome
// renders, the files are written by hand):
//   <name>.ico   Windows: 16, 20, 24, 32, 40, 48, 64, 128 and 256 (what each type's DefaultIcon names; the installer carries them
//                in resources\doc-icons)
//   <name>.icns  macOS: 16 to 1024 with the Retina sizes (what Info.plist's CFBundleTypeIconFile names; electron-builder copies
//                them into the app's Resources)
// --preview <folder> also writes there the SVG of each icon and cut and a page that shows them all (index.html: every size on a
// light and a dark ground, and the way Explorer's and Finder's list and icon views show them), with the pictures inside it, so that
// it opens anywhere. Run again whenever the drawing changes, and commit the .ico and .icns files.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ICNS_CHUNKS, ICO_SIZES, openDrawing, writeIcns, writeIco } from "./make-icons.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, "..");

/** The nine formats: the icon's name (file-types.mjs TYPE_ICONS), the short name drawn on it, the name the preview gives it. */
export const DOC_ICONS = Object.freeze([
  { name: "markdown", label: "MD", title: "Markdown", sample: "笔记.md" },
  { name: "html", label: "HTML", title: "HTML", sample: "首页.html" },
  { name: "csv", label: "CSV", title: "CSV", sample: "销量.csv" },
  { name: "tsv", label: "TSV", title: "TSV", sample: "导出.tsv" },
  { name: "json", label: "JSON", title: "JSON", sample: "config.json" },
  { name: "jsonl", label: "JSONL", title: "JSON Lines", sample: "events.jsonl" },
  { name: "yaml", label: "YAML", title: "YAML", sample: "site.yaml" },
  { name: "txt", label: "TXT", title: "Text", sample: "说明.txt" },
  { name: "log", label: "LOG", title: "Log", sample: "server.log" },
]);

const INK = "#242424";
const LABEL = "#4a4a4a";

/** The cut for a size in pixels. */
export const cutFor = (size) => (size <= 32 ? "small" : size <= 64 ? "middle" : "large");

// ---------- the drawings, each in a box of 100 (strokes with round ends) ----------
/** [paths, round dots [x, y, r]] of each format, in each cut. */
const DRAWINGS = {
  markdown: () => ({ paths: ["M8 76V26L29 53L50 26V76", "M75 26V74", "M60 59L75 75L90 59"] }),
  html: () => ({ paths: ["M30 26L7 50L30 74", "M60 17L40 83", "M70 26L93 50L70 74"] }),
  json: () => ({ paths: [brace(38, 24, 12, 12, 88), brace(62, 76, 88, 12, 88)] }),
  jsonl: (cut) => ({ paths: [brace(26, 14, 3, 12, 88), brace(74, 86, 97, 12, 88), ...(cut === "small" ? ["M38 32H62", "M38 68H62"] : ["M38 28H62", "M38 50H62", "M38 72H62"])] }),
  csv: (cut) => ({ paths: [roundRect(7, 15, 86, 70, 11), ...(cut === "small" ? ["M7 50H93", "M50 15V85"] : ["M7 38.3H93", "M7 61.7H93", "M35.7 15V85", "M64.3 15V85"])] }),
  tsv: (cut) => ({ paths: cut === "small"
    ? ["M8 22H36", "M64 22H92", "M8 50H36", "M64 50H92", "M8 78H36", "M64 78H92"]
    : ["M8 26H25", "M41.5 26H58.5", "M75 26H92", "M8 50H25", "M41.5 50H58.5", "M75 50H92", "M8 74H25", "M41.5 74H58.5", "M75 74H92"] }),
  yaml: (cut) => ({ paths: cut === "small"
    ? ["M8 22H58", "M30 50H92", "M30 78H80"]
    : ["M8 22H58", "M26 50H30", "M44 50H92", "M26 78H30", "M44 78H80"] }),
  txt: (cut) => ({ paths: cut === "small" ? ["M8 22H92", "M8 50H92", "M8 78H62"] : ["M8 19H92", "M8 39.7H92", "M8 60.3H92", "M8 81H60"] }),
  log: (cut) => (cut === "small"
    ? { paths: ["M10 16V84", "M34 22H92", "M34 50H76", "M34 78H86"] }
    : { paths: ["M16 22V78", "M40 22H92", "M40 50H78", "M40 78H86"], dots: [[16, 22, 9.5], [16, 50, 9.5], [16, 78, 9.5]] }),
};

/** A curly brace from (top) to (bottom): `outer` is where its ends are, `inner` its body, `tip` its point (left of inner: "{", right: "}"). */
function brace(outer, inner, tip, top, bottom) {
  const mid = (top + bottom) / 2;
  const turn = Math.sign(inner - outer) * Math.min(Math.abs(inner - outer), 12);
  const lean = (tip - inner) / 2;
  return [
    `M${outer} ${top}`, `C${outer + turn * 0.9} ${top} ${inner} ${top + 3} ${inner} ${top + 14}`,
    `V${mid - 12}`, `C${inner} ${mid - 4} ${inner + lean} ${mid} ${tip} ${mid}`,
    `C${inner + lean} ${mid} ${inner} ${mid + 4} ${inner} ${mid + 12}`,
    `V${bottom - 14}`, `C${inner} ${bottom - 3} ${outer + turn * 0.9} ${bottom} ${outer} ${bottom}`,
  ].join("");
}

/** A rounded rectangle as one path. */
function roundRect(x, y, w, h, r) {
  return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
}

// ---------- the short names: letters drawn as single strokes, cap height 10 (no font: the same on every machine) ----------
const LETTERS = {
  A: [8, "M0 10L4 0L8 10M1.5 6.4H6.5"],
  C: [8.83, "M8.83 1.79A5 5 0 1 0 8.83 8.21"],
  D: [7.6, "M0 0V10H2.6C5.4 10 7.6 7.8 7.6 5C7.6 2.2 5.4 0 2.6 0Z"],
  G: [10, "M8.83 1.79A5 5 0 1 0 10 5H6.2"],
  H: [7.2, "M0 0V10M7.2 0V10M0 5H7.2"],
  J: [5.6, "M5.6 0V6.9C5.6 8.8 4.4 10 2.8 10C1.4 10 0.4 9.2 0 8"],
  L: [6, "M0 0V10H6"],
  M: [8.4, "M0 10V0L4.2 6.4L8.4 0V10"],
  N: [7.4, "M0 10V0L7.4 10V0"],
  O: [9.6, "M4.8 0C7.45 0 9.6 2.24 9.6 5C9.6 7.76 7.45 10 4.8 10C2.15 10 0 7.76 0 5C0 2.24 2.15 0 4.8 0Z"],
  S: [7, "M6.6 1.6C6 0.6 4.9 0 3.6 0C1.8 0 0.5 1.1 0.5 2.6C0.5 4.2 1.8 4.7 3.5 5.1C5.3 5.5 6.8 6.1 6.8 7.6C6.8 9 5.4 10 3.5 10C2 10 0.8 9.4 0.2 8.3"],
  T: [7.2, "M0 0H7.2M3.6 0V10"],
  V: [7.6, "M0 0L3.8 10L7.6 0"],
  X: [7.4, "M0 0L7.4 10M7.4 0L0 10"],
  Y: [7.6, "M0 0L3.8 5.2L7.6 0M3.8 5.2V10"],
};
const TRACKING = 3;

/** The width of a short name, in units of its cap height (10). */
export const labelWidth = (text) => [...text].reduce((sum, letter) => sum + LETTERS[letter][0], 0) + TRACKING * (text.length - 1);

/** The short name as SVG: its left at x, its cap top at y, cap height `cap`. */
function label(text, x, y, cap) {
  const scale = cap / 10;
  let at = 0;
  const parts = [];
  for (const letter of text) {
    const [width, d] = LETTERS[letter];
    parts.push(`<path transform="translate(${at} 0)" d="${d}"/>`);
    at += width + TRACKING;
  }
  return `<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="${LABEL}" stroke-width="${(cap * 0.2) / scale}" stroke-linecap="round" stroke-linejoin="round">${parts.join("")}</g>`;
}

// ---------- the page ----------
/**
 * Each cut's page (on a canvas of 256), drawing box, line widths and what it carries. `px` is the size drawn: the outline is one
 * pixel up to 128, the drawing's lines are a number of pixels in the small and middle cuts, and the mark is there from 64 pixels, the
 * short name from 96 (smaller, each would only be a smudge).
 */
function layout(cut, px) {
  const pixel = 256 / px;
  const mark = px >= 64;
  if (cut === "small") {
    const stroke = px <= 16 ? 1.5 : px <= 20 ? 1.75 : px <= 24 ? 2 : 2.5;
    return { page: { l: 30, r: 226, t: 4, b: 252, radius: 26, ear: 70 }, outline: pixel, edge: "#8c8c8c", flap: "#dddddd", glyph: { cx: 128, cy: 148, size: 150, stroke: stroke * pixel }, mark: null, label: null };
  }
  if (cut === "middle") {
    const stroke = px <= 40 ? 2 : px <= 48 ? 2.25 : 2.75;
    return { page: { l: 38, r: 218, t: 10, b: 246, radius: 20, ear: 56 }, outline: pixel, edge: "#a6a6a6", flap: "#e6e6e6", glyph: { cx: 128, cy: mark ? 114 : 132, size: mark ? 104 : 116, stroke: stroke * pixel }, mark: mark ? { x: 168, y: 190, size: 34 } : null, label: null };
  }
  return { page: { l: 40, r: 216, t: 12, b: 244, radius: 18, ear: 52 }, outline: Math.max(2, Math.min(pixel, 2.5)), edge: "#bcbcbc", flap: "#eeeeee", glyph: { cx: 128, cy: 110, size: 88, stroke: 7.5 }, mark: { x: 167, y: 190, size: 29 }, label: px >= 96 ? { x: 61, y: 196, cap: 17 } : null };
}

/** Gallery's mark: the app icon's tile (desktop/build/icon.svg), drawn at x, y in a square of `size`. */
function mark(appSvg, x, y, size) {
  const inner = appSvg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 512 512">${inner}</svg>`;
}

/** The SVG of the icon `name` in cut `cut`, as drawn at `px` pixels. */
export function docSvg(name, cut, px, appSvg) {
  const icon = DOC_ICONS.find((one) => one.name === name);
  if (!icon) throw new Error(`no document icon ${name}`);
  const { page, outline, edge, flap, glyph, mark: badge, label: text } = layout(cut, px);
  const { l, r, t, b, radius, ear } = page;
  const fold = Math.round(ear * 0.28);
  const body = `M${l + radius} ${t}H${r - ear}L${r} ${t + ear}V${b - radius}A${radius} ${radius} 0 0 1 ${r - radius} ${b}H${l + radius}A${radius} ${radius} 0 0 1 ${l} ${b - radius}V${t + radius}A${radius} ${radius} 0 0 1 ${l + radius} ${t}Z`;
  const flapPath = `M${r - ear} ${t}V${t + ear - fold}Q${r - ear} ${t + ear} ${r - ear + fold} ${t + ear}H${r}Z`;
  const drawing = DRAWINGS[name](cut);
  const scale = glyph.size / 100;
  const g = `<g transform="translate(${glyph.cx - glyph.size / 2} ${glyph.cy - glyph.size / 2}) scale(${scale})" fill="none" stroke="${INK}" stroke-width="${glyph.stroke / scale}" stroke-linecap="round" stroke-linejoin="round">`
    + drawing.paths.map((d) => `<path d="${d}"/>`).join("")
    + (drawing.dots ?? []).map(([x, y, rr]) => `<circle cx="${x}" cy="${y}" r="${rr}" fill="${INK}" stroke="none"/>`).join("")
    + "</g>";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">`,
    `<path d="${body}" fill="#ffffff" stroke="${edge}" stroke-width="${outline}" stroke-linejoin="round"/>`,
    `<path d="${flapPath}" fill="${flap}" stroke="${edge}" stroke-width="${outline}" stroke-linejoin="round"/>`,
    g,
    text ? label(icon.label, text.x, text.y, text.cap) : "",
    badge ? mark(appSvg, badge.x, badge.y, badge.size) : "",
    "</svg>",
  ].join("");
}

/** The SVG of `name` as drawn at `px` pixels (its cut chosen by the size). */
export const svgAt = (name, px, appSvg) => docSvg(name, cutFor(px), px, appSvg);

/** The page of the preview: every icon at each size on a light and a dark ground, and Explorer's and Finder's views of them. */
function previewPage(pictures) {
  const img = (name, px, shown = px) => `<img src="data:image/png;base64,${pictures[name][px].toString("base64")}" width="${shown}" height="${shown}" alt="">`;
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const grid = (theme) => `<section class="ground ${theme}"><h2>${theme === "light" ? "浅色底" : "深色底"}：每个尺寸都按自己的大小画（16–32 小图，40–64 中图，64 起加标识，96 起加格式名）</h2><table><tr><th></th>${sizes.map((px) => `<th>${px}</th>`).join("")}</tr>${DOC_ICONS.map((icon) => `<tr><th>${icon.title}</th>${sizes.map((px) => `<td>${img(icon.name, px)}</td>`).join("")}</tr>`).join("")}</table></section>`;
  const explorerList = (theme) => `<div class="win ${theme}"><div class="bar">资源管理器 · 详细信息（100% 缩放，16 像素）</div><table class="list"><tr><th>名称</th><th>类型</th></tr>${DOC_ICONS.map((icon) => `<tr><td>${img(icon.name, 16)}<span>${icon.sample}</span></td><td>${icon.title} 文件</td></tr>`).join("")}</table></div>`;
  const explorerLarge = (theme) => `<div class="win ${theme}"><div class="bar">资源管理器 · 大图标（96 像素，取 256 缩小）</div><div class="tiles">${DOC_ICONS.map((icon) => `<figure>${img(icon.name, 256, 96)}<figcaption>${icon.sample}</figcaption></figure>`).join("")}</div></div>`;
  const finderList = (theme) => `<div class="mac ${theme}"><div class="bar">访达 · 列表（Retina：16 点取 32 像素）</div><table class="list">${DOC_ICONS.map((icon) => `<tr><td>${img(icon.name, 32, 16)}<span>${icon.sample}</span></td></tr>`).join("")}</table></div>`;
  const finderIcons = (theme) => `<div class="mac ${theme}"><div class="bar">访达 · 图标（64 点取 128 像素）</div><div class="tiles">${DOC_ICONS.map((icon) => `<figure>${img(icon.name, 128, 64)}<figcaption>${icon.sample}</figcaption></figure>`).join("")}</div></div>`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>Gallery 文档图标</title>
<style>
body { margin: 0; padding: 32px; font: 14px/1.5 -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: #1f1f1f; background: #f5f5f4; }
h1 { font-size: 22px; margin: 0 0 6px; } h2 { font-size: 14px; font-weight: 500; margin: 0 0 12px; } p { margin: 0 0 20px; color: #555; max-width: 880px; }
.ground { padding: 20px; border-radius: 12px; margin-bottom: 20px; overflow-x: auto; }
.ground.light { background: #ffffff; } .ground.dark { background: #1e1e1e; color: #e8e8e8; }
.ground table { border-collapse: collapse; } .ground th { font-weight: 400; font-size: 12px; color: #888; padding: 4px 10px; text-align: left; }
.ground td { padding: 6px 10px; vertical-align: middle; } .ground img { display: block; image-rendering: pixelated; }
.views { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; margin-bottom: 20px; }
.win, .mac { border-radius: 10px; overflow: hidden; } .bar { font-size: 12px; padding: 8px 12px; }
.win.light { background: #ffffff; color: #1f1f1f; } .win.light .bar { background: #f3f3f3; }
.win.dark { background: #191919; color: #f0f0f0; } .win.dark .bar { background: #202020; }
.mac.light { background: #ffffff; color: #1f1f1f; } .mac.light .bar { background: #ececec; }
.mac.dark { background: #1e1e1e; color: #e6e6e6; } .mac.dark .bar { background: #2a2a2a; }
.list { border-collapse: collapse; width: 100%; font-size: 12px; } .list th { text-align: left; font-weight: 400; color: #888; padding: 4px 12px; }
.list td { padding: 3px 12px; } .list td:first-child { display: flex; align-items: center; gap: 6px; } .list img { flex: none; }
.win.light .list tr:nth-child(3) td { background: #cce8ff; } .win.dark .list tr:nth-child(3) td { background: #0f3d5f; }
.tiles { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px; } figure { margin: 0; width: 110px; text-align: center; font-size: 12px; }
figure img { display: block; margin: 0 auto 4px; } .mac figure { width: 90px; }
</style></head><body>
<h1>Gallery 文档图标（0.5.2）</h1>
<p>九种格式一套设计：白色的页面，右上角折起；中间的图形区分格式（花括号是 JSON，花括号里带几行是 JSON Lines，网格是 CSV，几列短横是 TSV，几行字是文本，带缩进的条目是 YAML，一串事件是日志，M 加箭头是 Markdown，尖括号是 HTML）；大图左下角写格式名，右下角是 Gallery 的标识（应用图标那块深色方块）。只用黑白，不靠颜色区分。16 到 48 像素只留页面和加粗、简化的图形；64 像素起加上标识；96 像素起再加格式名。每个尺寸都按自己的大小从矢量画，不是从大图缩下来的。图标的 SVG 在 svg/ 里（每种格式三个：small、middle、large）。</p>
${grid("light")}${grid("dark")}
<div class="views">${explorerList("light")}${explorerList("dark")}${explorerLarge("light")}${explorerLarge("dark")}${finderList("light")}${finderList("dark")}${finderIcons("light")}${finderIcons("dark")}</div>
</body></html>
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flag = (name, fallback) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? fallback : path.resolve(process.argv[at + 1]); };
  const out = flag("out", path.join(desktop, "build", "doc-icons"));
  const preview = flag("preview", null);
  const appSvg = fs.readFileSync(path.join(desktop, "build", "icon.svg"), "utf8");
  fs.mkdirSync(out, { recursive: true });
  const drawing = await openDrawing();
  const pictures = {};
  try {
    for (const { name } of DOC_ICONS) {
      pictures[name] = {};
      const ico = [];
      for (const size of ICO_SIZES) {
        const image = await drawing.draw(svgAt(name, size, appSvg), size);
        ico.push(image);
        pictures[name][size] = image.png;
      }
      fs.writeFileSync(path.join(out, `${name}.ico`), writeIco(ico));
      const chunks = [];
      for (const [type, size] of ICNS_CHUNKS) chunks.push([type, (await drawing.draw(svgAt(name, size, appSvg), size, { shadow: size >= 64 })).png]);
      fs.writeFileSync(path.join(out, `${name}.icns`), writeIcns(chunks));
      console.log(`${name}.ico ${name}.icns`);
    }
  } finally {
    await drawing.close();
  }
  if (preview) {
    fs.mkdirSync(path.join(preview, "svg"), { recursive: true });
    for (const { name } of DOC_ICONS) {
      for (const [cut, px] of [["small", 16], ["middle", 48], ["large", 256]]) fs.writeFileSync(path.join(preview, "svg", `${name}-${cut}.svg`), `${docSvg(name, cut, px, appSvg)}\n`);
    }
    fs.writeFileSync(path.join(preview, "index.html"), previewPage(pictures));
    console.log(`preview: ${path.join(preview, "index.html")}`);
  }
}
