// Usage: node --max-old-space-size=2048 tests/probes/later-write-compare.mjs --release-dirs <a>,<b> [--prepare late|guards|now] [--big]
//        [--only <name>,…] [--out <dir>]
//
// A manual probe (md-p7, docs/editor.md "Preparing later"): what two builds write into the file for the same edits made as soon
// as the page edits, before a long page has prepared its text blocks (src/editor/page/later.mjs). Each page (a mixed Markdown
// of 100 KB, the code-heavy one, the studio's sample, the component catalog's custom blocks; --big: a mixed one of 1 MB and
// dense tables of 300 KB) is opened in each build's server on temporary roots (enter-dom-compare.mjs's), and once
// `data-ge-editing` is set, without waiting: a click at the end of the first paragraph and words typed; Page Down three times,
// the down arrow forty and words; the window at the page's end, a click at the end of its last text block and words; Home and Backspace (joined
// with the block before it, where it can be); Ctrl+A twice and Esc; Ctrl+Z. Saved, the file's bytes are compared between the
// builds, a Gallery HTML file's random block ids numbered by first sight (and each build's file is written to --out). --prepare: the pages told how to prepare (editor.mjs prepareMode;
// "guards": none but by what reaches them). Exit code 1 when a file differs.
import "../unit/workspace-env.mjs";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const BUILDS = String(flag("--release-dirs", "")).split(",").filter(Boolean).map((dir) => path.resolve(dir));
const OUT = flag("--out", null);
const ONLY = flag("--only", null)?.split(",") ?? null;
const PREPARE = flag("--prepare", null);
const BIG = process.argv.includes("--big");
if (BUILDS.length !== 2) {
  console.error("usage: node tests/probes/later-write-compare.mjs --release-dirs <a>,<b> [--prepare mode] [--big] [--only names] [--out dir]");
  process.exit(2);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.error("[write]", ...args);
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-later-write-"));
if (OUT) await fs.mkdir(OUT, { recursive: true });

// ---------- the pages ----------
const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
let random = rng(11);
const word = () => ["数据", "页面", "编辑", "表格", "代码", "框", "文档", "alpha", "beta", "gamma"][Math.floor(random() * 10)];
const words = (n) => Array.from({ length: n }, word).join(" ");
function codeHeavy() {
  const out = ["# 代码很多的文档", ""];
  for (let at = 0; at < 400; at++) {
    out.push("```js", `const value${at} = ${at};`, "```", "", `${words(10)}。`, "");
    if (at % 5 === 0) out.push(`- ${words(4)}`, `- ${words(3)}`, "");
  }
  return `${out.join("\n")}\n`;
}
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
// The same pages for each build: made once.
let made = null;
function pagesOf() {
  random = rng(11);
  made ??= { "mixed.md": markdownOfSize(102400), "code-heavy.md": codeHeavy(), ...(BIG ? { "big-mixed.md": markdownOfSize(728000), "big-tables.md": denseTables(300 * 1024) } : {}) };
  return made;
}
async function corpus(dir) {
  const md = path.join(dir, "md");
  await fs.mkdir(md, { recursive: true });
  for (const [name, text] of Object.entries(pagesOf())) await fs.writeFile(path.join(md, name), text);
  const gallery = path.join(dir, "gallery");
  await fs.mkdir(gallery, { recursive: true });
  await fs.copyFile(path.join(projectRoot, "tests", "browser", "fixtures", "studio", "sample", "sample.html"), path.join(gallery, "sample.html"));
}

// ---------- a server of one build (as enter-dom-compare.mjs starts one) ----------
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
  const env = { ...process.env, TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_NO_PACKS: "1" };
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

// ---------- the edits ----------
// Where to click to put the caret at the end of the text block `which` ("first": the first paragraph's, "last": the page's
// last text block's), the window scrolled to it; null for none.
const spot = (page, which) => page.evaluate((which) => {
  const blocks = [...document.querySelectorAll("main [data-ge-block]")].filter((node) => node.getAttribute("data-ge-kind") !== "title" && !node.closest("header") && node.getClientRects().length > 0 && node.textContent.trim());
  const block = which === "first" ? blocks.find((node) => node.localName === "p") : blocks.at(-1);
  if (!block) return null;
  block.scrollIntoView({ block: "center" });
  const range = document.createRange();
  range.selectNodeContents(block);
  const rects = [...range.getClientRects()];
  const rect = rects.at(-1) ?? block.getBoundingClientRect();
  return { x: Math.max(rect.left + 1, rect.right - 2), y: rect.top + rect.height / 2 };
}, which);
async function edited(browser, url, file) {
  const context = await browser.createBrowserContext();
  const errors = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.setViewport({ width: 1280, height: 900 });
    if (PREPARE) await page.evaluateOnNewDocument((mode) => localStorage.setItem("gallery-edit:prepare", mode), PREPARE);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-ge-editing"), { timeout: 180000 });
    const waited = await page.evaluate(() => globalThis.__galleryOverlays?.().later?.left ?? 0);
    const click = async (which) => {
      const at = await spot(page, which);
      if (!at) return false;
      await page.mouse.click(at.x, at.y);
      await sleep(120);
      await page.keyboard.press("End");
      return true;
    };
    if (await click("first")) await page.keyboard.type("甲乙");
    for (let at = 0; at < 3; at++) await page.keyboard.press("PageDown");
    for (let at = 0; at < 40; at++) await page.keyboard.press("ArrowDown");
    await page.keyboard.type("丙");
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await sleep(100);
    if (await click("last")) {
      await page.keyboard.type("丁");
      await page.keyboard.press("Home");
      await page.keyboard.press("Backspace");
    }
    await page.keyboard.down("Control");
    await page.keyboard.press("a");
    await page.keyboard.press("a");
    await page.keyboard.up("Control");
    await sleep(150);
    await page.keyboard.press("Escape");
    await page.keyboard.down("Control");
    await page.keyboard.press("z");
    await page.keyboard.up("Control");
    // Saved: data-ge-save says so for a second running.
    let since = 0;
    for (const started = Date.now(); Date.now() - started < 60000;) {
      const state = await page.evaluate(() => document.documentElement.getAttribute("data-ge-save"));
      since = state === "saved" ? since || Date.now() : 0;
      if (since && Date.now() - since > 1200) break;
      await sleep(200);
    }
    const bytes = await fs.readFile(file);
    return { waited, errors, bytes, hash: createHash("sha256").update(bytes).digest("hex").slice(0, 16), size: bytes.length };
  } finally {
    await context.close();
  }
}

