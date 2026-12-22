// Usage: node --max-old-space-size=2048 tests/probes/md-page-trace.mjs [--sizes 300000,500000] [--trace] [--stack] [--invalidation]
//        [--cpu] [--direct] [--out <dir>] [--timeout <s>] [--keep] [--repeat <n>] [--release [--release-dir <dir>]]
//        [--type [--keys qwxyz] [--type-profile] [--type-trace]] [--tables] [--profile] [--seq 300000,small,300000]
//        [--kind mixed|table] [--settle <ms>]
//
// A manual probe (the large-Markdown fixes): a big Markdown's page (tests/fixtures/formats/generate.mjs markdownOfSize, chars
// in --sizes: 300000 is about 423 KB, 500000 about 704 KB) opened in an isolated server (Vite, as formats-baseline.mjs
// starts it, or --release: the release build's server, release/npm of this checkout or of --release-dir, built by
// node src/cli/release-build.mjs) and Chrome, from the click on its sidebar row (or --direct: the page's own address as a
// tab) until the editor is up (data-ge-editing), with the browser's trace recorded over it (--trace), and the trace read:
// every Recalculate Style (UpdateLayoutTree) and Layout, how many, how long, how many elements, and the JS that forced it
// (--stack: the trace's stacks). Also the page's own marks (performance.mark "ge:*", where a patch puts them in) and the
// CDP metrics. --type: a word typed mid-page after it opens, each key's delay and the save timed. --tables: every table's
// laid-out widths and marks, every element's box and the page's DOM written to --out (to compare two builds). Writes into
// a temporary folder and --out alone. --kind table: dense tables instead (denseTablesOfSize, --sizes in bytes: a
// one-line paragraph, then a table of 4 columns and 12 rows, again and again; the re-measure's "table" sample: 1048576 is
// its 1 MB of 1,463 tables). --settle <ms>: how long it waits once the page can be edited (1500), its idle work; the
// frame's first contentful paint (fcp) and its long tasks are read then (idleLongest: the longest that began once it could
// be edited, the kit's quiet table layout among them).
import "../unit/workspace-env.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { projectRoot, viteConfigFile } from "../../src/shared/paths.mjs";
import { denseTablesOfSize, markdownOfSize } from "../fixtures/formats/generate.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const SIZES = String(flag("--sizes", "300000")).split(",").filter(Boolean).map(Number);
const KIND = flag("--kind", "mixed");
const SETTLE = Number(flag("--settle", 1500)); // ms waited once the page can be edited (its idle work), before reading it
const TRACE = process.argv.includes("--trace");
const STACK = process.argv.includes("--stack");
const INVALIDATION = process.argv.includes("--invalidation");
const CPU = process.argv.includes("--cpu");
const DIRECT = process.argv.includes("--direct");
const KEEP = process.argv.includes("--keep");
const REPEAT = Number(flag("--repeat", 1));
// --seq 300000,small,300000: opened one after another in one workbench (--same: its context kept), "small" a tiny Markdown.
const SEQ = flag("--seq", null);
const PROFILE = process.argv.includes("--profile");
const RELEASE = process.argv.includes("--release");
const RELEASE_DIR = flag("--release-dir", null); // another checkout's release/npm (a build to compare with)
const OUT = flag("--out", null);
const TIMEOUT = Number(flag("--timeout", 420)) * 1000;
const TYPE = process.argv.includes("--type");
const TYPE_KEYS = String(flag("--keys", "qwxyz")); // what --type types
const TYPE_PROFILE = process.argv.includes("--type-profile");
const TYPE_TRACE = process.argv.includes("--type-trace"); // a trace of the typing alone (with style invalidations), to OUT // a CPU profile of the typing alone // after the start: a word typed in a paragraph mid-page, each key's delay and the save timed
const TABLES = process.argv.includes("--tables"); // every table's laid-out widths and marks written out (to compare two builds)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (n, d = 0) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
const log = (...args) => console.error("[trace]", ...args);

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-trace-"));
const dirs = { data: path.join(temporary, "data"), home: path.join(temporary, "home"), assets: path.join(temporary, "assets"), trash: path.join(temporary, "trash"), tmp: path.join(temporary, "tmp"), docs: path.join(temporary, "docs"), cache: path.join(projectRoot, "node_modules", ".cache", "vite-test", path.basename(temporary)) };
for (const [key, dir] of Object.entries(dirs)) if (key !== "cache") await fs.mkdir(dir, { recursive: true });
if (OUT) await fs.mkdir(OUT, { recursive: true });

