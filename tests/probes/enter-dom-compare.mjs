// Usage: node --max-old-space-size=2048 tests/probes/enter-dom-compare.mjs --release-dirs <a>,<b> [--out <dir>] [--limit 20] [--only <name>,…]
//        [--prepare late|guards|now] [--big]
//
// A manual probe (the page's side of opening a big Markdown): what the editor leaves on
// the page once it edits (enter(): data-ge-editing), compared between two release builds (release/npm of two checkouts, built by
// node src/cli/release-build.mjs; or one twice, for the noise), element by element: every element's tag, its depth and its
// data-ge-* and contenteditable attributes, in document order (data-ge-id and data-ge-atom, random per opening, made alike:
// below). The pages: Markdown (the mixed sample, code blocks many, a front
// matter with footnotes, HTML blocks, the parser's fixtures of tests/fixtures/markdown) and Gallery documents (the editing tests'
// sample, the Component Catalog made one by the migration's converter, Gallery's own custom blocks of a document), each opened as
// its own tab of a fresh server of each build (its data, assets, documents and trash in a temporary folder; Gallery's block packs
// installed there, so that its custom blocks draw), the tab given 2 s after editing starts and every text block is prepared
// (a long page prepares some while it is idle: src/editor/page/later.mjs; the kit's idle work after). Exit code 1 when anything
// differs. --out writes each page's list per build (to diff by hand). --prepare: the pages told how to prepare their text
// blocks (the editor's switch, editor.mjs prepareMode: "late", all but the title while the page is idle, whatever its length;
// a build before it pays no heed). --big: a mixed Markdown of 1 MB and one of dense tables of 300 KB too (long pages: their blocks
// prepared while they are idle), each opened with the window at its top.
import "../unit/workspace-env.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { baseOf, checkConversion, convertDocument, driveOf } from "../../src/migrations/convert.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const BUILDS = String(flag("--release-dirs", "")).split(",").filter(Boolean).map((dir) => path.resolve(dir));
const OUT = flag("--out", null);
const LIMIT = Number(flag("--limit", 20));
const ONLY = flag("--only", null)?.split(",") ?? null;
const PREPARE = flag("--prepare", null);
const BIG = process.argv.includes("--big");
if (BUILDS.length !== 2) {
  console.error("usage: node tests/probes/enter-dom-compare.mjs --release-dirs <a>,<b> [--out <dir>] [--limit 20] [--only <name>,…]");
  process.exit(2);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.error("[compare]", ...args);
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-enter-compare-"));
if (OUT) await fs.mkdir(OUT, { recursive: true });

// ---------- the pages ----------
const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const random = rng(7);
const word = () => ["数据", "页面", "编辑", "表格", "代码", "框", "文档", "alpha", "beta", "gamma"][Math.floor(random() * 10)];
const words = (n) => Array.from({ length: n }, word).join(" ");
const LANGUAGES = ["js", "ts", "python", "sh", "json", "css", "html", "", "rust", "go"];
function codeHeavy() {
  const out = ["# 代码很多的文档", ""];
  for (let at = 0; at < 240; at++) {
    const language = LANGUAGES[at % LANGUAGES.length];
    if (at % 9 === 4) out.push(`    indented ${at}`, `    second line ${at}`, "");
    else if (at % 7 === 3) out.push(`~~~${language}`, `tilde ${at}`, "~~~", "");
    else out.push(`\`\`\`${language}`, `const value${at} = ${at};`, `console.log("第 ${at} 块", value${at});`, "```", "");
    if (at % 5 === 0) out.push(`- ${words(4)}`, "", `  \`\`\`${language}`, `  nested ${at}`, "  ```", "");
    if (at % 3 === 0) out.push(`${words(12)}。`, "");
    if (at % 11 === 0) out.push(`> ${words(6)}`, ">", "> ```", `> quoted ${at}`, "> ```", "");
  }
  return `${out.join("\n")}\n`;
}
function frontMatter() {
  return ["---", "title: 带属性的文档", "tags: [甲, 乙, 丙]", "date: 2026-12-12", "done: false", "---", "", "# 带属性的文档", "",
    `正文${words(8)}[^1] 和第二个脚注[^note]。`, "", "[^1]: 第一个脚注。", "", "[^note]: 第二个，带 `code`。", "",
    "<details><summary>展开</summary>", "", `${words(20)}。`, "", "</details>", "",
    "<div class=\"note\">", "<p>HTML 块里的段落 <kbd>Ctrl</kbd>+<kbd>K</kbd></p>", "</div>", "",
    "| 列 A | 列 B |", "| --- | --- |", "| 1 | 2 |", "",
    "---", "", "$$", "E = mc^2", "$$", "", "```mermaid", "graph TD; A-->B", "```", "",
    "> [!TIP]", "> 一条提示。", "", "- [ ] 待办", "- [x] 已办", "", "![图](missing.png)", ""].join("\n");
}
function htmlDense() {
  const out = ["# HTML 密集", ""];
  for (let at = 0; at < 60; at++) {
    out.push(`## 第 ${at} 节`, "", `<div class="note" data-n="${at}">`, `<p>${words(10)} <b>${words(2)}</b> <span style="color:#c00">${words(2)}</span></p>`,
      `<ul><li>${words(4)}</li><li><code>x${at}</code></li></ul>`, "</div>", "",
      `${words(6)} <kbd>Ctrl</kbd>+<kbd>K</kbd><sup>${at}</sup><br>${words(5)}。`, "",
      `<details><summary>摘要 ${at}</summary>`, "", `${words(10)}。`, "", "</details>", "",
      `<table><tr><th>键</th><th>值</th></tr><tr><td>k${at}</td><td>${words(2)}</td></tr></table>`, "");
  }
  return `${out.join("\n")}\n`;
}
// Dense tables (the Markdown re-measure's "table" sample): a line, then a table of 4 columns and 12 rows, to `bytes`.
function denseTables(bytes) {
  const out = ["# 密表", ""];
  let size = 0;
  for (let at = 1; size < bytes; at++) {
    const rows = [`${words(1)} 表 ${at}：${words(4)}。`, "", "| 名称 | 说明 | 数量 | 状态 |", "| --- | --- | ---: | --- |"];
    for (let r = 0; r < 12; r++) rows.push(`| ${word()} ${r} | ${words(3)} | ${at * 13 + r} | ${["完成", "进行中", "todo", "blocked"][r % 4]} |`);
    const text = rows.join("\n") + "\n";
    out.push(text);
    size += Buffer.byteLength(text);
  }
  return out.join("\n") + "\n";
}
// A Gallery document of `body`, its head the editing tests' sample's (a new Native ID).
const SAMPLE = path.join(projectRoot, "tests", "browser", "fixtures", "studio", "sample", "sample.html");
async function galleryOf(title, body, id, css = "") {
  const sample = await fs.readFile(SAMPLE, "utf8");
  const head = sample.slice(0, sample.indexOf("<main")).replace(/c5250c06-cc36-4e7d-9015-a56b82fef2cc/g, id).replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`).replace("</head>", `<style>${css}</style>\n</head>`);
  const tail = sample.slice(sample.indexOf("</main>") + "</main>".length).replace(/<script>[\s\S]*?<\/script>/g, ""); // its own scripts left out, the kit's kept
  return `${head}<main class="doc-page" data-doc-id="${id}">\n<header class="doc-header"><h1 class="doc-title">${title}</h1></header>\n${body}\n</main>${tail}`;
}
async function customBlocks() {
  const read = (name) => fs.readFile(path.join(projectRoot, "src", "packs", "gallery", name, "example.html"), "utf8");
  const [card, chart, metric] = await Promise.all([read("card"), read("chart-card"), read("metric")]);
  const parts = [];
  for (let at = 0; at < 8; at++) {
    parts.push(`<h2>第 ${at} 组</h2>`, `<p>${words(8)}。</p>`, card, chart, metric.replace(/"sales"/g, `"sales${at}"`));
    // Blocks of the document's own look, each corner case of the frame's corners (core.mjs cornersOf): a fill with square
    // corners ("box"), a border alone, round corners of its own (none), a fill that clips (none), a divider ("text").
    parts.push(`<div class="tinted">${words(6)}</div>`, `<div class="lined">${words(5)}</div>`, `<div class="rounded">${words(4)}</div>`, `<div class="clipped">${words(4)}</div>`, "<hr>",
      `<figure class="doc-figure tinted"><img class="doc-image" src="assets/image-gallery-pipeline.svg" alt=""><figcaption class="doc-figure-caption">${words(3)}</figcaption></figure>`,
      `<figure class="doc-figure lined"><img class="doc-image" src="assets/image-gallery-pipeline.svg" alt=""><figcaption class="doc-figure-caption">${words(3)}</figcaption></figure>`,
      card.replace('data-doc-component="gallery/card"', 'data-doc-component="gallery/card" class="flat"'));
    // Code written bare (a pre of its own, no kit wrapper around it) and as the kit writes it.
    parts.push(`<pre><code class="language-js">const bare${at} = ${at};</code></pre>`, `<pre>plain ${at}</pre>`, `<div class="doc-code" data-language="python"><pre><code>print(${at})</code></pre></div>`);
  }
  const css = ".tinted { background: #f4f1ea; padding: 8px; border-radius: 0; } .lined { border: 1px solid #ccc; border-radius: 0; } .rounded { background: #eef; border-radius: 6px; } .clipped { overflow: hidden; background: #efe; } .flat { border-radius: 0 !important; }";
  return galleryOf("自定义块", parts.join("\n"), "0b7c9a52-6f43-4a1d-9e2b-5c8d7e6f1a30", css);
}
async function corpus(dir) {
  const md = path.join(dir, "md");
  await fs.mkdir(md, { recursive: true });
  const pages = { "mixed.md": markdownOfSize(102400), "code-heavy.md": codeHeavy(), "front-matter.md": frontMatter(), "html-dense.md": htmlDense() };
  if (BIG) Object.assign(pages, { "big-mixed.md": markdownOfSize(728000), "big-tables.md": denseTables(300 * 1024) });
  const fixtures = path.join(projectRoot, "tests", "fixtures", "markdown");
  for (const name of await fs.readdir(fixtures)) if (name.endsWith(".md")) pages[`fixture-${name}`] = await fs.readFile(path.join(fixtures, name), "utf8");
  for (const [name, text] of Object.entries(pages)) await fs.writeFile(path.join(md, name), text);
  const gallery = path.join(dir, "gallery");
  await fs.mkdir(gallery, { recursive: true });
  await fs.copyFile(SAMPLE, path.join(gallery, "sample.html"));
  // The Component Catalog made a Gallery document of one .html (as tests/browser/kit-diff.mjs makes it), its assets beside it.
  const catalog = path.join(projectRoot, "tests", "fixtures", "component-catalog");
  const source = await fs.readFile(path.join(catalog, "doc.html"), "utf8");
  const meta = JSON.parse(await fs.readFile(path.join(catalog, "doc.json"), "utf8").catch(() => "{}"));
  const here = path.dirname(catalog);
  const facts = { nativeId: "7c0e4b4a-5a35-4c3b-9f1e-2d6f0a9d3c11", description: meta.description, look: meta.look, from: "component-catalog/doc.html", to: "component-catalog/component-catalog.html", base: baseOf(here), drive: driveOf(here), moved: () => null, targetOf: () => null, addressOf: () => null };
  const made = convertDocument(source, facts);
  const problems = made.problem ? [made.problem] : checkConversion(source, made.text, facts);
  if (problems.length > 0) throw new Error(`the Component Catalog is not converted: ${problems.join("; ")}`);
  await fs.writeFile(path.join(gallery, "catalog.html"), made.text);
  await fs.cp(path.join(catalog, "assets"), path.join(gallery, "assets"), { recursive: true });
  await fs.writeFile(path.join(gallery, "custom-blocks.html"), await customBlocks());
}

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
async function startServer(build, root) {
  const dirs = Object.fromEntries(["data", "home", "assets", "trash", "tmp"].map((name) => [name, path.join(root, name)]));
  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true });
  const port = await freePort();
  const env = { ...process.env, TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh" };
  delete env.GALLERY_NO_PACKS; // Gallery's block packs installed into this server's own (temporary) assets folder: its custom blocks draw
  const child = spawn(process.execPath, ["--max-old-space-size=2048", path.join(build, "dist", "server.mjs"), "--port", String(port)], { cwd: dirs.tmp, env, stdio: ["ignore", "pipe", "pipe"] });
  const output = [];
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const origin = `http://127.0.0.1:${port}`;
  for (let tries = 0; !(await fetch(`${origin}/`).then((r) => r.ok, () => false)); tries++) {
    if (child.exitCode !== null || tries > 300) {
      child.kill();
      throw new Error(`server did not start:\n${output.join("")}`);
    }
    await sleep(200);
  }
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((r) => r.json());
  return {
    origin, post,
    async stop() {
      if (child.exitCode === null) child.kill();
      await exited;
    },
  };
}
async function documentsOf(server, folder) {
  const answer = await server.post("folder-add", { path: folder, after: "docs" });
  if (!answer.id) throw new Error(`folder-add: ${JSON.stringify(answer)}`);
  const tree = await (await fetch(`${server.origin}/~${answer.id}/__gallery/folder/tree?dir=`)).json();
  return { id: answer.id, documents: (tree.documents ?? []).map((doc) => ({ path: doc.path, id: doc.id })) };
}

// ---------- one page as the editor leaves it ----------
async function editedPage(browser, url) {
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    if (PREPARE) await page.evaluateOnNewDocument((mode) => localStorage.setItem("gallery-edit:prepare", mode), PREPARE);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-ge-editing"), { timeout: 180000 });
    // Every text block prepared (a long page's while it is idle; a build before that prepares them all as it starts).
    if (PREPARE === "guards") await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "F13", bubbles: true })));
    await page.waitForFunction(() => !(globalThis.__galleryOverlays?.().later?.left > 0), { timeout: 180000, polling: 200 });
    await sleep(2000);
    return await page.evaluate(() => {
      const lines = [];
      // What differs from one opening to the next whatever the build: an element's page identity (data-ge-id, a random
      // prefix per page and a count) and a chip's key (data-ge-atom, a random prefix and a count: in the order the blocks
      // were prepared, a long page's not the page's), each numbered by first sight.
      const ids = new Map();
      const atoms = new Map();
      const canonical = (name, value) => {
        if (name === "data-ge-id") return `#${ids.get(value) ?? ids.set(value, ids.size).get(value)}`;
        if (name === "data-ge-atom") return `atom-${atoms.get(value) ?? atoms.set(value, atoms.size).get(value)}`;
        return value;
      };
      const walk = (element, depth) => {
        const marks = [...element.attributes].filter(({ name }) => name.startsWith("data-ge-") || name === "contenteditable").map(({ name, value }) => `${name}=${JSON.stringify(canonical(name, value))}`).sort();
        lines.push(`${depth} ${element.localName}${marks.length ? ` ${marks.join(" ")}` : ""}`);
        for (const child of element.children) walk(child, depth + 1);
      };
      walk(document.documentElement, 0);
      const count = (selector) => document.querySelectorAll(selector).length;
      return { lines, counts: { elements: lines.length, frames: count("[data-ge-frame]"), round: count("[data-ge-round]"), box: count('[data-ge-round="box"]'), text: count('[data-ge-round="text"]'), framed: count("[data-ge-framed]"), code: count("[data-ge-code]"), locked: count("[data-ge-lock]"), units: count("[data-ge-unit]") } };
    });
  } finally {
    await context.close();
  }
}

