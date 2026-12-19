import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { PURPOSE, resolveResource } from "../../src/core/resources.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { diskFiles } from "../../src/shared/disk-files.mjs";

// 复制为富文本's last step (src/transfer/rich/dialect.mjs, materialize.mjs; docs/workbench.md "Import and export"): the conversion
// worker's portable HTML made the clipboard's dialect (and Word's HTML), its pictures bytes: the document's own files alone (a
// `../` out of its root, a link of the disk that leads out of it read never, written as "[图片：名字]"), a picture of the web
// left at its address in the clipboard and a link in Word, 20 MB in all at most, each chart and formula its picture where the
// machine has a Chrome or Edge, else the chart's data table and the formula's $TeX$; the notes' counts of each. The browser's
// part is run where one is found (findBrowser), and always as where none is (GALLERY_BROWSER a file there is not).

const { richJob } = await import("../../src/transfer/rich/job.mjs");
const { CARRIED_WIDEST, CLIPBOARD_BUDGET, SHOWN_WIDEST, WORD_WIDEST, materialized } = await import("../../src/transfer/rich/materialize.mjs");
const { MARKER } = await import("../../src/transfer/rich/dialect.mjs");
const { decodedName, keptLink } = await import("../../src/transfer/rich/normalize.mjs");
const { galleryChartsPage } = await import("../../src/server/gallery-export.mjs");
const { CARD_FILES_MOST, showCardFiles } = await import("../../src/render/report-html.mjs");
const { pictureSize } = await import("../../src/render/picture-sizes.mjs");
const { findBrowser, closeSharedBrowser } = await import("../../src/transfer/browser.mjs");

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-rich-materialize-")));
const root = path.join(temporary, "项目");
const outside = path.join(temporary, "别处");
for (const folder of [path.join(root, "docs", "assets"), path.join(root, "figures"), outside]) await fs.mkdir(folder, { recursive: true });

// A PNG of `width` × `height` pixels of one colour (nothing of it compressed away: `noise` random bytes, so that it weighs).
function pngOf(width, height, { noise = false } = {}) {
  const rows = Buffer.alloc((width * 3 + 1) * height, 0x88);
  if (noise) for (let at = 0; at < rows.length; at++) rows[at] = (at * 2654435761 + (at >> 7) * 97) & 0xff;
  for (let row = 0; row < height; row++) rows[row * (width * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: noise ? 0 : 6 })), chunk("IEND", Buffer.alloc(0))]);
}
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const WEBP = Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA", "base64");
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="#4a7"/></svg>`;
const files = {
  "docs/assets/a.png": pngOf(60, 30),
  "docs/assets/anim.gif": GIF,
  "docs/assets/photo.webp": WEBP,
  "docs/assets/draw.svg": SVG,
  "docs/assets/wide.png": pngOf(CARRIED_WIDEST + 1000, 30),
  "docs/assets/not-a-picture.png": "these are words",
  "figures/b c.png": pngOf(1000, 500),
  "../别处/secret.png": pngOf(9, 9),
};
for (const [name, bytes] of Object.entries(files)) await fs.writeFile(path.join(root, ...name.split("/")), bytes);
// A folder inside the root that is a link out of it (a junction on Windows: no right of its own asked).
const linked = await fs.symlink(outside, path.join(root, "docs", "assets", "out"), "junction").then(() => true, () => false);

const place = { fileId: "doc", baseDir: path.join(root, "docs"), resourceRoot: root, sourcePath: path.join(root, "docs", "doc.html"), relativePath: "docs/doc.html" };
// The document's picture a reference names, as its page serves it (the route's: the resource rules, the real path held to the root).
const pictureOf = async (src) => {
  const found = resolveResource(place, src, PURPOSE.picture, diskFiles);
  return found.allowed ? found.path : null;
};

const page = (body) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>样例</title></head>
<body><main class="doc-page"><header class="doc-header"><h1 class="doc-title">样例</h1></header>
${body}
</main></body></html>`;
const image = (src, alt = "", more = "") => `<figure class="doc-image"><img src="${src}" alt="${alt}"${more}></figure>`;
const CHART = `<figure class="doc-figure"><h3>工时</h3><div data-doc-chart="bars"><script type="application/json">[{"名称":"甲","工时":3},{"名称":"乙","工时":5}]</script></div><figcaption>说明</figcaption></figure>`;
const FORMULA = String.raw`<p>质能 <span class="doc-math-inline">\(E=mc^2\)</span> 很有名。</p>`;
const FORMULA_BLOCK = String.raw`<div class="doc-math-block">\[\frac{a}{b}\]</div>`;