async function cpuBusy(ms = 2000) {
  const read = () => os.cpus().reduce((sum, cpu) => ({ idle: sum.idle + cpu.times.idle, total: sum.total + Object.values(cpu.times).reduce((a, b) => a + b, 0) }), { idle: 0, total: 0 });
  const first = read();
  await sleep(ms);
  const second = read();
  return round((1 - (second.idle - first.idle) / (second.total - first.total)) * 100, 0);
}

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

async function startServer() {
  const port = await freePort();
  const env = {
    ...process.env, TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash,
    GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_VITE_CACHE_DIR: dirs.cache,
  };
  const releaseServer = path.join(RELEASE_DIR ? path.resolve(RELEASE_DIR) : path.join(projectRoot, "release", "npm"), "dist", "server.mjs");
  const child = spawn(process.execPath, RELEASE ? ["--max-old-space-size=2048", releaseServer, "--port", String(port), "--worker"] : ["--max-old-space-size=2048", path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"), "--config", viteConfigFile, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: RELEASE ? dirs.tmp : projectRoot, env, stdio: ["ignore", "pipe", "pipe"] });
  const output = [];
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  for (let tries = 0; ; tries++) {
    if (await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false)) break;
    if (child.exitCode !== null || tries > 600) {
      child.kill();
      throw new Error(`server did not start:\n${output.join("")}`);
    }
    await sleep(200);
  }
  const origin = `http://127.0.0.1:${port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  return {
    origin, output,
    post: (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((r) => r.json()),
    async stop() {
      if (child.exitCode === null) child.kill();
      await exited;
    },
  };
}

async function register(server, root) {
  const answer = await server.post("folder-add", { path: root, after: "docs" });
  if (!answer.id) throw new Error(`folder-add: ${JSON.stringify(answer)}`);
  const tree = await (await fetch(`${server.origin}/~${answer.id}/__gallery/folder/tree?dir=`)).json();
  const files = {};
  for (const doc of tree.documents ?? []) files[doc.path] = doc.id;
  return { id: answer.id, files };
}

const NAMES = ["Nodes", "JSEventListeners", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "TaskDuration", "LayoutCount", "RecalcStyleCount"];

// ---------- the trace, read ----------
// Reads the trace file as a stream of events (the file can be hundreds of MB): Chrome writes {"traceEvents":[ {...},\n{...} ]}.
async function readEvents(file, onEvent) {
  const text = await fs.readFile(file, "utf8").catch(() => null);
  if (text !== null && text.length < 400 * 1024 * 1024) {
    const parsed = JSON.parse(text);
    for (const event of parsed.traceEvents ?? parsed) onEvent(event);
    return;
  }
  throw new Error("trace too large to read whole");
}

const frameName = (frame) => `${frame.functionName || "(anon)"} ${String(frame.url ?? "").replace(/^.*\/src\//, "src/").replace(/\?.*$/, "")}:${(frame.lineNumber ?? 0) + 1}`;

async function analyse(file, rendererHint) {
  const events = [];
  await readEvents(file, (event) => {
    if (event.ph === "X" || event.ph === "B" || event.ph === "E" || event.ph === "I" || event.ph === "i") {
      if (/^(UpdateLayoutTree|Layout|ScheduleStyleRecalculation|InvalidateLayout|StyleRecalcInvalidationTracking|StyleInvalidatorInvalidationTracking|LayoutInvalidationTracking|FunctionCall|EvaluateScript|TimerFire|FireAnimationFrame|ParseHTML|v8.compile|RunTask|ThreadControllerImpl::RunTask|EventDispatch|MarkDOMContent|MarkLoad|IntersectionObserverController::computeIntersections|UpdateLayerTree|Paint|PrePaint|Layerize|HitTest|ParseAuthorStyleSheet|ScheduleStyleInvalidationTracking|ProfileChunk|Profile)$/.test(event.name)) events.push(event);
    }
  });
  // The renderer thread that ran most UpdateLayoutTree: the document's.
  const byThread = new Map();
  for (const e of events) if (e.name === "UpdateLayoutTree" && e.ph === "X") byThread.set(`${e.pid}:${e.tid}`, (byThread.get(`${e.pid}:${e.tid}`) ?? 0) + e.dur);
  const [main] = [...byThread.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  const onMain = events.filter((e) => `${e.pid}:${e.tid}` === main);
  const sum = (list) => list.reduce((s, e) => s + (e.dur ?? 0), 0) / 1000;
  const styles = onMain.filter((e) => e.name === "UpdateLayoutTree" && e.ph === "X");
  const layouts = onMain.filter((e) => e.name === "Layout" && e.ph === "X");
  // Forced: within a script (a stack in its beginData), else in a frame's lifecycle.
  const stackOf = (e) => e.args?.beginData?.stackTrace ?? e.args?.data?.stackTrace ?? null;
  const group = (list) => {
    const out = new Map();
    for (const e of list) {
      const stack = stackOf(e);
      const key = stack?.length ? stack.slice(0, 3).map(frameName).join(" < ") : "(no stack: frame lifecycle or not recorded)";
      const row = out.get(key) ?? { key, n: 0, ms: 0, elements: 0, maxMs: 0 };
      row.n++;
      row.ms += (e.dur ?? 0) / 1000;
      row.maxMs = Math.max(row.maxMs, (e.dur ?? 0) / 1000);
      row.elements += e.args?.elementCount ?? e.args?.beginData?.dirtyObjects ?? 0;
      out.set(key, row);
    }
    return [...out.values()].sort((a, b) => b.ms - a.ms).slice(0, 25).map((r) => ({ ...r, ms: round(r.ms, 1), maxMs: round(r.maxMs, 1) }));
  };
  const buckets = (list, field) => {
    const sizes = [0, 10, 100, 1000, 10000, 50000, Infinity];
    const out = sizes.slice(0, -1).map((low, i) => ({ range: `${low}-${sizes[i + 1]}`, n: 0, ms: 0 }));
    for (const e of list) {
      const v = field(e) ?? 0;
      const at = sizes.findIndex((low, i) => v >= low && v < sizes[i + 1]);
      out[at].n++;
      out[at].ms += (e.dur ?? 0) / 1000;
    }
    return out.map((r) => ({ ...r, ms: round(r.ms, 1) }));
  };
  const scripts = onMain.filter((e) => (e.name === "FunctionCall" || e.name === "EvaluateScript" || e.name === "TimerFire" || e.name === "FireAnimationFrame") && e.ph === "X");
  // Top-level script calls by function (not nested): the biggest.
  const topScripts = scripts.sort((a, b) => b.dur - a.dur).slice(0, 15).map((e) => ({ name: e.name, ms: round(e.dur / 1000, 1), fn: e.args?.data?.functionName ?? null, url: String(e.args?.data?.url ?? "").replace(/^.*\/src\//, "src/").replace(/\?.*$/, ""), line: e.args?.data?.lineNumber ?? null, ts: e.ts }));
  // Style recalcs inside each top script (by timestamp containment).
  const within = (outer, list) => list.filter((e) => e.ts >= outer.ts && e.ts + (e.dur ?? 0) <= outer.ts + outer.dur * 1000);
  const big = scripts.filter((e) => e.dur > 200_000).sort((a, b) => a.ts - b.ts).map((e) => {
    const inner = within({ ts: e.ts, dur: e.dur / 1000 }, styles);
    const innerLayout = within({ ts: e.ts, dur: e.dur / 1000 }, layouts);
    return { name: e.name, ms: round(e.dur / 1000), fn: e.args?.data?.functionName ?? null, url: String(e.args?.data?.url ?? "").replace(/^.*\/src\//, "src/").replace(/\?.*$/, ""), line: e.args?.data?.lineNumber, styleN: inner.length, styleMs: round(sum(inner)), layoutN: innerLayout.length, layoutMs: round(sum(innerLayout)) };
  });
  const invalidations = onMain.filter((e) => /InvalidationTracking/.test(e.name));
  const invGroups = new Map();
  for (const e of invalidations) {
    const d = e.args?.data ?? {};
    const key = `${e.name} | ${d.reason ?? d.invalidationList?.[0]?.classes ?? ""} | ${d.selectorPart ?? ""} ${d.changedAttribute ?? d.changedClass ?? d.changedId ?? d.changedPseudo ?? ""} | ${(d.stackTrace ?? []).slice(0, 2).map(frameName).join(" < ")}`;
    invGroups.set(key, (invGroups.get(key) ?? 0) + 1);
  }
  return {
    thread: main,
    style: { n: styles.length, ms: round(sum(styles)), elements: styles.reduce((s, e) => s + (e.args?.elementCount ?? 0), 0), byElementCount: buckets(styles, (e) => e.args?.elementCount), top: group(styles), largest: styles.sort((a, b) => b.dur - a.dur).slice(0, 8).map((e) => ({ ms: round(e.dur / 1000, 1), elements: e.args?.elementCount, stack: (stackOf(e) ?? []).slice(0, 4).map(frameName) })) },
    layout: { n: layouts.length, ms: round(sum(layouts)), byDirty: buckets(layouts, (e) => e.args?.beginData?.dirtyObjects), top: group(layouts), largest: layouts.sort((a, b) => b.dur - a.dur).slice(0, 8).map((e) => ({ ms: round(e.dur / 1000, 1), dirty: e.args?.beginData?.dirtyObjects, total: e.args?.beginData?.totalObjects, stack: (stackOf(e) ?? []).slice(0, 4).map(frameName) })) },
    scripts: { n: scripts.length, topLevelMs: round(sum(scripts)), top: topScripts, big },
    invalidations: [...invGroups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30),
  };
}

// A CPU profile (CDP Profiler) read: self and total time by function (a function's total counted once per sample even when recursive).
function summarizeProfile(profile) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const name = (node) => `${node.callFrame.functionName || "(anon)"} ${String(node.callFrame.url).replace(/^.*\/src\//, "src/").replace(/\?.*$/, "")}:${node.callFrame.lineNumber + 1}`;
  const self = new Map(), total = new Map();
  const deltas = profile.timeDeltas ?? [];
  for (let at = 0; at < profile.samples.length; at++) {
    const ms = (deltas[at + 1] ?? deltas[at] ?? 0) / 1000;
    let node = byId.get(profile.samples[at]);
    const key = name(node);
    self.set(key, (self.get(key) ?? 0) + ms);
    const seen = new Set();
    for (; node; node = byId.get(parent.get(node.id))) {
      const k = name(node);
      if (seen.has(k)) continue;
      seen.add(k);
      total.set(k, (total.get(k) ?? 0) + ms);
    }
  }
  const top = (map, n) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, ms]) => [Math.round(ms), k]);
  return { self: top(self, 40), total: top(total, 60) };
}

// ---------- run ----------
const executablePath = findBrowser();
const browser = await puppeteer.launch({ executablePath, headless: !process.env.HEADFUL, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", "--enable-features=IsolateSandboxedIframes"], protocolTimeout: TIMEOUT + 60000 });
let server = null;
const results = [];
try {
  const names = [];
  for (const chars of SIZES) {
    const name = `md-${chars}.md`;
    await fs.writeFile(path.join(dirs.docs, name), KIND === "table" ? denseTablesOfSize(chars) : markdownOfSize(chars));
    names.push(name);
  }
  await fs.writeFile(path.join(dirs.docs, "small.md"), "# 小\n\n一段文字。\n");
  server = await startServer();
  const folder = await register(server, dirs.docs);
  // Vite's dependencies bundled once (a developer's second start).
  {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.goto(`${server.origin}/~${folder.id}/generated/${folder.files["small.md"]}.html`, { waitUntil: "load" });
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-ge-editing"), { timeout: 120000 });
    await context.close();
  }
  const opens = SEQ ? SEQ.split(",").map((each) => (each === "small" ? "small.md" : `md-${each}.md`)) : names.flatMap((name) => Array.from({ length: REPEAT }, () => name));
  let shared = null;
  let index = 0;
  for (const name of opens) {
    const round_ = index++;
    const bytes = (await fs.stat(path.join(dirs.docs, name))).size;
    const fileId = folder.files[name];
    const cpuBefore = await cpuBusy();
    const fresh = !SEQ || !shared;
    const context = fresh ? await browser.createBrowserContext() : shared.context;
    const page = fresh ? await context.newPage() : shared.page;
    if (SEQ) shared = { context, page };
    if (fresh) await page.setViewport({ width: 1280, height: 900 });
    const url = `${server.origin}/~${folder.id}/generated/${fileId}.html`;
    let frameFinder;
    if (!DIRECT && fresh) {
      await page.goto(`${server.origin}/`, { waitUntil: "load" });
      await page.waitForSelector(".section[data-folder] .row.folder-doc", { timeout: 60000 });
      await sleep(1000);
    }
    const traceFile = OUT && TRACE ? path.join(OUT, `${name}-${round_}${DIRECT ? "-direct" : ""}.trace.json`) : null;
    const categories = ["devtools.timeline", "disabled-by-default-devtools.timeline", ...(STACK ? ["disabled-by-default-devtools.timeline.stack"] : []), ...(INVALIDATION ? ["disabled-by-default-devtools.timeline.invalidationTracking"] : []), ...(CPU ? ["disabled-by-default-v8.cpu_profiler"] : [])];
    const cdp = await page.createCDPSession();
    await cdp.send("Performance.enable");
    const metricsNow = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.filter((m) => NAMES.includes(m.name)).map((m) => [m.name, m.name.endsWith("Duration") ? m.value * 1000 : m.value]));
    const metrics0 = await metricsNow();
    if (PROFILE) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
      await cdp.send("Profiler.start");
    }
    if (traceFile) await page.tracing.start({ path: traceFile, categories });
    const t0 = Date.now();
    if (DIRECT) {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
      frameFinder = () => page.mainFrame();
    } else {
      await page.evaluate((folderId, name) => document.querySelector(`.section[data-folder="${folderId}"] .row.folder-doc[data-path="${name}"]`).click(), folder.id, name);
      frameFinder = () => page.frames().find((frame) => frame.url().includes(`/${fileId}.html`));
    }
    let marks = {};
    let frame = null;
    for (;;) {
      frame = frameFinder();
      const state = frame ? await Promise.race([frame.evaluate(() => ({ content: Boolean(document.querySelector("h1, h2, p")), editing: document.documentElement.hasAttribute("data-ge-editing"), ready: document.documentElement.hasAttribute("data-doc-ready") })).catch(() => null), sleep(10000).then(() => null)]) : null;
      const at = Date.now() - t0;
      if (state?.content && marks.content === undefined) marks.content = at;
      if (state?.editing && marks.editing === undefined) marks.editing = at;
      if (state?.ready && marks.ready === undefined) marks.ready = at;
      if (marks.editing !== undefined) break;
      if (at > TIMEOUT) {
        marks.timedOut = true;
        break;
      }
      await sleep(30);
    }
    await sleep(SETTLE); // what follows the start (idle work, the kit's quiet layout)
    marks.settledAt = Date.now() - t0;
    // The frame's first contentful paint (the first screen: its DOM holds the words seconds before they are drawn) and
    // its long tasks so far (buffered), those that began once it could be edited apart (the kit's quiet layout among them:
    // typing waits for them), on the clock of the click.
    if (frame) {
      const painted = await frame.evaluate(() => new Promise((resolve) => {
        const long = [];
        new PerformanceObserver((list) => { for (const entry of list.getEntries()) long.push([entry.startTime, entry.duration]); }).observe({ type: "longtask", buffered: true });
        setTimeout(() => resolve({ origin: performance.timeOrigin, fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null, long }), 50);
      })).catch(() => null);
      if (painted) {
        const at = (ms) => Math.round(painted.origin + ms - t0);
        if (painted.fcp !== null) marks.fcp = at(painted.fcp);
        const after = painted.long.filter(([start]) => marks.editing !== undefined && at(start) >= marks.editing);
        marks.longest = Math.round(Math.max(0, ...painted.long.map(([, ms]) => ms)));
        marks.idleLongest = Math.round(Math.max(0, ...after.map(([, ms]) => ms)));
        marks.idleLong = Math.round(after.reduce((sum, [, ms]) => sum + ms, 0));
      }
    }
    if (TABLES && frame && OUT) {
      await sleep(5000); // the kit's idle relayout
      const tables = await frame.evaluate(() => [...document.querySelectorAll("table.doc-table")].map((table) => {
        const wrapper = table.parentElement;
        const cols = [...table.querySelectorAll(":scope > colgroup > col")].map((col) => col.style.width).join(",");
        const cells = [...table.querySelectorAll("th, td")].map((cell) => `${cell.getAttribute("data-column-kind") ?? ""}/${cell.getAttribute("data-column-wrap") ?? "-"}`).join(";");
        const marks = ["data-doc-whole", "data-doc-layout", "data-doc-min-width"].map((name) => wrapper.getAttribute(name)).join("|");
        const bars = wrapper.querySelector(".doc-scrollbars, [data-doc-scrollbars]");
        return [table.style.width, wrapper.style.width, cols, marks, cells, bars ? [bars.hasAttribute("data-x"), bars.hasAttribute("data-y"), bars.hasAttribute("data-more")].join("") : "", Math.round(table.getBoundingClientRect().width * 100) / 100].join(" # ");
      })).catch((error) => [String(error)]);
      await fs.writeFile(path.join(OUT, `${name}-${round_}.tables.txt`), tables.join(String.fromCharCode(10)));
      // Where every element of the page stands (to compare two stylesheets), and how often the pairs the rewritten rules are about occur.
      const boxes = await frame.evaluate(() => {
        const page = document.querySelector(".doc-page") || document.body;
        const pairs = Object.fromEntries([":is(.doc-code, .doc-diff) + :is(.doc-code, .doc-diff)", ":is(ul, ol) + :is(ul, ol)", ".doc-details + .doc-details", "ol.doc-flow", ".doc-figure"].map((selector) => [selector, page.querySelectorAll(selector).length]));
        const r = (value) => Math.round(value * 100) / 100;
        const lines = [...page.querySelectorAll("*")].map((element) => { const box = element.getBoundingClientRect(); return `${element.tagName} ${r(box.top + scrollY)} ${r(box.left)} ${r(box.width)} ${r(box.height)}`; });
        return [JSON.stringify(pairs), ...lines];
      }).catch((error) => [String(error)]);
      await fs.writeFile(path.join(OUT, `${name}-${round_}.boxes.txt`), boxes.join(String.fromCharCode(10)));
      const dom = await frame.evaluate(() => document.documentElement.outerHTML).catch((error) => String(error));
      await fs.writeFile(path.join(OUT, `${name}-${round_}.dom.html`), dom);
    }
    const pageInfo = frame ? await frame.evaluate(() => ({
      nodes: document.getElementsByTagName("*").length, blocks: document.querySelectorAll("[data-ge-block]").length, editable: document.querySelectorAll("[contenteditable='true']").length,
      marks: performance.getEntriesByType("mark").filter((m) => m.name.startsWith("ge:")).map((m) => [m.name, Math.round(m.startTime)]),
      measures: performance.getEntriesByType("measure").filter((m) => m.name.startsWith("ge:")).map((m) => [m.name, Math.round(m.duration)]),
      nav: (() => { const n = performance.getEntriesByType("navigation")[0]; return n ? { responseStart: Math.round(n.responseStart), responseEnd: Math.round(n.responseEnd), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) } : null; })(),
    })).catch((error) => ({ error: String(error) })) : null;
    // The CDP metrics of the document's own target where it is one, else of the page (the workbench and the frame together).
    const metrics1 = await metricsNow();
    let profileSummary = null;
    if (PROFILE) {
      const { profile } = await cdp.send("Profiler.stop");
      if (OUT) await fs.writeFile(path.join(OUT, `${name}-${round_}.cpuprofile`), JSON.stringify(profile));
      profileSummary = summarizeProfile(profile);
    }
    const metrics = Object.fromEntries(Object.keys(metrics1).map((k) => [k, round(/Duration|Count/.test(k) ? metrics1[k] - (metrics0[k] ?? 0) : metrics1[k])]));
    if (traceFile) await page.tracing.stop();
    let typing = null;
    if (TYPE && frame) {
      // A paragraph in the middle of the page, its end clicked, then 5 letters typed 200 ms apart: for each key, the
      // time from its keydown to the frame after it painted (a task after the next animation frame); the page's long
      // tasks meanwhile; and the writes the page sends (any request not a GET), from the first key to their answer.
      await frame.evaluate(() => {
        const ps = [...document.querySelectorAll("main p")].filter((p) => p.isContentEditable || p.closest("[contenteditable='true']"));
        const p = ps[Math.floor(ps.length / 2)];
        p.scrollIntoView({ block: "center" });
        globalThis.__mdTarget = p;
        globalThis.__mdKeys = [];
        globalThis.__mdLong = [];
        new PerformanceObserver((list) => { for (const entry of list.getEntries()) globalThis.__mdLong.push([Math.round(entry.startTime), Math.round(entry.duration)]); }).observe({ type: "longtask", buffered: false });
        // from the key's event time (when the browser got it, so a key that waited behind a long task counts its wait)
        document.addEventListener("keydown", (event) => { const at = event.timeStamp; requestAnimationFrame(() => setTimeout(() => globalThis.__mdKeys.push(Math.round(performance.now() - at)), 0)); }, true);
      });
      await sleep(800);
      const target = await frame.evaluateHandle(() => globalThis.__mdTarget);
      const box = await target.boundingBox();
      const writes = [];
      const tType = Date.now();
      const onRequest = (request) => { if (request.method() !== "GET") writes.push({ url: request.url().replace(server.origin, ""), method: request.method(), sent: Date.now() - tType, request }); };
      const onDone = (request) => { const write = writes.find((entry) => entry.request === request); if (write) write.answered = Date.now() - tType; };
      page.on("request", onRequest);
      page.on("requestfinished", onDone);
      page.on("requestfailed", onDone);
      if (TYPE_TRACE && OUT) await page.tracing.start({ path: path.join(OUT, `${name}-${round_}.typing.trace.json`), categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.stack", "disabled-by-default-devtools.timeline.invalidationTracking"] });
      if (TYPE_PROFILE) {
        await cdp.send("Profiler.enable");
        await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
        await cdp.send("Profiler.start");
      }
      await page.mouse.click(box.x + box.width - 3, box.y + box.height - 6);
      await sleep(400);
      const typeMetrics0 = await metricsNow();
      const t1 = Date.now();
      for (const key of TYPE_KEYS) { await page.keyboard.type(key); await sleep(200); }
      const typed = Date.now() - t1;
      await sleep(1000); // the keys' own work, before the save's
      const typeMetrics1 = await metricsNow();
      const keyMetrics = Object.fromEntries(Object.keys(typeMetrics1).filter((k) => /Duration|Count/.test(k)).map((k) => [k, round(typeMetrics1[k] - (typeMetrics0[k] ?? 0))]));
      // the save: until a write was answered and none is open, or 120 s
      for (const until = Date.now() + 120000; Date.now() < until; await sleep(100)) if (writes.some((write) => /commit/.test(write.url)) && writes.every((write) => write.answered !== undefined) && Date.now() - tType - Math.max(...writes.map((write) => write.answered)) > 3000) break;
      page.off("request", onRequest);
      page.off("requestfinished", onDone);
      page.off("requestfailed", onDone);
      const inFrame = await frame.evaluate(() => ({ keys: globalThis.__mdKeys, long: globalThis.__mdLong, text: globalThis.__mdTarget.textContent.slice(-12) })).catch((error) => ({ error: String(error) }));
      if (TYPE_TRACE && OUT) await page.tracing.stop();
      let typeProfile = null;
      if (TYPE_PROFILE) {
        const { profile } = await cdp.send("Profiler.stop");
        if (OUT) await fs.writeFile(path.join(OUT, `${name}-${round_}.typing.cpuprofile`), JSON.stringify(profile));
        typeProfile = summarizeProfile(profile);
      }
      typing = { typed, keyMetrics, ...inFrame, writes: writes.map(({ request, ...rest }) => rest), profile: typeProfile };
    }
    const cpuAfter = await cpuBusy();
    const frames = await page.evaluate(() => [...document.querySelectorAll("iframe")].map((each) => ({ src: each.src.replace(/^.*\/generated\//, ""), pending: each.hasAttribute("data-pending"), shown: getComputedStyle(each).display !== "none" && getComputedStyle(each).visibility !== "hidden" }))).catch(() => null);
    const result = { name, bytes, round: round_, direct: DIRECT, cpuBefore, cpuAfter, marks, page: pageInfo, typing, metrics, frames, profile: profileSummary };
    if (traceFile) {
      const stat = await fs.stat(traceFile);
      result.traceMB = round(stat.size / 2 ** 20, 1);
      try {
        result.trace = await analyse(traceFile);
      } catch (error) {
        result.traceError = String(error);
      }
    }
    log(name, JSON.stringify({ bytes, cpuBefore, cpuAfter, marks, nodes: pageInfo?.nodes, metrics }));
    results.push(result);
    if (OUT) await fs.writeFile(path.join(OUT, `${name}-${round_}${DIRECT ? "-direct" : ""}.result.json`), `${JSON.stringify(result, null, 1)}\n`);
    if (!SEQ) await context.close();
  }
  console.log(JSON.stringify(results, null, 1));
} finally {
  await browser.close().catch(() => {});
  await server?.stop().catch(() => {});
  if (!KEEP) {
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    await fs.rm(dirs.cache, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  } else log("kept", temporary);
}
