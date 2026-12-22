// Usage: node --max-old-space-size=2048 tests/probes/md-table-equivalence.mjs --a <release/npm of one build> --b <release/npm of another>
//        [--out <dir>] [--widths 1280,900,420] [--only dense.md,cases.html] [--no-export] [--dense <bytes>]
//
// A manual probe (the table layout's second batch of the large-Markdown fixes): every table
// laid out by two builds of the kit (release builds: node src/cli/release-build.mjs in each checkout, A the one before a
// change, B after), compared, so that a change of how the kit measures and lays tables out lays every table out as before, to
// the pixel. A corpus of pages, each opened in the page editor of each build (its own isolated server, its own copy of the
// corpus), and the Gallery documents exported (gallery export) and opened as files too:
//   dense.md      dense tables (denseTablesOfSize: 4 columns, 12 rows each, a paragraph between)
//   mixed.md      the mixed Markdown sample (markdownOfSize), three-column tables among paragraphs, lists, code, quotes
//   cases.md      Markdown's own cases: a wide table (scrolls sideways), long tables of numbers (scroll down) and of words
//                 (shown whole), code, links and number ranges in cells, HTML tables with merged cells and without a header,
//                 tables in a quote, an Obsidian callout and a list item
//   cases.html    a Gallery document of the kit's own markup: a table straight in the page and one in a <section>, wide ones
//                 (one with a sticky first column, one the reader made wider: --doc-span 1.6, one narrower: 0.6), long ones,
//                 the reader's column widths (--doc-column-width), merged cells, two header rows, none, a header row in the body,
//                 one's own 宽表格 (data-doc-wide), in a callout, in columns, in an open and a closed disclosure, code and
//                 links, and a database (多维表格: not a table of the kit's layout, but on the same page)
//   wide.html     the same with the document's 宽表格 (gallery:look tables=wide)
// Each page, in light and dark (prefers-color-scheme) at each window width, is read once its layout is still (every table,
// polled until the same twice): each table's style, width, its frame's style and marks (data-doc-layout, data-doc-whole,
// data-doc-min-width, data-doc-across, …), its colgroup, the width of each cell of its first and last row, each cell's marks
// (data-column-kind, data-column-wrap, data-run-wrap), its scrollbars' layer (data-x, data-y, data-more), each rail's style
// and each thumb's place and size; and every element of the page's <main>: its box. Then, light at the first width: the
// window resized (to the second), the document's look changed (doc-look-request: font serif, size large) and every frame
// that scrolls scrolled (37px across, 23px down: each thumb where its timeline puts it), then every closed <details>
// opened (a thumb in a frame not drawn, in a closed <details>, is read without its place: neither build draws it). Every reading of A is compared with
// B's, line by line: what differs is printed (the first ones) and counted. Writes into a temporary folder and --out alone.
import "../unit/workspace-env.mjs";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { denseTablesOfSize, markdownOfSize } from "../fixtures/formats/generate.mjs";
import { SAMPLE as DATABASE } from "../fixtures/database/sample.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const BUILDS = { A: flag("--a", null), B: flag("--b", null) };
if (!BUILDS.A || !BUILDS.B) {
  console.error("Usage: node tests/probes/md-table-equivalence.mjs --a <release/npm> --b <release/npm> [--out <dir>] [--widths 1280,900,420]");
  process.exit(2);
}
for (const key of Object.keys(BUILDS)) BUILDS[key] = path.resolve(BUILDS[key]);
const OUT = flag("--out", null);
const WIDTHS = String(flag("--widths", "1280,900,420")).split(",").map(Number);
const ONLY = flag("--only", null)?.split(",") ?? null;
const EXPORT = !process.argv.includes("--no-export");
const DENSE = Number(flag("--dense", 96 * 1024));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.error("[equivalence]", ...args);

// ---------- the corpus ----------
const WORDS = "季度 收入 增长 渠道 线上 线下 海外 用户 留存 转化 成本 利润 alpha beta gamma delta search index markdown gallery".split(" ");
let seed = 7;
const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const words = (count) => Array.from({ length: count }, () => WORDS[Math.floor(random() * WORDS.length)]).join(" ");
const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;");

