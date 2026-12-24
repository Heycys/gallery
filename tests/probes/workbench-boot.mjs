// How long the workbench itself takes to start on an address that names a document (a manual probe; about half a minute; docs/workbench.md
// "Starting"): a new tab, a new window, a reload. A server of its own (the release's, `node src/cli/release-build.mjs` first), temporary
// roots, a headless Chrome; each round a new tab goes to the document's address. In milliseconds from the navigation: html (the page's
// answer), js (its script here), react (the first thing drawn into #root), paint (first contentful paint), outline (asked, answered),
// frame (the document's iframe begins to load), docHtml, docPaint, ready (data-doc-ready), editor (it can be typed in); then every request
// of the first round after the warm-up, and the page's long tasks. `--fresh`: a new browser each round (nothing kept: no HTTP cache, no
// compiled code). `--mini`: the page told it is the desktop app's small window. `--home`: an address with no document.
// Usage: node tests/probes/workbench-boot.mjs [--rounds 7] [--fresh] [--mini] [--home] [--release-dir release/npm] [--port 4715]
//        [--file <a file instead>] [--trace <file.json>] [--profile <file.cpuprofile>] [--out <file.json>]
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";
import { pageLink } from "../../src/shared/page-links.mjs";
const flag = (name, otherwise) => { const at = process.argv.indexOf(name); return at < 0 ? otherwise : process.argv[at + 1]; };
const has = (name) => process.argv.includes(name);
const ROUNDS = Number(flag("--rounds", 7)), PORT = Number(flag("--port", 4715)), REL = path.resolve(flag("--release-dir", "release/npm"));
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-workbench-boot-")));
const dir = (name) => { const made = path.join(base, name); fs.mkdirSync(made, { recursive: true }); return made; };
const files = dir("files"), given = flag("--file", null), name = given ? path.basename(given) : "m28k.md";
if (given) fs.copyFileSync(given, path.join(files, name)); else fs.writeFileSync(path.join(files, name), await markdownOfSize(20_000));
const env = { ...process.env, GALLERY_DATA_DIR: dir("data"), GALLERY_ASSETS_DIR: dir("assets"), GALLERY_DEFAULT_WORKSPACE: dir("home"), GALLERY_SYSTEM_TRASH: dir("trash"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh" };
delete env.GALLERY_NO_START;
const server = spawn(process.execPath, [path.join(REL, "dist/server.mjs"), "--port", String(PORT)], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
let said = ""; server.stdout.on("data", (chunk) => said += chunk); server.stderr.on("data", (chunk) => said += chunk);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const origin = `http://127.0.0.1:${PORT}`;
const cpu = async () => { const read = () => os.cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + Object.values(times).reduce((a, b) => a + b, 0) }), { idle: 0, all: 0 }); const a = read(); await sleep(1500); const b = read(); return Math.round(100 - (100 * (b.idle - a.idle)) / (b.all - a.all)); };
const open = async () => puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--window-size=1280,900", "--no-first-run"], defaultViewport: null });
let browser = null;
try {
  let info = null;
  for (let i = 0; i < 150 && !info; i++) { await sleep(150); info = await fetch(`${origin}/__gallery/workspace/info`).then((r) => r.json(), () => null); }
  if (!info) throw new Error("server: " + said);
  const ask = (route, body) => fetch(origin + route, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((r) => r.json());
  const added = spawnSync(process.execPath, [path.join(REL, "bin/gallery.mjs"), "folder", "add", files], { env, encoding: "utf8", windowsHide: true });
  const id = JSON.parse(fs.readFileSync(path.join(base, "data/folders.json"), "utf8")).folders.find((each) => path.resolve(each.root) === path.resolve(files))?.id;
  if (!id) throw new Error(added.stdout + added.stderr);
  const ws = id.startsWith("fp-") ? id : `fp-${id}`, found = await ask(`/~${ws}/__gallery/folder/locate`, { path: name });
  const hash = has("--home") ? "" : `#~${ws}/${pageLink({ slug: found.doc.id, title: found.doc.name })}`;
  const round = async ({ trace = null, profile = null } = {}) => {
    if (has("--fresh")) { await browser?.close(); browser = null; }
    browser ??= await open();
    const page = await browser.newPage();
    if (has("--mini")) await page.evaluateOnNewDocument(() => { if (window === top) Object.defineProperty(window, "galleryDesktop", { value: { windowKind: "mini", platform: "win32" } }); });
    await page.evaluateOnNewDocument(() => {
      if (window !== top) return;
      const seen = (window.__boot = { long: [] }), now = () => Math.round(performance.now());
      performance.setResourceTimingBufferSize(3000);
      try { new PerformanceObserver((list) => { for (const e of list.getEntries()) seen.long.push(`${Math.round(e.startTime)}+${Math.round(e.duration)}`); }).observe({ type: "longtask", buffered: true }); } catch {}
      new MutationObserver(() => {
        if (document.getElementById("root")?.firstChild) seen.react ??= now();
        if (document.querySelector("iframe.report-frame")) seen.iframe ??= now();
      }).observe(document, { childList: true, subtree: true });
    });
    const client = profile ? await page.createCDPSession() : null;
    if (client) { await client.send("Profiler.enable"); await client.send("Profiler.setSamplingInterval", { interval: 200 }); await client.send("Profiler.start"); }
    if (trace) await page.tracing.start({ path: trace, categories: ["devtools.timeline", "v8", "disabled-by-default-v8.compile", "disabled-by-default-devtools.timeline", "blink.user_timing", "loading"] });
    await page.goto(`${origin}/${hash}`, { waitUntil: "commit" }).catch(() => page.goto(`${origin}/${hash}`));
    const one = await page.evaluate(async (home) => {
      const until = performance.now() + 15_000, r = Math.round;
      const paint = (win) => win.performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null;
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 8));
        const seen = window.__boot, frame = document.querySelector("iframe.report-frame"), doc = frame?.contentDocument, win = frame?.contentWindow;
        const off = win ? win.performance.timeOrigin - performance.timeOrigin : 0;
        if (doc?.documentElement && doc.URL !== "about:blank") {
          if (doc.documentElement.hasAttribute("data-doc-ready") && !frame.hasAttribute("data-pending")) seen.ready ??= r(performance.now());
          if (doc.documentElement.hasAttribute("data-ge-editing")) seen.editor ??= r(performance.now());
        }
        if (home ? performance.now() > 2500 : (seen.editor && performance.now() > seen.editor + 300) || performance.now() > until) {
          const nav = performance.getEntriesByType("navigation")[0], all = performance.getEntriesByType("resource");
          const js = all.find((e) => /\/assets\/index-.*\.js/.test(e.name)), outline = all.find((e) => /workspace\/outline/.test(e.name));
          const inner = win?.performance.getEntriesByType("navigation")[0];
          return { html: r(nav.responseEnd), js: js && r(js.responseEnd), react: seen.react, paint: r(paint(window)), outline: outline && r(outline.startTime), answered: outline && r(outline.responseEnd), iframe: seen.iframe, frame: inner && r(off), docHtml: inner && r(off + inner.responseEnd), docPaint: win && r(off + paint(win)), ready: seen.ready, editor: seen.editor, long: seen.long.join(" "), requests: all.map((e) => `${r(e.startTime)}-${r(e.responseEnd)} ${new URL(e.name).pathname.replace("/__gallery/", "…/")}${new URL(e.name).search.slice(0, 40)} ${r(e.encodedBodySize / 1024)}K${e.transferSize ? "" : " cached"}`) };
        }
      }
    }, has("--home"));
    if (client) fs.writeFileSync(profile, JSON.stringify((await client.send("Profiler.stop")).profile));
    if (trace) await page.tracing.stop();
    await page.close();
    await sleep(300);
    return one;
  };
  await round(); await round(); await round(); // the server's page made, the script's compiled code kept
  const busy = await cpu(), rows = [];
  for (let n = 0; n < ROUNDS; n++) rows.push(await round());
  if (flag("--trace", null)) await round({ trace: flag("--trace") });
  if (flag("--profile", null)) await round({ profile: flag("--profile") });
  const middle = (key) => { const all = rows.map((row) => row[key]).filter(Number.isFinite).sort((a, b) => a - b); return all.length ? all[Math.floor((all.length - 1) / 2)] : null; };
  const keys = ["html", "js", "react", "paint", "outline", "answered", "iframe", "frame", "docHtml", "docPaint", "ready", "editor"];
  console.log(`cpu ${busy}% before the ${ROUNDS} rounds${has("--fresh") ? ", a new browser each" : ""}${has("--mini") ? ", the small window" : ""}`);
  console.table([...rows.map((row) => Object.fromEntries(keys.map((key) => [key, row[key]]))), Object.fromEntries(keys.map((key) => [key, middle(key)]))]);
  console.log(rows[0].requests.join("\n")); console.log("long:", rows.map((row) => row.long).join(" | "));
  if (flag("--out", null)) fs.writeFileSync(flag("--out"), JSON.stringify({ busy, rows, middle: Object.fromEntries(keys.map((key) => [key, middle(key)])) }, null, 1));
} finally {
  await browser?.close().catch(() => {});
  spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  await sleep(500); try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
}