const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN"] });
const seen = BUILDS.map(() => new Map());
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
          const result = await edited(browser, `${server.origin}/~${folder.id}/generated/${doc.id}.html`, path.join(docs, sub, doc.path)).catch((error) => ({ error: String(error) }));
          seen[index].set(name, result);
          log(`build ${index} ${name}: ${result.error ?? `${result.size} bytes ${result.hash}, ${result.waited} waited as it edited, ${result.errors.length} errors`} (${Date.now() - started} ms)`);
          if (OUT && result.bytes) await fs.writeFile(path.join(OUT, `${index}-${name.replace(/[\\/]/g, "_")}`), result.bytes);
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

// A Gallery HTML file's block ids are random, given as it is first saved (data-block-id): compared numbered by first sight.
const canonical = (bytes) => {
  const ids = new Map();
  return String(bytes).replace(/data-block-id="([^"]*)"/g, (whole, id) => `data-block-id="#${ids.get(id) ?? ids.set(id, ids.size).get(id)}"`);
};
let differing = 0;
const rows = [];
for (const [name, a] of seen[0]) {
  const b = seen[1].get(name);
  const same = Boolean(a?.bytes && b?.bytes && canonical(a.bytes) === canonical(b.bytes));
  if (!same) differing++;
  rows.push({ name, same, a: a.error ?? `${a.size} ${a.hash}`, b: b?.error ?? `${b.size} ${b.hash}`, waited: [a.waited ?? null, b?.waited ?? null], errors: [...(a.errors ?? []), ...(b?.errors ?? [])].slice(0, 3) });
}
console.log(JSON.stringify({ builds: BUILDS, prepare: PREPARE, pages: rows.length, differing, rows }, null, 1));
process.exit(differing > 0 ? 1 : 0);