function casesMarkdown() {
  const row = (cells) => `| ${cells.join(" | ")} |`;
  const table = (header, rows, align = header.map(() => "---")) => [row(header), row(align), ...rows.map(row)].join("\n");
  const wideHeader = Array.from({ length: 11 }, (_, i) => `第 ${i + 1} 列 ${words(1)}`);
  return [
    "# 表格的样子", "", `${words(20)}。`, "",
    table(["名称", "说明", "数量", "状态"], Array.from({ length: 6 }, (_, i) => [`${words(1)} ${i}`, words(4), String(i * 37), ["完成", "进行中"][i % 2]]), ["---", ":---:", "---:", "---"]), "",
    "## 宽表", "", table(wideHeader, Array.from({ length: 5 }, () => wideHeader.map(() => words(5)))), "",
    "## 长的数字表", "", table(["日期", "访问", "下单", "转化率"], Array.from({ length: 40 }, (_, i) => [`2026-11-${String((i % 28) + 1).padStart(2, "0")}`, String(1000 + i * 17), String(30 + i), `${(3 + (i % 7) / 10).toFixed(1)}%`])), "",
    "## 长的文字表", "", table(["问题", "说明"], Array.from({ length: 26 }, () => [words(2), words(14)])), "",
    "## 代码、链接、数字范围", "",
    table(["路径", "命令", "链接", "范围"], [
      ["`src/render/kit/tables/layout.js`", "`npm run kit:check -- --only tables`", "[文档](https://example.com/a/very/long/path/to/a/page)", "1–5"],
      ["`files/status/md-tables-progress.md`", "`node tests/probes/md-table-equivalence.mjs`", "https://example.com/plain/address/written/out", "2020–2026"],
      ["`a`", "`b`", "[短](https://example.com)", "3"],
    ]), "",
    "## 合并单元格", "",
    "<table>", "<thead><tr><th colspan=\"2\">合并的表头</th><th>三</th></tr></thead>", "<tbody>", "<tr><td rowspan=\"2\">甲</td><td>1</td><td>2</td></tr>", "<tr><td>3</td><td>4</td></tr>", "<tr><td>乙</td><td colspan=\"2\">横跨两列的格子，字多一些</td></tr>", "</tbody>", "</table>", "",
    "## 没有表头", "",
    "<table>", "<tr><td>甲</td><td>一段说明文字</td></tr>", "<tr><td>乙</td><td>另一段</td></tr>", "</table>", "",
    "> 引用里的表", ">", "> " + table(["甲", "乙"], [["1", words(3)], ["2", words(3)]]).split("\n").join("\n> "), "",
    "> [!note] 提示里的表", "> " + table(["甲", "乙", "丙"], [["1", words(3), "x"], ["2", words(6), "y"]]).split("\n").join("\n> "), "",
    "- 列表项里的表", "", "  " + table(["甲", "乙"], [["1", words(2)], ["2", words(2)]]).split("\n").join("\n  "), "",
    `${words(10)}。`, "",
  ].join("\n");
}