const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", "--enable-features=IsolateSandboxedIframes"] });
const seen = BUILDS.map(() => new Map()); // build -> path -> { lines, counts }
try {
  for (const [index, build] of BUILDS.entries()) {
    const root = path.join(temporary, `build-${index}`);
    const docs = path.join(root, "docs");
    await corpus(docs);
    const server = await startServer(build, root);
    try {
      for (const sub of ["md", "gallery"]) {
        const folder = await documentsOf(server, path.join(docs, sub));
        for (const doc of folder.documents) {
          const name = `${sub}/${doc.path}`;
          if (ONLY && !ONLY.some((only) => name.includes(only))) continue;
          const started = Date.now();
          const result = await editedPage(browser, `${server.origin}/~${folder.id}/generated/${doc.id}.html`).catch((error) => ({ error: String(error), lines: [], counts: {} }));
          seen[index].set(name, result);
          log(`build ${index} ${name}: ${result.error ?? JSON.stringify(result.counts)} (${Date.now() - started} ms)`);
          if (OUT) await fs.writeFile(path.join(OUT, `${index}-${name.replace(/[\\/]/g, "_")}.txt`), `${result.lines.join("\n")}\n`);
        }
      }
    } finally {
      await server.stop();
    }
  }
} finally {
  await browser.close().catch(() => {});
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

let differing = 0;
const rows = [];
for (const [name, a] of seen[0]) {
  const b = seen[1].get(name);
  if (!b || a.error || b.error) {
    differing++;
    rows.push({ name, error: a.error ?? b?.error ?? "missing in the second build" });
    continue;
  }
  const diffs = [];
  for (let at = 0; at < Math.max(a.lines.length, b.lines.length); at++) if (a.lines[at] !== b.lines[at]) diffs.push({ at, a: a.lines[at] ?? null, b: b.lines[at] ?? null });
  if (diffs.length > 0) differing++;
  rows.push({ name, elements: a.counts.elements, frames: a.counts.frames, round: `${a.counts.box}/${a.counts.text}`, code: a.counts.code, units: a.counts.units, differences: diffs.length, first: diffs.slice(0, LIMIT) });
}
console.log(JSON.stringify({ builds: BUILDS, pages: rows.length, differing, rows }, null, 1));
process.exit(differing > 0 ? 1 : 0);