const convert = async (body, options = {}) => {
  const dialect = options.dialect ?? "clipboard";
  const result = await richJob({ source: page(body), place, dialect, dialected: true });
  return { result, ...(await materialized(result, { pictureOf, ...options, dialect })) };
};
const DRIVE = ["C:", "Users", "someone"].join("\\"); // a drive's path (a made-up one)
const count = (html, pattern) => [...html.matchAll(pattern)].length;
const bytesOf = (html, at = 0) => {
  const [, type, data] = [...html.matchAll(/<img src="data:([^;]+);base64,([^"]*)"/g)][at] ?? [];
  return type ? { type, bytes: Buffer.from(data, "base64") } : null;
};

// ---------- the document's files, and none outside its root ----------
{
  const body = [image("assets/a.png", "方块"), image("../figures/b%20c.png"), image("assets/anim.gif", "动图"), image("assets/gone.png", "没有的图"), image("assets/not-a-picture.png", "不是图"), image("../../别处/secret.png", "外面的图"), image(`${DRIVE}\\secret.png`), image("file:///etc/passwd.png", "文件地址")].join("\n");
  const { html, text, notes } = await convert(body, { browser: false });
  assert.equal(count(html, /<img src="data:image\/png;base64,/g), 2, "the document's PNGs, by a reference beside it and one up from it");
  assert.equal(count(html, /<img src="data:image\/gif;base64,/g), 1, "a GIF as it is (its frames kept)");
  assert.deepEqual(bytesOf(html, 0).bytes, files["docs/assets/a.png"], "the file's own bytes");
  assert.match(html, /alt="方块" width="60" height="30" style="max-width:100%;height:auto"/, "its words, and its size as the page shows it");
  assert.match(html, new RegExp(`width="${SHOWN_WIDEST}" height="${Math.round(SHOWN_WIDEST / 2)}"`), `a wider one at ${SHOWN_WIDEST} px, its height with it`);
  assert.ok(html.includes("[图片：没有的图]") && html.includes("[图片：不是图]") && html.includes("[图片：外面的图]") && html.includes("[图片：文件地址]"), `one there is none of, one whose bytes are no picture, one out of the root, a file: address: their names: ${html.slice(0, 2000)}`);
  assert.ok(html.includes("[图片：secret.png]"), "a Windows path's the last part of it alone");
  assert.deepEqual([notes.pictures, notes.picturesAsNames, notes.overBudget, notes.remote], [3, 5, 0, 0], JSON.stringify(notes));
  for (const said of [html, text]) assert.doesNotMatch(said, /someone|Users|etc|别处|C:\\|gallery-image/, "no path of this computer's in the HTML or the text, no mark left");
  assert.equal(resolveResource(place, "../../别处/secret.png", PURPOSE.picture, diskFiles).allowed, false, "refused by the rule");
}
if (linked) {
  const { html, notes } = await convert(image("assets/out/secret.png", "链接出去的"), { browser: false });
  assert.ok(html.includes("[图片：链接出去的]") && !html.includes("data:"), "a folder that is a link out of the root: never read");
  assert.equal(notes.picturesAsNames, 1);
}

// ---------- the offline page a whole page's charts are pictured on: no export's check stops it, and nothing out of the root is in it ----------
{
  const secret = files["../别处/secret.png"].toString("base64");
  const away = "../../别处/secret.png";
  const held = `<img src="${away}"><img src="assets/out/secret.png"><img src="${pathToFileURL(path.join(outside, "secret.png")).href}"><img srcset="${away} 1x"><div style="background:url('${away}')"></div><object data="${away}"></object><iframe src="${away}"></iframe>`;
  const file = path.join(root, "docs", "charts.html");
  await fs.writeFile(file, page(`${image("assets/gone.png", "没有的图")}${CHART.replace("<figcaption>", `${held}<img src="assets/a.png"><figcaption>`)}`));
  const charts = await galleryChartsPage({ place: makePlace({ fileId: "doc", folderId: "folder", baseDir: path.dirname(file), resourceRoot: root, sourcePath: file, relativePath: "docs/charts.html", locationRevision: "1" }), directory: temporary });
  assert.ok(charts.includes("data-doc-chart") && charts.includes(files["docs/assets/a.png"].toString("base64")), "made, its own picture in it");
  assert.ok(!charts.includes(secret), "none of the bytes of one out of the root, whatever names it");
}
// Of the document's files only its cards' and its styles' are in that page, within CARD_FILES_MOST: an image block, a file
// block's attachment and a table's picture out of every card never read (a document of a chart and 80 MB of attachments
// once took the server's heap past 2 GB, the page made in its thread).
{
  const photo = pngOf(300, 300, { noise: true });
  const attached = Buffer.alloc(3 * 1024 * 1024, 7);
  await fs.writeFile(path.join(root, "docs", "assets", "photo.png"), photo);
  await fs.writeFile(path.join(root, "docs", "assets", "big.bin"), attached);
  const placeOf = (name) => makePlace({ fileId: "doc", folderId: "folder", baseDir: path.join(root, "docs"), resourceRoot: root, sourcePath: path.join(root, "docs", name), relativePath: `docs/${name}`, locationRevision: "1" });
  const styled = (body) => page(body).replace("</head>", `<style>.doc-figure h3 { background: url("assets/anim.gif"); }</style></head>`);
  const card = CHART.replace("<figcaption>", '<img src="assets/a.png" alt=""><figcaption>');
  const others = `${image("assets/photo.png", "照片")}<figure class="doc-file"><a class="doc-file-link" href="assets/big.bin" download="big.bin"><span class="doc-file-name">big.bin</span></a><figcaption></figcaption></figure><table><tbody><tr><td><img src="assets/photo.png" alt=""></td></tr></tbody></table>`;
  await fs.writeFile(path.join(root, "docs", "light-charts.html"), styled(card));
  await fs.writeFile(path.join(root, "docs", "heavy-charts.html"), styled(`${others}${card}`));
  const light = await galleryChartsPage({ place: placeOf("light-charts.html"), directory: temporary });
  const heavy = await galleryChartsPage({ place: placeOf("heavy-charts.html"), directory: temporary });
  const held = (bytes) => heavy.includes(bytes.toString("base64").slice(0, 400));
  assert.ok(held(files["docs/assets/a.png"]) && held(GIF), "its card's own picture, and its style's");
  assert.ok(!held(photo) && !held(attached), "no picture or file of the document out of its cards");
  // (Their blocks' own scripts and styles in it, some 120 KB: the attachment alone is 4 MB as a data: address.)
  assert.ok(heavy.length - light.length < 512 * 1024, `no heavier than the page without them but for their blocks' kit: ${heavy.length - light.length} bytes more`);
  // At most CARD_FILES_MOST of them, in their order: what does not fit stays as written (nothing loads it).
  const shown = showCardFiles(styled(CHART.replace("<figcaption>", '<img src="assets/a.png" alt="小"><img src="assets/photo.png" alt="大"><figcaption>')), { place: placeOf("light-charts.html"), most: Math.ceil(files["docs/assets/a.png"].length / 3) * 4 + 2048 });
  assert.ok(shown.includes(files["docs/assets/a.png"].toString("base64")) && shown.includes('src="assets/photo.png"'), "the first that fits, the next as written");
  assert.ok(CARD_FILES_MOST >= 4 * 1024 * 1024 && CARD_FILES_MOST <= 16 * 1024 * 1024, `${CARD_FILES_MOST}`);
}

// ---------- names: never a route's last part, nor the bytes of a data: address ----------
assert.equal(decodedName(`${DRIVE}\\图 1.png`), "图 1.png");
assert.equal(decodedName("/~fp-abc/__gallery/folder/file/abcdefghijklmnopqrstuvwxy4?src=..%2Ffigures%2Fb%2520c.png&wiki=1"), "b%20c.png");
assert.equal(decodedName("/__gallery/edit/asset/abc?src=assets%2F%E5%9B%BE.png"), "图.png");
assert.equal(decodedName("data:image/png;base64,AAAA"), "");
// A link to this computer by any spelling of its address: none kept.
for (const href of ["http://[::ffff:127.0.0.1]:8080/x", "http://[::ffff:0.0.0.0]/", "http://[::1]/", "http://0x7f.1/x", "http://2130706433/", "http://localhost./a", "http:/127.0.0.1/x", "http://page.localhost/"]) assert.equal(keptLink(href), null, href);
assert.equal(keptLink("http://[2001:db8::7f00:1]/"), "http://[2001:db8::7f00:1]/", "another machine's kept");
assert.equal(decodedName("figs/a.png?v=2#x"), "a.png");

// ---------- a picture of the web, one written in the page ----------
{
  const remote = "https://example.com/pictures/one.png?size=2";
  const body = [image(remote, "网上的图"), image(`data:image/png;base64,${files["docs/assets/a.png"].toString("base64")}`, "写在里面的"), image("https://user:pass@example.com/x.png", "带密码的")].join("\n");
  const clipboard = await convert(body, { browser: false });
  assert.ok(clipboard.html.includes(`<img src="${remote.replace("&", "&amp;")}" alt="网上的图" style="max-width:100%">`), `the clipboard keeps its address: ${clipboard.html.slice(0, 600)}`);
  assert.equal(count(clipboard.html, /data:image\/png/g), 1, "one written in the page as it is");
  assert.ok(clipboard.html.includes("[图片：带密码的]"), "an address with a name and a password in it: its name");
  assert.deepEqual([clipboard.notes.remote, clipboard.notes.pictures, clipboard.notes.picturesAsNames], [1, 1, 1], JSON.stringify(clipboard.notes));
  const word = await convert(body, { browser: false, dialect: "word" });
  assert.ok(word.html.includes(`<a href="${remote}">图片：网上的图</a>`), "Word: a link to it, never fetched");
  assert.equal(word.notes.remote, 1);
}

// ---------- 20 MB in all ----------
assert.equal(CLIPBOARD_BUDGET, 20 * 1024 * 1024);
{
  const heavy = pngOf(400, 400, { noise: true }); // 480 KB, its base64 640 KB
  await fs.writeFile(path.join(root, "docs", "assets", "heavy.png"), heavy);
  const body = [image("assets/heavy.png", "第一张"), image("assets/heavy.png", "第二张"), image("assets/a.png", "小的")].join("\n");
  const { html, notes } = await convert(body, { browser: false, budget: 700 * 1024 });
  assert.equal(count(html, /data:image\/png/g), 2, "what fits, in the document's order: a smaller one after one that did not fit too");
  assert.ok(html.includes("[图片：第二张]"), "what does not fit, its name");
  assert.deepEqual([notes.pictures, notes.overBudget, notes.picturesAsNames], [2, 1, 0], JSON.stringify(notes));
  const word = await convert(body, { browser: false, budget: 700 * 1024, dialect: "word" });
  assert.deepEqual([word.notes.pictures, word.notes.overBudget], [3, 0], "Word holds them all");
}

// ---------- a name that leads elsewhere once its file is open; no time left ----------
{
  const body = image("assets/a.png", "换走的");
  const result = await richJob({ source: page(body), place, dialect: "clipboard", dialected: true });
  let asked = 0;
  const swapped = async () => (asked++ === 0 ? path.join(root, "docs", "assets", "a.png") : path.join(root, "docs", "assets", "anim.gif"));
  const moved = await materialized(result, { pictureOf: swapped, browser: false });
  assert.ok(asked === 2 && moved.html.includes("[图片：换走的]") && !moved.html.includes("data:"), "asked again once its file is open, and another by then: none of its bytes");
  const late = await convert([image("assets/a.png", "晚了"), CHART, FORMULA].join("\n"), { browser: true, deadline: Date.now() - 1, charts: () => new Promise(() => {}) });
  assert.ok(late.html.includes("[图片：晚了]") && late.html.includes("$E=mc^2$") && /<table/.test(late.html), "past the deadline nothing is read or taken, and nothing waited for");
  assert.deepEqual([late.notes.pictures, late.notes.overBudget, late.notes.chartsAsTables, late.notes.formulasAsText], [0, 1, 1, 1], JSON.stringify(late.notes));
}

// ---------- marks a document writes itself: each picture to come put in once ----------
{
  const caption = `<figcaption>说明<img src="gallery-chart:0" alt="自己"><img src="gallery-image:0" alt="又一张"></figcaption>`;
  const body = [image("assets/a.png", "方块"), CHART.replace(/<figcaption>.*<\/figcaption>/, caption), `<p>${'<img src="gallery-chart:0" alt="又一次">'.repeat(50)}字</p>`].join("\n");
  const { html, notes } = await convert(body, { browser: false });
  assert.equal(count(html, /data:image\/png/g), 1, "the file's bytes once");
  assert.equal(count(html, /<table/g), 1, `the chart's table once, never in itself: ${html.length}`);
  assert.equal(count(html, MARKER), 0, "no mark left");
  assert.ok(notes.pictures === 1 && notes.chartsAsTables <= 1, JSON.stringify(notes));
}
// More pictures than are read: the rest their names; none kept once put in, none read with no room left.
{
  const { html, notes } = await convert(Array.from({ length: 12 }, () => image("assets/a.png", "块")).join("\n"), { browser: false, budget: 1200 });
  assert.ok(notes.pictures >= 1 && notes.pictures + notes.overBudget === 12, JSON.stringify(notes));
  assert.equal(count(html, /\[图片：块\]/g), notes.overBudget);
}
// A chart pictured whose picture then finds no room: its table's picture read by itself when it is met, none of the pictures
// after it read ahead for it (they were all read and held until each was put in: 40 photos of 5 MB, 190 MB at once).
{
  const weight = (bytes) => Math.ceil(bytes.length / 3) * 4;
  const first = pngOf(20, 20, { noise: true });
  const small = pngOf(2, 2);
  const later = pngOf(20, 20, { noise: true });
  const shot = pngOf(80, 80, { noise: true });
  for (const [name, bytes] of [["first.png", first], ["in.png", small], ["later.png", later]]) await fs.writeFile(path.join(root, "docs", "assets", name), bytes);
  const refs = [{ kind: "image", src: "assets/first.png", alt: "先" }, { kind: "chart", index: 0, title: "图", html: '<table><tbody><tr><td><img src="gallery-image:2" alt="格里的"></td></tr></tbody></table>' }, { kind: "image", src: "assets/in.png", alt: "格里的" }];
  let html = '<p><img src="gallery-image:0" alt="先"></p><p><img src="gallery-chart:1" alt="图"></p>';
  for (let at = 0; at < 40; at++) {
    html += `<p><img src="gallery-image:${refs.length}" alt="后${at}"></p>`;
    refs.push({ kind: "image", src: "assets/later.png", alt: `后${at}` });
  }
  const asked = [];
  const answer = await materialized({ html, text: "", refs, formulas: [] }, {
    browser: true,
    budget: weight(first) + weight(small) + 2048,
    pictureOf: async (src) => {
      asked.push(src);
      return pictureOf(src);
    },
    charts: async (wanted) => wanted.map(() => ({ bytes: shot, density: 1 })),
  });
  assert.ok(weight(shot) > 2048 + weight(small), "(the chart's picture does not fit)");
  assert.equal(answer.notes.chartsAsTables, 1, JSON.stringify(answer.notes));
  assert.match(answer.html, /<td><img src="data:image\/png;base64,[^"]+" alt="格里的"/, `its table's picture put in: ${answer.html.slice(0, 400)}`);
  const at = asked.indexOf("assets/in.png");
  assert.ok(at >= 0 && at <= 8, `read when its table is met, no more read before it than the four read at once (each asked twice): ${at} of ${asked.length}`);
}

// ---------- the looks Word reads of the dialects (the user's of 2026-12-17; what Word made of them: tests/probes/office-word.mjs) ----------
{
  const body = ['<ul class="doc-todo"><li data-checked>做完的</li><li>没做的</li></ul>', '<div class="doc-table-wrap"><table class="doc-table"><tbody><tr><td>格</td></tr></tbody></table></div>', image("../figures/b%20c.png", "宽图")].join("\n");
  for (const dialect of ["clipboard", "word"]) {
    const { html } = await convert(body, { browser: false, dialect });
    // A to-do no item of a list (Word's import draws a list's bullet whatever list-style-type says, of the list or of its items):
    // its box and its words a paragraph, the box where a bullet stands.
    assert.doesNotMatch(html, /<li[^>]*>(?:☑|☐|<input)/, `${dialect}: a to-do no list's item: ${html.slice(0, 400)}`);
    const box = (done) => (dialect === "word" ? `<input type="checkbox"${done ? ' checked=""' : ""}> ` : done ? "☑ " : "☐ ");
    const line = dialect === "word" ? "<p>" : '<p style="margin:0">';
    assert.ok(html.includes(`<div style="margin-left:24px">${line}${box(true)}做完的</p>${line}${box(false)}没做的</p></div>`), `${dialect}: its to-dos paragraphs, indented: ${html.slice(0, 400)}`);
    // What follows a table: room above it (Word keeps none of a table's margin).
    assert.match(html, /<\/table><p style="margin-top:8px"><img /, `${dialect}: room after a table: ${html.slice(0, 900).replace(/base64,[^"]*/g, "…")}`);
    // A picture no wider than a page of Chinese Word holds text (A4 at its margins of 3.18 cm: 14.65 cm), its height with it; in a
    // Word file its own text's width (A4 at 2.54 cm), as before.
    assert.deepEqual([SHOWN_WIDEST, WORD_WIDEST], [553, 601]);
    assert.match(html, dialect === "word" ? /alt="宽图" width="601" height="30[01]"/ : /alt="宽图" width="553" height="27[67]"/, `${dialect}: as wide as a page's text at most`);
  }
}

// ---------- no Chrome or Edge on the machine ----------
{
  const kept = process.env.GALLERY_BROWSER;
  process.env.GALLERY_BROWSER = path.join(temporary, "no-browser.exe");
  try {
    const body = [FORMULA, CHART, image("assets/draw.svg", "矢量"), image("assets/photo.webp", "网页图"), image("assets/wide.png", "很宽")].join("\n");
    let asking = 0;
    const charts = async () => { asking += 1; return []; };
    const clipboard = await convert(body, { charts });
    assert.equal(asking, 0, "no chart asked for");
    assert.ok(clipboard.html.includes("$E=mc^2$"), "a formula its TeX");
    assert.match(clipboard.html, /<table[^>]*>(?:(?!<\/table>)[\s\S])*甲(?:(?!<\/table>)[\s\S])*<\/table>/, "a chart its data's table");
    assert.ok(clipboard.html.includes("data:image/svg+xml;base64,") && clipboard.html.includes("data:image/webp;base64,"), "an SVG and a WebP as they are");
    assert.match(clipboard.html, new RegExp(`width="${SHOWN_WIDEST}"`), "a wide one as it is, shown at the most");
    assert.deepEqual(clipboard.notes, { pictures: 3, overBudget: 0, chartsAsTables: 1, formulasAsText: 1, picturesAsNames: 0, remote: 0 });
    assert.equal(count(clipboard.html, MARKER), 0, "no mark left");
    const word = await convert(body, { dialect: "word", charts });
    assert.ok(word.html.includes("[图片：矢量]") && word.html.includes("[图片：网页图]"), "Word, which reads neither: their names");
    assert.ok(word.html.includes("data-latex"), "Word's formula left as it is");
    assert.deepEqual([word.notes.pictures, word.notes.picturesAsNames, word.notes.chartsAsTables], [1, 2, 1], JSON.stringify(word.notes));
  } finally {
    if (kept === undefined) delete process.env.GALLERY_BROWSER;
    else process.env.GALLERY_BROWSER = kept;
  }
}

// ---------- with one ----------
const found = findBrowser();
if (found && existsSync(found)) {
  const body = [FORMULA, FORMULA_BLOCK, image("assets/draw.svg", "矢量"), image("assets/photo.webp", "网页图"), image("assets/wide.png", "很宽"), CHART].join("\n");
  const shot = pngOf(712, 300);
  const { html, notes } = await convert(body, { charts: async (refs) => refs.map(() => ({ bytes: shot, density: 1 })) });
  const pictures = [...html.matchAll(/<img src="data:(image\/[a-z+]+);base64,([^"]*)" alt="([^"]*)" width="(\d+)" height="(\d+)"/g)].map(([, type, data, alt, width, height]) => ({ type, alt, width: Number(width), height: Number(height), bytes: Buffer.from(data, "base64") }));
  const named = (alt) => pictures.find((each) => each.alt === alt);
  assert.equal(named("矢量")?.type, "image/png", "an SVG drawn as a PNG");
  assert.deepEqual(pictureSize(named("矢量").bytes), { width: 240, height: 120 });
  assert.equal(named("网页图")?.type, "image/png", "a WebP too");
  assert.equal(pictureSize(named("很宽").bytes).width, CARRIED_WIDEST, `one wider than ${CARRIED_WIDEST} px at that`);
  assert.equal(named("很宽").width, SHOWN_WIDEST);
  const formula = named("E=mc^2");
  assert.ok(formula && formula.type === "image/png", `a formula its picture, its words its TeX: ${pictures.map(({ alt }) => alt).join("、")}`);
  const drawn = pictureSize(formula.bytes);
  assert.ok(drawn.width === formula.width * 2 && drawn.height === formula.height * 2, `twice its size in pixels: ${JSON.stringify(drawn)} for ${formula.width} × ${formula.height}`);
  // As high as its TeX is (KaTeX's struts, a pixel over and under: none of the line's leading, which made it a line and a half high and
  // stood it above the words in Word: the user's of 2026-12-17), and on the words' baseline: Word's import by mso-text-raise (it reads
  // no vertical-align), the others' by vertical-align; its height in em too, as high as the words around it are where it is pasted.
  assert.ok(formula.height >= 12 && formula.height <= 22, `as high as its TeX: ${formula.height}`);
  const placed = new RegExp(String.raw`<span style="mso-text-raise:-([\d.]+)pt"><img [^>]*alt="E=mc\^2" width="${formula.width}" height="${formula.height}" style="height:([\d.]+)em;width:auto;vertical-align:-([\d.]+)em"></span>`).exec(html);
  assert.ok(placed, `on the words' line: ${html.match(/<span[^>]*><img [^>]*alt="E=mc\^2"[^>]*>/)?.[0]?.replace(/base64,[^"]*/, "…") ?? html.match(/<img [^>]*alt="E=mc\^2"[^>]*>/)?.[0]?.replace(/base64,[^"]*/, "…")}`);
  assert.ok(Math.abs(Number(placed[2]) * 16 - formula.height) < 0.1, "its height in em, at 16 px a word");
  assert.ok(Math.abs(Number(placed[1]) / 0.75 - Number(placed[3]) * 16) < 0.2, "lowered the same in both");
  assert.ok(named("工时"), "the chart its picture");
  assert.equal(notes.chartsAsTables + notes.formulasAsText + notes.picturesAsNames, 0, JSON.stringify(notes));
  // An inline formula's picture counted once against the clipboard's room: with room for it and the picture after it exactly, both
  // are pictures, and with room for it alone, it (it was counted twice: the picture after it went by its name, and with room for
  // the formula alone, the formula went by its TeX).
  {
    const weight = (data) => Math.ceil(Buffer.from(data, "base64").length / 3) * 4;
    // (One that weighs: with under 1 KB of room left a picture is never read.)
    await fs.writeFile(path.join(root, "docs", "assets", "noisy.png"), pngOf(40, 40, { noise: true }));
    const body = [FORMULA, image("assets/noisy.png", "方块")].join("\n");
    const dataOf = (markup, alt) => markup.match(new RegExp(String.raw`<img src="data:image/png;base64,([^"]*)" alt="${alt}"`))?.[1];
    const all = await convert(body, { budget: Infinity });
    const [formulaWeight, pictureWeight] = [weight(dataOf(all.html, "E=mc\\^2")), weight(dataOf(all.html, "方块"))];
    assert.ok(pictureWeight > 1024, "(the picture weighs)");
    const both = await convert(body, { budget: formulaWeight + pictureWeight });
    assert.deepEqual([both.notes.pictures, both.notes.overBudget, both.notes.formulasAsText], [1, 0, 0], `both pictures in room for both exactly: ${JSON.stringify(both.notes)}`);
    assert.ok(dataOf(both.html, "E=mc\\^2") && dataOf(both.html, "方块"), "the formula and the picture after it pictures");
    const one = await convert(body, { budget: formulaWeight });
    assert.ok(dataOf(one.html, "E=mc\\^2"), `the formula a picture in room for it exactly: ${JSON.stringify(one.notes)}`);
    assert.deepEqual([one.notes.formulasAsText, one.notes.overBudget], [0, 1], JSON.stringify(one.notes));
    assert.ok(one.html.includes("[图片：方块]"), "the picture after it its name");
  }
  // A card's picture what it draws alone: its title and its caption are the copy's words beside it, not again in the picture (the
  // user's of 2026-12-17). A card of a 200 × 100 drawing, a title over it and a caption under it, framed: 8 px of its ground
  // around the drawing, within its frame.
  const { chartPictures } = await import("../../src/transfer/browser.mjs");
  const card = '<figure class="doc-figure" style="margin:0;padding:12px;border:1px solid #ccc"><h3 style="margin:0 0 10px">标题</h3><svg width="200" height="100" style="display:block"><rect width="200" height="100" fill="#c00"/></svg><figcaption>说明的一行字</figcaption></figure>';
  const [cardShot] = await chartPictures(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body><main>${card}</main></body></html>`);
  const cardSize = cardShot ? pictureSize(cardShot) : null;
  assert.deepEqual(cardSize, { width: 216, height: 116 }, "the drawing and 8 px around it, no title, no caption, no frame");
  await closeSharedBrowser();
} else console.log("rich-materialize: no Chrome or Edge on this machine: its pictures drawn again and its formulas' not run");
console.log(`rich-materialize: the document's own pictures alone (none out of its root${linked ? ", nor by a link of the disk" : ""}), the web's left, 20 MB in all, no browser and one, the notes`);