function casesGallery(look = "") {
  const cell = (tag, text, attrs = "") => `<${tag}${attrs}>${text}</${tag}>`;
  const table = ({ header = [], rows = [], tableAttrs = "", headerAttrs = [], twoHeaders = null, bodyHeader = null }) => {
    const head = header.length ? `<thead>${twoHeaders ? `<tr>${twoHeaders.map((text) => cell("th", text, ' colspan="2"')).join("")}</tr>` : ""}<tr>${header.map((text, i) => cell("th", esc(text), headerAttrs[i] ?? "")).join("")}</tr></thead>` : "";
    const lead = bodyHeader ? `<tr>${bodyHeader.map((text) => cell("th", esc(text))).join("")}</tr>` : "";
    return `<table class="doc-table"${tableAttrs}>${head}<tbody>${lead}${rows.map((row) => `<tr>${row.map((text) => (typeof text === "string" ? cell("td", text) : cell("td", text.text, text.attrs))).join("")}</tr>`).join("")}</tbody></table>`;
  };
  const frame = (inner, attrs = "") => `<div class="doc-table-wrap"${attrs}>${inner}</div>`;
  const basic = () => table({ header: ["名称", "说明", "数量"], rows: Array.from({ length: 4 }, (_, i) => [esc(`${words(1)} ${i}`), esc(words(5)), String(i * 41)]) });
  const wide = (tableAttrs = "") => table({ tableAttrs, header: Array.from({ length: 10 }, (_, i) => `列 ${i + 1} ${words(1)}`), rows: Array.from({ length: 6 }, () => Array.from({ length: 10 }, () => esc(words(6)))) });
  const numbers = () => table({ header: ["月份", "收入", "成本", "利润"], rows: Array.from({ length: 36 }, (_, i) => [`2026-${String((i % 12) + 1).padStart(2, "0")}`, String(1200 + i * 31), String(800 + i * 13), String(400 + i * 18)]) });
  const prose = () => table({ header: ["事项", "说明"], rows: Array.from({ length: 24 }, () => [esc(words(2)), esc(words(16))]) });
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
${look ? `<meta name="gallery:look" content="${look}">\n` : ""}<title>表格对照</title>
</head>
<body>
<main class="doc-page">
<header class="doc-header"><h1 class="doc-title">表格对照</h1></header>
<p>${esc(words(24))}。</p>
${frame(basic())}
<section><h2>section 里</h2><p>${esc(words(10))}。</p>${frame(basic())}</section>
<h2>宽表</h2>
${frame(wide())}
<h2>宽表，第一列不动</h2>
${frame(wide(' class="doc-table doc-table--sticky-first"').replace('class="doc-table" class=', "class="))}
<h2>框调宽、调窄</h2>
${frame(wide(), ' style="--doc-span: 1.6"')}
${frame(basic(), ' style="--doc-span: 0.6"')}
<h2>长的数字表、长的文字表</h2>
${frame(numbers())}
${frame(prose())}
<h2>读者调过列宽</h2>
${frame(table({ header: ["名称", "说明", "数量"], headerAttrs: [' style="--doc-column-width: 220px"', "", ' style="--doc-column-width: 90px"'], rows: Array.from({ length: 4 }, () => [esc(words(1)), esc(words(8)), "12"]) }))}
<h2>合并单元格</h2>
${frame(table({ header: ["甲", "乙", "丙"], rows: [[{ text: "合并两行", attrs: ' rowspan="2"' }, "1", "2"], ["3", "4"], ["乙", { text: esc(words(6)), attrs: ' colspan="2"' }]] }))}
<h2>两行表头、没有表头、表头在正文里</h2>
${frame(table({ twoHeaders: ["上半年", "下半年"], header: ["收入", "成本", "收入", "成本"], rows: [["1", "2", "3", "4"], ["5", "6", "7", "8"]] }))}
${frame(table({ rows: [[esc(words(2)), esc(words(6))], [esc(words(2)), esc(words(6))]] }))}
${frame(table({ bodyHeader: ["键", "值"], rows: [[esc(words(1)), esc(words(4))], [esc(words(1)), esc(words(4))]] }))}
<h2>这一张宽表格</h2>
${frame(wide(), " data-doc-wide")}
<div class="doc-callout"><p>${esc(words(8))}</p>${frame(basic())}${frame(wide())}</div>
<div class="doc-columns"><div class="doc-column">${frame(basic())}</div><div class="doc-column">${frame(wide())}</div></div>
<details open><summary>展开的</summary>${frame(basic())}</details>
<details><summary>收起的</summary>${frame(wide())}</details>
<h2>代码和链接</h2>
${frame(table({ header: ["路径", "命令", "链接"], rows: [["<code>src/render/kit/tables/layout.js</code>", "<code>npm run kit:check -- --only tables</code>", '<a href="https://example.com/a/very/long/path">文档</a>'], ["<code>a</code>", "<code>b</code>", "https://example.com/plain/address/written/out"]] }))}
<h2>多维表格</h2>
${DATABASE}
<p>${esc(words(12))}。</p>
</main>
</body>
</html>
`;
}

const CORPUS = {
  "dense.md": () => denseTablesOfSize(DENSE),
  "mixed.md": () => markdownOfSize(40000),
  "cases.md": casesMarkdown,
  "cases.html": () => casesGallery(),
  "wide.html": () => casesGallery("tables=wide"),
};
const NAMES = Object.keys(CORPUS).filter((name) => !ONLY || ONLY.includes(name));

// ---------- a server of one build ----------
async function freePort() {
  const range = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
  const listenOn = (port) => new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(null));
    server.listen(port, "127.0.0.1", () => {
      const { port: given } = server.address();
      server.close(() => resolve(given));
    });
  });
  if (!range) return listenOn(0);
  for (let port = Number(range[1]); port <= Number(range[2]); port++) if ((await listenOn(port)) !== null) return port;
  throw new Error("no free port");
}

async function rootsOf(temporary, key) {
  const dirs = Object.fromEntries(["data", "home", "assets", "trash", "tmp", "docs", "exports"].map((name) => [name, path.join(temporary, key, name)]));
  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true });
  const env = {
    ...process.env, TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash,
    GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh",
  };
  return { dirs, env };
}

async function startServer(build, { dirs, env }) {
  const port = await freePort();
  const child = spawn(process.execPath, ["--max-old-space-size=2048", path.join(build, "dist", "server.mjs"), "--port", String(port), "--worker"], { cwd: dirs.tmp, env, stdio: ["ignore", "pipe", "pipe"] });
  const output = [];
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const origin = `http://127.0.0.1:${port}`;
  for (let tries = 0; ; tries++) {
    if (await fetch(`${origin}/`).then((r) => r.ok, () => false)) break;
    if (child.exitCode !== null || tries > 600) {
      child.kill();
      throw new Error(`server did not start:\n${output.join("")}`);
    }
    await sleep(200);
  }
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((r) => r.json());
  const added = await post("folder-add", { path: dirs.docs, after: "docs" });
  if (!added.id) throw new Error(`folder-add: ${JSON.stringify(added)}`);
  const tree = await (await fetch(`${origin}/~${added.id}/__gallery/folder/tree?dir=`)).json();
  const pages = Object.fromEntries((tree.documents ?? []).map((doc) => [doc.path, `${origin}/~${added.id}/generated/${doc.id}.html`]));
  return {
    pages,
    async stop() {
      if (child.exitCode === null) child.kill();
      await exited;
    },
  };
}

const exportOf = (build, { dirs, env }, name) => new Promise((resolve, reject) => {
  const out = path.join(dirs.exports, name.replace(/\.html$/, ".export.html"));
  execFile(process.execPath, [path.join(build, "bin", "gallery.mjs"), "export", path.join(dirs.docs, name), "--out", out, "--force"], { env, cwd: dirs.tmp, timeout: 240000 }, (error, stdout, stderr) => (error ? reject(new Error(`${error.message}\n${stdout}\n${stderr}`)) : resolve(out)));
});

// ---------- reading a page ----------
// Every table and every element of <main>, as lines (in the page: no reference to this module's scope).
function readPage() {
  const r = (value) => Math.round(value * 100) / 100;
  // A style attribute as its declarations, in order of name (the order they were written in draws nothing: two passes of a
  // layout may write a frame's width and margin in either order), less the thumb's place at rest a rail keeps for when
  // its frame names no timeline (--doc-scrollbar-thumb-at: the thumb's place itself is read, its translate and its box).
  const styleOf = (value) => value.split(";").map((each) => each.trim()).filter((each) => each && !each.startsWith("--doc-scrollbar-thumb-at:")).sort().join("; ");
  const attributes = (element, skip = /^(data-ge-|contenteditable$|spellcheck$|data-gallery-|data-block-id$)/) => (element ? [...element.attributes].filter((each) => !skip.test(each.name)).map((each) => `${each.name}=${each.name === "style" ? styleOf(each.value) : each.value}`).sort().join(" ") : "-");
  const boxOf = (element) => {
    const box = element.getBoundingClientRect();
    return `${r(box.left + scrollX)},${r(box.top + scrollY)},${r(box.width)},${r(box.height)}`;
  };
  const lines = [];
  const tables = [...document.querySelectorAll("table.doc-table, table[data-sortable-table]")];
  tables.forEach((table, index) => {
    const wrapper = table.closest(".doc-table-wrap");
    const layer = wrapper?.querySelector(":scope > .doc-scrollbars");
    const cols = [...table.querySelectorAll(":scope > colgroup > col")].map((col) => attributes(col)).join(",");
    const rowWidths = (row) => (row ? [...row.cells].map((cell) => r(cell.getBoundingClientRect().width)).join(",") : "");
    const marks = [...table.querySelectorAll("th, td")].map((cell) => `${cell.getAttribute("data-column-kind") ?? ""}/${cell.getAttribute("data-column-wrap") ?? "-"}/${cell.hasAttribute("data-run-wrap") ? 1 : 0}`).join(";");
    // A thumb in a frame not drawn (in a closed <details>) is where neither build draws it: its place there is not
    // compared (main's timeline, inactive there, left it at 0 scrolled; a build whose frame names its timeline only
    // while its rails can show writes where the scroll has it), only once the frame is drawn ("details opened" below).
    const drawn = !wrapper || wrapper.checkVisibility();
    const rails = layer ? [...layer.querySelectorAll(":scope > .doc-scrollbar")].map((rail) => {
      const thumb = rail.querySelector(".doc-scrollbar-thumb");
      const style = thumb ? getComputedStyle(thumb) : null;
      return `${attributes(rail)} display=${getComputedStyle(rail).display} thumb=${style ? `${drawn ? style.translate : "(not drawn)"}|${style.transform}|${style.width}|${style.height}` : "-"}`;
    }).join(" ; ") : "-";
    lines.push(`table ${index}: [${attributes(table)}] box ${boxOf(table)} | frame [${attributes(wrapper)}] box ${wrapper ? boxOf(wrapper) : "-"} scroll ${wrapper ? `${wrapper.scrollWidth}x${wrapper.scrollHeight}` : "-"}`);
    lines.push(`table ${index} cols: ${cols}`);
    lines.push(`table ${index} first row: ${rowWidths(table.rows[0])} | last row: ${rowWidths(table.rows[table.rows.length - 1])}`);
    lines.push(`table ${index} marks: ${marks}`);
    lines.push(`table ${index} layer: [${attributes(layer)}] frame line ${layer?.querySelector(".doc-scrollbars-frame")?.getAttribute("style") ?? "-"} rails ${rails}`);
  });
  const main = document.querySelector("main") ?? document.body;
  for (const element of main.querySelectorAll("*")) {
    const undrawnThumb = element.classList.contains("doc-scrollbar-thumb") && !element.closest(".doc-table-wrap")?.checkVisibility();
    lines.push(`${element.tagName.toLowerCase()}${element.classList.length ? `.${[...element.classList].join(".")}` : ""} ${undrawnThumb ? "(not drawn)" : boxOf(element)}`);
  }
  return { tables: tables.length, cells: document.querySelectorAll("table.doc-table th, table.doc-table td").length, lines };
}

// What changes while a page lays out: polled until the same twice, a second apart.
function digest() {
  return [...document.querySelectorAll("table.doc-table")].map((table) => `${table.getAttribute("style")}|${table.closest(".doc-table-wrap")?.getAttribute("style")}|${table.closest(".doc-table-wrap")?.getAttribute("data-doc-layout")}|${table.querySelector("colgroup")?.innerHTML}`).join("\n") + `|${document.documentElement.getAttribute("data-ge-editing")}|${document.querySelector("main")?.getBoundingClientRect().height}`;
}

async function still(page, { editing }) {
  try {
    await page.waitForFunction((editing) => (editing ? document.documentElement.hasAttribute("data-ge-editing") : document.documentElement.hasAttribute("data-doc-ready")), { timeout: Number(process.env.READY_TIMEOUT ?? 240000), polling: 200 }, editing);
  } catch (error) {
    log("not ready:", page.url(), await page.evaluate(() => `${[...document.documentElement.attributes].map((each) => each.name).join(" ")} | ${document.body?.innerText.slice(0, 300)}`).catch(String));
    throw error;
  }
  await sleep(1500);
  let last = null;
  for (let tries = 0; tries < 40; tries++) {
    const now = await page.evaluate(digest);
    if (now === last) return;
    last = now;
    await sleep(1000);
  }
  log("still moving after 40 s");
}

async function readings(browser, url, { editing }) {
  const out = {};
  for (const scheme of ["light", "dark"]) {
    for (const width of WIDTHS) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await page.setViewport({ width, height: 900 });
      await page.goto(url, { waitUntil: "load", timeout: 240000 });
      await still(page, { editing });
      out[`${scheme} ${width}`] = await page.evaluate(readPage);
      if (scheme === "light" && width === WIDTHS[0]) {
        await page.setViewport({ width: WIDTHS[1] ?? 900, height: 900 });
        await still(page, { editing });
        out[`${scheme} ${width} resized to ${WIDTHS[1] ?? 900}`] = await page.evaluate(readPage);
        await page.evaluate(() => dispatchEvent(new CustomEvent("doc-look-request", { detail: { look: { font: "serif", size: "large" } } })));
        await sleep(500);
        await still(page, { editing });
        out[`${scheme} ${width} resized, look serif large`] = await page.evaluate(readPage);
        const scrolled = await page.evaluate(() => {
          let count = 0;
          for (const layer of document.querySelectorAll(".doc-table-wrap > .doc-scrollbars:is([data-x], [data-y])")) {
            const frame = layer.parentElement;
            frame.scrollLeft = 37;
            frame.scrollTop = 23;
            count++;
          }
          return count;
        });
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 300)))));
        out[`${scheme} ${width} resized, look, ${scrolled} frames scrolled`] = await page.evaluate(readPage);
        // Every closed <details> opened: the frames in them drawn, scrolled as they were.
        const opened = await page.evaluate(() => {
          const closed = [...document.querySelectorAll("main details:not([open])")];
          for (const details of closed) details.open = true;
          return closed.length;
        });
        if (opened) {
          await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 300)))));
          out[`${scheme} ${width} resized, look, scrolled, ${opened} details opened`] = await page.evaluate(readPage);
        }
      }
      await context.close();
    }
  }
  return out;
}

// ---------- run ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-table-equivalence-"));
if (OUT) await fs.mkdir(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", "--hide-scrollbars"], protocolTimeout: 600000 });
const results = { A: {}, B: {} };
const texts = Object.fromEntries(NAMES.map((name) => [name, CORPUS[name]()])); // made once: the same bytes for both builds
try {
  for (const key of ["A", "B"]) {
    const roots = await rootsOf(temporary, key);
    for (const name of NAMES) await fs.writeFile(path.join(roots.dirs.docs, name), texts[name]);
    const server = await startServer(BUILDS[key], roots);
    try {
      for (const name of NAMES) {
        log(key, name);
        results[key][name] = await readings(browser, server.pages[name], { editing: true });
      }
    } finally {
      await server.stop();
    }
    if (EXPORT) for (const name of NAMES.filter((each) => each.endsWith(".html"))) {
      const file = await exportOf(BUILDS[key], roots, name);
      log(key, name, "exported");
      results[key][`${name} (export)`] = await readings(browser, pathToFileURL(file).href, { editing: false });
    }
  }
  let differences = 0;
  let compared = 0;
  const summary = [];
  for (const page of Object.keys(results.A)) {
    for (const condition of Object.keys(results.A[page])) {
      const a = results.A[page][condition];
      const b = results.B[page]?.[condition];
      if (!b) {
        summary.push(`${page} / ${condition}: missing in B`);
        differences++;
        continue;
      }
      const length = Math.max(a.lines.length, b.lines.length);
      let here = 0;
      for (let at = 0; at < length; at++) {
        compared++;
        if (a.lines[at] === b.lines[at]) continue;
        here++;
        if (here <= 3) summary.push(`${page} / ${condition} line ${at}:\n  A ${a.lines[at] ?? "(none)"}\n  B ${b.lines[at] ?? "(none)"}`);
      }
      differences += here;
      log(`${page} / ${condition}: ${a.tables} tables, ${a.cells} cells, ${a.lines.length} lines, ${here} differ`);
      if (OUT) {
        const file = (side) => path.join(OUT, `${page} ${condition} ${side}.txt`.replace(/[^\w.\- ]+/g, "_"));
        await fs.writeFile(file("A"), a.lines.join("\n"));
        await fs.writeFile(file("B"), b.lines.join("\n"));
      }
    }
  }
  const tables = Object.values(results.A).flatMap((page) => Object.values(page)).reduce((sum, reading) => sum + reading.tables, 0);
  console.log(JSON.stringify({ pages: Object.keys(results.A).length, readings: Object.values(results.A).reduce((sum, page) => sum + Object.keys(page).length, 0), tablesRead: tables, linesCompared: compared, differences }, null, 1));
  if (summary.length) console.log(summary.slice(0, 40).join("\n"));
  process.exitCode = differences ? 1 : 0;
} finally {
  await browser.close().catch(() => {});
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
