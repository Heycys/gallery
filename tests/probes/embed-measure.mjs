// Usage: node --max-old-space-size=2048 tests/probes/embed-measure.mjs [--release] [--release-dir <folder>] [--cases open,hot,typing,cycle] [--files md,csv,image,text]
//        [--reps 3] [--cycles 50] [--cycle-kb 300] [--typed 60] [--quick] [--out <file.json>] [--keep] [--open-timeout 120]
//
// What a file costs a reader when a host's panel shows it, beside what it costs in the workbench alone (H20 `host-measure` of the multi-host
// plan, D4 of its table: "单独用和嵌入时的冷开首屏、可编辑时间、热切换、离开耗时、输入响应、内存和关闭后回落"). Not part of kit:check; writes nothing
// outside a temporary folder (and Vite's cache folder under node_modules/.cache/vite-test/, taken away after), changes nothing in the product.
//
// An isolated server (a Vite as `npm run dev:local` runs it, or with --release the release's own, release/npm/dist/server.mjs) on a port of
// GALLERY_TEST_PORTS: GALLERY_DATA_DIR, GALLERY_DEFAULT_WORKSPACE, GALLERY_ASSETS_DIR and GALLERY_SYSTEM_TRASH in the temporary folder; and an
// installed Chrome driven by puppeteer-core, as tests/probes/formats-baseline.mjs drives it (the window's own viewport, no DevTools Network
// domain). The embed is a host of the SDK (tests/fixtures/embed-host/host-v2.mjs: its process asks Gallery through the SDK's Node side, its
// page frames each panel through the built client), so what is timed is what a host that ships the SDK would see.
//
// The files (made in the temporary folder, none kept in the repository; --quick makes them small, to see that the probe runs):
//   md     a Markdown of 1 MB (markdownOfSize: headings, lists, tables, code, quotes)
//   csv    a CSV of about 8 MB (2 MB and over: the embed shows its raw lines as a window)
//   image  a PNG of 12 megapixels (about 8 MB), a snapshot's picture
//   text   a log of 19.4 MB (a snapshot of text takes 20,000,000 bytes at most): the largest text a panel shows, as a window
// and, for the editing, a .txt of 1.5 MB (the editing tier of the text surface, "typing" below).
//
// Cases (--cases; all four by default):
//   open     each file opened alone (the workbench: a click on its row in the sidebar) and in a host's panel (a snapshot, read only; a file's
//            grant to edit and a buffer of the host's memory to edit, for md and the 1.5 MB text), on a server of its own each time: cold (the
//            first open of it on that server and in that browser context), then --reps (3) hot opens (another document between). For each:
//              frame        the document's iframe is in the page (alone) / the panel's frame is in the host's page (embed: the show() call)
//              firstScreen  the first content is in front of the reader (the later of the content and the page shown; the embed's page is
//                           hidden until its host's first word that shows it)
//              usable       alone: the page is up as a reader works in it (Markdown's editor started, a table's rows drawn); in a panel: the
//                           SDK's open() answered ready (`ready`), and for a panel that edits, the text surface there and not read only
//                           (`editable`)
//            in the host's process (before the panel): `handIn`, what its three requests (the bundle, the grant, the panel) took.
//            The memory (the server's private working set, the browser's renderers and all its processes, the page's JS heap after a
//            garbage collection, the nodes and listeners it holds) with nothing open, with the file open and settled, after it is let go
//            (the panel disposed and its frame taken away; alone: another document shown, the frames kept warm), and after the browser's
//            context is closed; the first as a base, the others as a part of the base's difference that stays.
//   hot      on a host's panel of each file (a snapshot): `reveal` of a line (--reps times, lines spread through the file) from the host's
//            call to the page's `place`; the view changed (rendered ⇄ source for a Markdown, the raw lines of the others where they have
//            two: one `open` with the other view, the page loaded again); the panel hidden and shown again and put at a line; and its
//            leaving, `prepareClose` (the host's call to its answer: nothing to save, a panel that is read only) and its disposal.
//   typing   the 1.5 MB text typed in at a steady pace (40 ms a key, --typed 60 keys): alone (the workbench), and in a panel on a file's
//            grant and on a buffer of the host's memory: the keys' time to the frame after them (the page's own frame callback and the task
//            after it: no presentation feedback), the browser's Event Timing (what INP reads), the page's longest frame gap, and whether
//            every character is in the file (the host's memory) at the end and how long after the last key that took.
//   cycle    panels opened and closed --cycles (50) times, three at once in a host's page (the Markdown, the text of 19.4 MB, a buffer of
//            1.5 MB to edit) and all let go (prepareClose, dispose, frames taken away, grants revoked, the buffer dropped): the memory read
//            after a few warm-up cycles and every ten, its slope and its growth over the second half of the cycles, the page's frames,
//            documents, nodes and listeners (a leak shows in them before it shows in the megabytes), the server's threads and connections.
//
// Every time in milliseconds, from the host's call (the click on the row) as read at the page's clock, where the probe next looks (about every
// 20 ms: a time is true to that). The machine's busy share (CPU) and free memory are read before and after and said in the output: another
// piece of work on the machine moves every number here, and a probe run while others run says so (info.machine).
//
// --release: the release's own server (after `node src/cli/release-build.mjs`) is what a reader runs; Vite is what a developer runs, its pages
// made of modules it transforms.
import "../unit/workspace-env.mjs";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import zlib from "node:zlib";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { projectRoot, viteConfigFile } from "../../src/shared/paths.mjs";
import { MB, markdownOfSize, writeCsv, writeLog, writeText } from "../fixtures/formats/generate.mjs";
import { bundleOf, reportBundle, sha256 } from "../fixtures/embed-host/host.mjs";
import { startSdkHost } from "../fixtures/embed-host/host-v2.mjs";
import { browserMemory, processTable } from "./process-metrics.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const has = (name) => process.argv.includes(name);
const QUICK = has("--quick");
const CASES = String(flag("--cases", "open,hot,typing,cycle")).split(",").filter(Boolean);
const FILES = String(flag("--files", "md,csv,image,text")).split(",").filter(Boolean);
const REPS = Number(flag("--reps", 3));
const CYCLES = Number(flag("--cycles", QUICK ? 6 : 50));
const TYPED = Number(flag("--typed", 60));
const CYCLE_KB = Number(flag("--cycle-kb", QUICK ? 100 : 300)); // the Markdown of the cycles (characters, as markdownOfSize counts them): three panels of the 1 MB one a cycle, fifty times, is more than a busy machine's memory keeps
const OPEN_TIMEOUT = Number(flag("--open-timeout", 120)) * 1000;
const OUT = flag("--out", null);
const KEEP = has("--keep");
const RELEASE_DIR = flag("--release-dir", null);
const RELEASE = has("--release") || Boolean(RELEASE_DIR);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (number, digits = 0) => (Number.isFinite(number) ? Math.round(number * 10 ** digits) / 10 ** digits : null);
const log = (...args) => console.error("[probe]", ...args);
const percentile = (sorted, share) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] : null);
/** `list` (what is not a number left out) as { n, p50, p95, min, max }. */
const spread = (list) => {
  const sorted = list.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  return { n: sorted.length, p50: round(percentile(sorted, 0.5), 1), p95: round(percentile(sorted, 0.95), 1), min: round(sorted[0] ?? null, 1), max: round(sorted.at(-1) ?? null, 1) };
};
/** The least-squares slope of y over x, `points` [[x, y]] (null with fewer than 2 distinct x). */
const slope = (points) => {
  const usable = points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const n = usable.length;
  const mx = usable.reduce((sum, [x]) => sum + x, 0) / (n || 1);
  const my = usable.reduce((sum, [, y]) => sum + y, 0) / (n || 1);
  const sxx = usable.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
  return n >= 2 && sxx > 0 ? round(usable.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) / sxx, 3) : null;
};

// ---------- the machine ----------
async function cpuBusy(ms = 2000) {
  const read = () => os.cpus().reduce((sum, cpu) => ({ idle: sum.idle + cpu.times.idle, total: sum.total + Object.values(cpu.times).reduce((a, b) => a + b, 0) }), { idle: 0, total: 0 });
  const first = read();
  await sleep(ms);
  const second = read();
  return round((1 - (second.idle - first.idle) / (second.total - first.total)) * 100, 0);
}
const machine = async () => ({
  os: `${os.type()} ${os.release()} (${os.platform()} ${os.arch()})`, cpu: os.cpus()[0]?.model, cores: os.cpus().length, memoryGB: round(os.totalmem() / 2 ** 30, 1), freeMemoryGB: round(os.freemem() / 2 ** 30, 1),
  node: process.version, cpuBusyPercent: await cpuBusy(), when: new Date().toISOString(),
});

// A process's threads and handles, as the system says it; null where it cannot be read.
function threadsOf(pid) {
  try {
    if (process.platform === "win32") {
      const out = spawnSync("powershell", ["-NoProfile", "-Command", `$p = Get-Process -Id ${pid}; "$($p.Threads.Count) $($p.HandleCount)"`], { encoding: "utf8" }).stdout.trim().split(/\s+/).map(Number);
      return out.length === 2 && out.every(Number.isFinite) ? { threads: out[0], handles: out[1] } : null;
    }
    const threads = Number(spawnSync("ps", ["-o", "nlwp=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim());
    return Number.isFinite(threads) && threads ? { threads, handles: null } : null;
  } catch {
    return null;
  }
}
// How many TCP connections are established with the server's port, as the system says it (the browser's keep-alive connections and the pages' event streams alike).
function establishedTo(port) {
  try {
    const out = spawnSync("netstat", process.platform === "win32" ? ["-ano", "-p", "tcp"] : ["-an"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout;
    let count = 0;
    for (const line of String(out).split("\n")) {
      const match = /^\s*tcp\S*\s+(?:\d+\s+\d+\s+)?(\S+?)[:.](\d+)\s+(\S+?)[:.](\d+)\s+(\S+)/i.exec(line);
      if (match && Number(match[2]) === port && /^ESTABLISHED$/i.test(match[5])) count++;
    }
    return count;
  } catch {
    return null;
  }
}

// ---------- the files ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-embed-measure-"));
const dirs = { data: path.join(temporary, "data"), home: path.join(temporary, "home"), assets: path.join(temporary, "assets"), trash: path.join(temporary, "trash"), tmp: path.join(temporary, "tmp"), cache: path.join(projectRoot, "node_modules", ".cache", "vite-test", path.basename(temporary)) };
const filesDir = path.join(temporary, "files");
const cleanup = async () => {
  if (KEEP) return console.log(`kept: ${temporary}`);
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  await fs.rm(dirs.cache, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
};

// A PNG of `width` × `height`, 8-bit RGB: a gradient with `noise` low bits of noise, rows filtered with Sub (so that it compresses as a photograph does, a few bits a sample).
function makePng(width, height, noise) {
  const stride = width * 3;
  const rows = Buffer.alloc((stride + 1) * height);
  const random = randomBytes(1 << 16);
  let r = 0;
  const mask = (1 << noise) - 1;
  const prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1);
    rows[at] = 1; // Sub
    let left = [0, 0, 0];
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        const value = (((x * (c + 3)) >> 4) + y * (c + 1) + (random[(r++) & 0xffff] & mask)) & 0xff;
        rows[at + 1 + x * 3 + c] = (value - left[c]) & 0xff;
        left[c] = value;
      }
    }
    prev.fill(0);
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, "ascii"), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(rows, { level: 3 })), chunk("IEND", Buffer.alloc(0))]);
}

// The files by their short name: the name in the folder, the format a snapshot of it is of, where a host's tree has it, how it is made.
const SAMPLES = {
  md: { name: "md-1mb.md", format: "markdown", at: "docs/md-1mb.md", kind: "markdown", views: ["rendered", "source"], make: (file) => fs.writeFile(file, markdownOfSize(QUICK ? 100 * 1024 : MB)) },
  csv: { name: "csv-8mb.csv", format: "csv", at: "data/csv-8mb.csv", kind: "any", views: ["raw"], make: (file) => writeCsv(file, QUICK ? { rows: 8000, columns: 10 } : { rows: 65_000, columns: 12 }) },
  image: { name: "image-12mp.png", format: "image", at: "pictures/image-12mp.png", kind: "image", views: ["image"], make: (file) => fs.writeFile(file, QUICK ? makePng(800, 600, 2) : makePng(4000, 3000, 2)) },
  text: { name: "text-19mb.log", format: "text", at: "logs/text-19mb.log", kind: "any", views: ["source"], make: (file) => writeLog(file, { bytes: QUICK ? 3 * MB : 19_400_000 }) },
};
const TYPING = { name: "typing-1500k.txt", format: "text", at: "memo/typing-1500k.txt", kind: "text", make: (file) => writeText(file, { bytes: QUICK ? 300_000 : 1_500_000 }) };
const SMALL = { name: "small.md", text: "# 小\n\n一段文字。\n" };
const sizes = {};
// The files a run of these cases needs: FILES, and the Markdown (typing, the cycles' buffer) and the text of 19 MB (the cycles').
const needed = new Set(FILES);
if (CASES.includes("typing") || CASES.includes("cycle")) needed.add("md");
if (CASES.includes("cycle")) needed.add("text");
async function makeFiles() {
  await fs.mkdir(filesDir, { recursive: true });
  for (const key of needed) {
    const sample = SAMPLES[key];
    if (!sample) throw new Error(`no file ${key}`);
    await sample.make(path.join(filesDir, sample.name));
    sizes[sample.name] = (await fs.stat(path.join(filesDir, sample.name))).size;
  }
  if (CASES.includes("typing") || CASES.includes("open")) {
    await TYPING.make(path.join(filesDir, TYPING.name));
    sizes[TYPING.name] = (await fs.stat(path.join(filesDir, TYPING.name))).size;
  }
  await fs.writeFile(path.join(filesDir, SMALL.name), SMALL.text);
}
// A folder of its own for each run (a copy of what it opens), so that what one run typed or wrote never reaches the next.
async function folderFor(tag, names) {
  const dir = path.join(temporary, "folders", tag);
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  await fs.mkdir(dir, { recursive: true });
  for (const name of [...names, SMALL.name]) await fs.copyFile(path.join(filesDir, name), path.join(dir, name));
  return dir;
}

// ---------- the server ----------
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
  throw new Error(`No free port in GALLERY_TEST_PORTS (${process.env.GALLERY_TEST_PORTS})`);
}
const started = new Set(); // pids of the processes this run started (the server, the browser), checked gone at the end

async function startServer() {
  // What the last server left in the data folder is gone: a server as new as the first (its registry, its state, its snapshots and its host keys).
  for (const name of await fs.readdir(dirs.data).catch(() => [])) await fs.rm(path.join(dirs.data, name), { recursive: true, force: true, maxRetries: 5 });
  for (const dir of Object.values(dirs)) if (dir !== dirs.cache) await fs.mkdir(dir, { recursive: true });
  const port = await freePort();
  const env = {
    ...process.env, TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash,
    GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_VITE_CACHE_DIR: dirs.cache,
  };
  const releaseServer = path.join(RELEASE_DIR ? path.resolve(RELEASE_DIR) : path.join(projectRoot, "release", "npm"), "dist", "server.mjs");
  if (RELEASE && !(await fs.stat(releaseServer).catch(() => null))) throw new Error(`--release: no ${releaseServer} (npm run release:build makes it)`);
  const child = spawn(process.execPath, RELEASE ? [releaseServer, "--port", String(port), "--worker"] : [path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"), "--config", viteConfigFile, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: RELEASE ? dirs.tmp : projectRoot, env, stdio: ["ignore", "pipe", "pipe"] });
  started.add(child.pid);
  const output = [];
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const began = performance.now();
  for (let tries = 0; ; tries++) {
    if (await fetch(`http://127.0.0.1:${port}/`).then((response) => response.ok, () => false)) break;
    if (child.exitCode !== null || tries > 600) {
      child.kill();
      throw new Error(`The server did not start:\n${output.join("")}`);
    }
    await sleep(200);
  }
  const origin = `http://127.0.0.1:${port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  return {
    port, origin, pid: child.pid, startMs: round(performance.now() - began), output, data: dirs.data, exited: () => child.exitCode,
    post: (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((response) => response.json()),
    async stop() {
      if (child.exitCode === null) child.kill();
      await exited;
      started.delete(child.pid);
    },
  };
}
// A fresh server for `use(server)`, stopped after.
async function withServer(use) {
  const server = await startServer();
  try {
    return await use(server);
  } catch (error) {
    // What the server said and whether it is still there: a run that fails says why (a server that died is not a number).
    log("failed:", String(error?.message ?? error).slice(0, 300), "| the server", server.exited() === null ? "is running" : `exited with ${server.exited()}`);
    log("the server's output (last 1500 characters):", server.output.join("").slice(-1500));
    throw error;
  } finally {
    await server.stop().catch(() => {});
  }
}

// A folder registered, its documents by path: { id (fp-…), files: { path: file id } }.
async function register(server, root) {
  const answer = await server.post("folder-add", { path: root, after: "docs" });
  if (!answer.id) throw new Error(`folder-add ${root}: ${JSON.stringify(answer)}`);
  const files = {};
  const walk = async (dir) => {
    const tree = await (await fetch(`${server.origin}/~${answer.id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json();
    for (const doc of tree.documents ?? []) files[doc.path] = doc.id;
    for (const sub of tree.folders ?? []) await walk(sub.path ?? sub);
  };
  await walk("");
  return { id: answer.id, files };
}

// ---------- the browser ----------
const BROWSER_ARGS = ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", ...(process.env.GALLERY_TEST_SANDBOX_INPROCESS ? [] : ["--enable-features=IsolateSandboxedIframes"])];
const NAMES = ["Documents", "Frames", "JSEventListeners", "Nodes", "JSHeapUsedSize", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "TaskDuration"];
let browser = null;

// A page of a new browser context: its long tasks (50 ms and more) kept, in every frame of it (window.__long), the CDP Performance domain on.
async function newSession() {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.evaluateOnNewDocument(() => {
    window.__long = [];
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__long.push([entry.startTime, entry.duration]);
      }).observe({ type: "longtask", buffered: true });
    } catch {}
  });
  const errors = [];
  const note = (text) => { errors.push(String(text).slice(0, 240)); if (errors.length > 12) errors.shift(); };
  page.on("pageerror", (error) => note(`pageerror ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") note(`console ${message.text()}`); });
  const cdp = await page.createCDPSession();
  await cdp.send("Performance.enable");
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.filter((each) => NAMES.includes(each.name)).map((each) => [each.name, each.value]));
  // The long tasks (epoch ms, ms) of every frame of the page there are now, from `since` on (epoch ms).
  const longTasks = async (since) => {
    const out = [];
    for (const frame of page.frames()) {
      if (frame.isDetached()) continue;
      const read = await Promise.race([frame.evaluate(() => ({ origin: performance.timeOrigin, list: window.__long ?? [] })).catch(() => null), sleep(2000).then(() => null)]);
      if (read) for (const [start, ms] of read.list) if (read.origin + start >= since) out.push({ at: read.origin + start, ms });
    }
    return out;
  };
  return { context, page, cdp, metrics, errors, longTasks, close: () => context.close().catch(() => {}) };
}

// What the browser and the server hold now, the page's garbage collected first: the page's heap, nodes, documents, frames and listeners; the renderers' and the
// browser's processes' private working sets; the server's private working set, threads and connections. `session` the page to read, `server` the server.
async function memoryNow(session, server, { settle = 300 } = {}) {
  await session.cdp.send("HeapProfiler.collectGarbage").catch(() => {});
  await sleep(settle);
  const m = await session.metrics();
  // The frames the browser keeps in a process of their own (a frame of another origin: a panel's frame in a host's page): their JS heaps, read through a session of each, collected first.
  let framesHeap = null;
  let frameTargets = 0;
  for (const target of browser.targets()) {
    if (target.type() !== "iframe" || target.browserContext() !== session.context) continue;
    const own = await Promise.race([target.createCDPSession().catch(() => null), sleep(3000).then(() => null)]);
    if (!own) continue;
    try {
      await own.send("Performance.enable");
      await own.send("HeapProfiler.collectGarbage").catch(() => {});
      const got = (await own.send("Performance.getMetrics")).metrics.find((each) => each.name === "JSHeapUsedSize")?.value;
      if (Number.isFinite(got)) {
        framesHeap = (framesHeap ?? 0) + got / MB;
        frameTargets++;
      }
    } catch {} finally {
      await own.detach().catch(() => {});
    }
  }
  const procs = await browserMemory(browser).catch(() => null);
  const row = processTable([server.pid])[server.pid] ?? null;
  const threads = threadsOf(server.pid);
  return {
    heapMB: round(m.JSHeapUsedSize / MB, 1), framesHeapMB: framesHeap === null ? null : round(framesHeap, 1), frameTargets, nodes: m.Nodes, documents: m.Documents, frames: m.Frames, listeners: m.JSEventListeners,
    renderers: procs?.renderers.n ?? null, renderersMB: procs?.renderers.privateMB ?? null, browserMB: procs?.all.privateMB ?? null, largestRendererMB: procs?.largestRenderer?.privateMB ?? null,
    serverMB: row?.privateMB ?? null, serverWorkingSetMB: row?.workingSetMB ?? null, serverThreads: threads?.threads ?? null, serverHandles: threads?.handles ?? null, established: establishedTo(server.port),
  };
}
// The memory with a blank page open and nothing of Gallery's (a browser context of its own, closed after): the floor the browser and the server stand on.
async function blankMemory(server, options) {
  const session = await newSession();
  try {
    await session.page.goto("about:blank");
    return await memoryNow(session, server, options);
  } finally {
    await session.close();
  }
}
// A memory reading as its difference from `base`, the fields that are megabytes or counts.
const FIELDS = ["heapMB", "framesHeapMB", "nodes", "documents", "frames", "listeners", "renderers", "renderersMB", "browserMB", "serverMB", "serverThreads", "established"];
const minus = (a, b) => Object.fromEntries(FIELDS.map((key) => [key, Number.isFinite(a?.[key]) && Number.isFinite(b?.[key]) ? round(a[key] - b[key], 1) : null]));

// ---------- the workbench alone ----------

// The page of a document's iframe in the workbench: where it is, whether it is the shown one, how far its page is (kind: markdown, text, data, any, image).
const POLL = (fileId, kind) => {
  const iframe = [...document.querySelectorAll("iframe")].find((each) => each.src.includes(`/${fileId}.html`));
  const at = performance.timeOrigin + performance.now();
  if (!iframe) return { at, frame: false };
  let doc = null;
  try {
    doc = iframe.contentDocument;
  } catch {}
  const state = { at, frame: true, pending: iframe.hasAttribute("data-pending"), readable: Boolean(doc) };
  const root = doc?.documentElement;
  if (!root) return state;
  const picture = () => [...doc.querySelectorAll("img")].some((each) => each.complete && each.naturalWidth > 0);
  if (kind === "markdown") {
    state.content = Boolean(doc.querySelector("h1, h2, p"));
    state.ready = root.hasAttribute("data-ge-editing") && state.content;
  } else if (kind === "image") {
    state.content = picture();
    state.ready = state.content;
  } else {
    // Whatever the document turned out to be (a text in its editor or its rows, a table, a problem said in a paragraph).
    const problem = Boolean(doc.querySelector("[data-folder-problem], .tv-problem"));
    state.content = problem || picture() || Boolean(doc.querySelector("h1, h2, p, .cm-line, .dv-row:not(.wait), .dv-rec, .jv-node, .tvs-row"));
    state.ready = state.content && (problem || picture() || root.hasAttribute("data-ge-editing") || root.hasAttribute("data-doc-ready"));
  }
  return state;
};

async function openWorkbench(server) {
  const session = await newSession();
  const { page } = session;
  const began = performance.now();
  await page.goto(`${server.origin}/`, { waitUntil: "load" });
  await page.waitForSelector(".section[data-folder] .row.folder-doc", { timeout: 60000 });
  session.workbenchMs = round(performance.now() - began);
  await sleep(1500);
  return session;
}

// Opens `name` of `folder` from the sidebar (a click on its row) and watches until it is in front of the reader: { frame, firstScreen, usable, shown, reused, longest (the longest long task of its frames meanwhile) }.
async function openAlone(session, folder, name, kind, { timeout = OPEN_TIMEOUT } = {}) {
  if (kind === "image") return openPictureAlone(session, folder, name, { timeout });
  const { page } = session;
  const fileId = folder.files[name];
  const start = await page.evaluate((folderId, name, fileId) => {
    const row = document.querySelector(`.section[data-folder="${folderId}"] .row.folder-doc[data-path="${name}"]`);
    if (!row) return null;
    const reused = [...document.querySelectorAll("iframe")].some((each) => each.src.includes(`/${fileId}.html`));
    const t0 = performance.timeOrigin + performance.now();
    row.click();
    return { t0, reused };
  }, folder.id, name, fileId);
  if (!start) throw new Error(`no row for ${name} in the sidebar`);
  const marks = { reused: start.reused };
  const began = Date.now();
  for (;;) {
    const state = await Promise.race([page.evaluate(POLL, fileId, kind), sleep(5000).then(() => null)]);
    if (state) {
      const at = round(state.at - start.t0, 0);
      if (state.frame && marks.frame === undefined) marks.frame = at;
      if (state.content && marks.content === undefined) marks.content = at;
      if (state.ready && marks.ready === undefined) marks.ready = at;
      if (state.frame && state.pending === false && marks.shown === undefined) marks.shown = at;
      if (marks.ready !== undefined && marks.shown !== undefined) break;
    }
    if (Date.now() - began > timeout) {
      marks.timedOut = true;
      marks.errors = [...session.errors];
      break;
    }
    await sleep(15);
  }
  marks.firstScreen = marks.timedOut || marks.content === undefined ? null : Math.max(marks.content, marks.shown ?? 0);
  marks.usable = marks.timedOut ? null : Math.max(marks.ready, marks.shown ?? 0);
  marks.longest = round(Math.max(0, ...(await session.longTasks(start.t0)).map((each) => each.ms)));
  log("alone", name, marks.reused ? "(hot)" : "(cold)", marks.timedOut ? "TIMED OUT" : `firstScreen ${marks.firstScreen} usable ${marks.usable}`);
  return marks;
}
// A picture is no row of the sidebar (a preview's kind is registered nowhere): its address, #~<folder>?file=<path>, is the workbench's file view (docs/workbench.md "File views"), the picture an <img> of the workbench's own page.
async function openPictureAlone(session, folder, name, { timeout = OPEN_TIMEOUT } = {}) {
  const { page } = session;
  const t0 = await page.evaluate((hash) => {
    const t0 = performance.timeOrigin + performance.now();
    location.hash = hash;
    return t0;
  }, `~${folder.id}?file=${encodeURIComponent(name)}`);
  const marks = { reused: false };
  const began = Date.now();
  for (;;) {
    const state = await Promise.race([page.evaluate(() => {
      const img = document.querySelector("img.image-view-img");
      return { at: performance.timeOrigin + performance.now(), frame: Boolean(img), drawn: Boolean(img && img.complete && img.naturalWidth > 0) };
    }), sleep(5000).then(() => null)]);
    if (state) {
      const at = round(state.at - t0, 0);
      if (state.frame && marks.frame === undefined) marks.frame = at;
      if (state.drawn) {
        marks.content = at;
        marks.ready = at;
        marks.shown = at;
        break;
      }
    }
    if (Date.now() - began > timeout) {
      marks.timedOut = true;
      marks.errors = [...session.errors];
      break;
    }
    await sleep(15);
  }
  marks.firstScreen = marks.timedOut ? null : marks.content;
  marks.usable = marks.firstScreen;
  marks.longest = round(Math.max(0, ...(await session.longTasks(t0)).map((each) => each.ms)));
  log("alone", name, marks.timedOut ? "TIMED OUT" : `firstScreen ${marks.firstScreen}`);
  return marks;
}
const frameAlone = (session, fileId) => session.page.frames().find((frame) => !frame.isDetached() && frame.url().includes(`/${fileId}.html`)) ?? null;

// ---------- a host's panel ----------

// The page of a panel's frame: whether its content is drawn and the page shown (a framed page is hidden until its host's first word that shows it), and whether its text surface is up and writable.
const FRAME_POLL = () => {
  const root = document.documentElement;
  const visible = getComputedStyle(root).visibility !== "hidden";
  const picture = [...document.querySelectorAll("img")].some((each) => each.complete && each.naturalWidth > 0);
  const text = Boolean(document.querySelector("main h1, main h2, main p, main .ln, .tvs-row[data-state='line'], .cm-line, [data-folder-problem], .tv-problem"));
  const content = document.querySelector(".cm-content");
  const editor = Boolean(content);
  return { at: performance.timeOrigin + performance.now(), visible, content: visible && (picture || text), editor, editable: editor && content.getAttribute("aria-readonly") === "false", rows: document.querySelectorAll(".tvs-row[data-state='line']").length };
};

// A host of the SDK with its page open in a browser context of its own, beside `server`: { session, host, page }.
async function newHostSession(server, name) {
  const session = await newSession();
  const host = await startSdkHost({ gallery: { port: server.port, data: server.data }, name });
  await session.page.goto(host.page, { waitUntil: "load" });
  await session.page.waitForFunction(() => window.sdkHost?.ready === true, { timeout: 30_000 });
  return {
    ...session, host,
    async close() {
      await host.close().catch(() => {});
      await session.close();
    },
  };
}
// A request of the host's process the server reset before it answered ({ status: 0 }, ECONNRESET: the process's keep-alive connection, closed by a server whose thread stood still for seconds, as it does reading a large document): asked once more, and counted (a number that says how many were reset is a number of a run that kept going; the answers are the server's own the second time).
// (Until host-retry, 2026-12-16, the SDK asked on Node's keep-alive agent, and nine were reset in two runs; each of its requests takes a connection of its own since, docs/folders.md "A host's connections": one counted now is a new failure, to be looked into.)
const resets = [];
async function again(label, call) {
  for (let tries = 0; ; tries++) {
    const answer = await call();
    if (answer?.status !== 0 || tries >= 2) return answer;
    resets.push({ label, detail: answer?.json?.detail ?? answer?.detail ?? null });
    log("the server reset", label, "- asked again");
  }
}
const hostCall = (host, name, ...args) => host.page.evaluate((name, args) => window.sdkHost[name](...args), name, args);

// The frame of the host page's slot `slot`. (The element's handle is let go at once: a puppeteer handle of an iframe that is taken away keeps the slot's whole detached subtree alive, nine nodes and a listener each, and a run of fifty cycles counted those as the page's growth.)
async function frameElementOf(page, slot) {
  const handle = await page.$(`iframe[title="${slot}"]`);
  if (!handle) return null;
  try {
    return (await handle.contentFrame()) ?? null;
  } finally {
    await handle.dispose().catch(() => {});
  }
}

// A bundle of sample `sample` (its bytes), as the host hands it in.
const bundleFor = (sample, bytes, id) => bundleOf({ id: id ?? `measure-${sample.name}`, path: sample.at, source: bytes, format: sample.format });

// The three requests of a host's process before a panel (the bundle handed in, the grant, the panel): { made (the panel's answer), snapshot, handIn: { bundle, grant, panel } ms }.
async function makeSnapshotPanel(host, sample, bytes, { snapshot = null, view = null, actions = ["view", "quote"], bundle = null } = {}) {
  const timing = {};
  let at = performance.now();
  let id = snapshot;
  if (!id) {
    const put = await again("bundle", () => host.push(bundle ?? bundleFor(sample, bytes)));
    if (put.status !== 201 && put.status !== 200) throw new Error(`a bundle of ${sample.name}: ${put.status} ${JSON.stringify(put.json)}`);
    id = put.json.snapshot;
  }
  timing.bundle = round(performance.now() - at);
  at = performance.now();
  const granted = await again("grant", () => host.grant({ provider: "snapshot", id }, { actions }));
  if (granted.status !== 201) throw new Error(`a grant of ${sample.name}: ${granted.status} ${JSON.stringify(granted.json)}`);
  timing.grant = round(performance.now() - at);
  at = performance.now();
  const made = await again("panel", () => host.client.panel({ grant: granted.json.grant.id, ...(view ? { view } : {}) }));
  if (made.status !== 201) throw new Error(`a panel of ${sample.name}: ${made.status} ${JSON.stringify(made)}`);
  timing.panel = round(performance.now() - at);
  const { status, ...json } = made;
  return { made: { ...json, grant: granted.json.grant, snapshot: id }, snapshot: id, handIn: timing };
}
async function makeFilePanel(host, file, { view = "source" } = {}) {
  const timing = {};
  let at = performance.now();
  const granted = await again("grant", () => host.grant({ provider: "file", path: file }, { actions: ["view", "quote", "edit"] }));
  if (granted.status !== 201) throw new Error(`a grant of ${file}: ${granted.status} ${JSON.stringify(granted.json)}`);
  timing.grant = round(performance.now() - at);
  at = performance.now();
  const made = await again("panel", () => host.client.panel({ grant: granted.json.grant.id, view }));
  if (made.status !== 201) throw new Error(`a panel of ${file}: ${made.status} ${JSON.stringify(made)}`);
  timing.panel = round(performance.now() - at);
  const { status, ...json } = made;
  return { made: { ...json, grant: granted.json.grant }, handIn: timing };
}
async function makeBufferPanel(host, sample, text, { view = "source" } = {}) {
  const timing = {};
  host.memory.files.set(sample.at, text);
  let at = performance.now();
  const put = await again("put", () => host.memory.put(sample.at));
  if (put.status !== 200 && put.status !== 201) throw new Error(`a buffer of ${sample.name}: ${put.status} ${JSON.stringify(put.json)}`);
  timing.bundle = round(performance.now() - at);
  at = performance.now();
  const made = await again("panel", () => host.memory.panel(sample.at, { actions: ["view", "quote", "edit"], view }));
  if (made.status !== 201) throw new Error(`a panel of the buffer ${sample.name}: ${made.status} ${JSON.stringify(made.json)}`);
  timing.panel = round(performance.now() - at);
  return { made: { ...made.json, grant: made.grant }, handIn: timing };
}

// Shows panel `made` in slot `slot` of the host's page (sdkHost.show: the frame made, the SDK's open) and watches until the reader has it: { frame, ready (open() answered), firstScreen, editable, ready: { mode, view, lines } }.
async function showPanel(hs, slot, made, options = {}, { timeout = OPEN_TIMEOUT } = {}) {
  const { page } = hs;
  const t0 = await page.evaluate((slot, made, options) => {
    const t0 = performance.timeOrigin + performance.now();
    window.__m = { t0, ready: null, summary: null, error: null };
    window.sdkHost.show(slot, made, options).then((summary) => { window.__m.ready = performance.timeOrigin + performance.now(); window.__m.summary = summary; }, (error) => { window.__m.error = String(error?.message ?? error); });
    return t0;
  }, slot, made, options);
  const marks = {};
  const began = Date.now();
  let frame = null;
  const wantEdit = options.mode === "edit";
  for (;;) {
    const hostState = await Promise.race([page.evaluate(() => ({ at: performance.timeOrigin + performance.now(), ready: window.__m.ready, error: window.__m.error, summary: window.__m.summary })), sleep(5000).then(() => null)]);
    if (hostState) {
      if (marks.frame === undefined && (await page.evaluate((slot) => Boolean(document.querySelector(`iframe[title="${slot}"]`)), slot))) marks.frame = round(hostState.at - t0);
      if (hostState.error) {
        marks.error = hostState.error;
        break;
      }
      if (hostState.ready !== null && marks.ready === undefined) {
        marks.ready = round(hostState.ready - t0);
        marks.summary = hostState.summary?.state === "ready" ? { state: "ready", mode: hostState.summary.ready.mode, view: hostState.summary.ready.view, lines: hostState.summary.ready.lines, edit: hostState.summary.ready.actions?.edit ?? null } : hostState.summary;
      }
    }
    frame ??= await frameElementOf(page, slot);
    if (frame && !frame.isDetached()) {
      const state = await Promise.race([frame.evaluate(FRAME_POLL).catch(() => null), sleep(5000).then(() => null)]);
      if (state) {
        const at = round(state.at - t0);
        if (state.content && marks.content === undefined) marks.content = at;
        if (state.editable && marks.editable === undefined) marks.editable = at;
      }
    }
    if (marks.ready !== undefined && marks.content !== undefined && (!wantEdit || marks.editable !== undefined || marks.summary?.mode === "read")) break;
    if (marks.summary?.state === "problem" && marks.ready !== undefined) break;
    if (Date.now() - began > timeout) {
      marks.timedOut = true;
      marks.errors = [...hs.errors];
      break;
    }
    await sleep(15);
  }
  marks.firstScreen = marks.timedOut || marks.content === undefined ? null : marks.content;
  marks.longest = round(Math.max(0, ...(await hs.longTasks(t0)).map((each) => each.ms)));
  log("panel", slot, marks.timedOut ? "TIMED OUT" : `ready ${marks.ready} firstScreen ${marks.firstScreen}${wantEdit ? ` editable ${marks.editable ?? "no"} (${marks.summary?.mode}${marks.summary?.edit?.no ? `: ${marks.summary.edit.no}` : ""})` : ""}${marks.summary?.state === "problem" ? ` PROBLEM ${JSON.stringify(marks.summary.problem)}` : ""}`);
  return marks;
}
const frameOfSlot = (hs, slot) => frameElementOf(hs.page, slot);

// A panel let go as a host lets it go: its leaving asked of the page (prepareClose), then the page's frame taken away and the panel disposed (and its grant revoked). The time of prepareClose and of the rest.
async function closePanel(hs, slot, made, { prepare = true } = {}) {
  const out = {};
  if (prepare) {
    const began = performance.now();
    const answer = await Promise.race([hostCall(hs, "prepareClose", slot, "close").catch((error) => ({ error: String(error?.message ?? error) })), sleep(15_000).then(() => ({ state: "timeout" }))]);
    out.prepareCloseMs = round(performance.now() - began);
    out.prepareClose = answer?.state ?? answer?.error ?? null;
  }
  const began = performance.now();
  await hostCall(hs, "close", slot).catch(() => {});
  await again("dispose", () => hs.host.dispose(made.panel)).catch(() => {});
  if (made.grant?.id) await again("revoke", () => hs.host.revoke({ grant: made.grant.id })).catch(() => {});
  out.disposeMs = round(performance.now() - began);
  return out;
}

// ---------- the case: open ----------

const summarize = (opens, keys) => Object.fromEntries(keys.map((key) => [key, spread(opens.map((each) => each[key]))]));

// A sample opened alone: a server and a workbench of their own; cold, then hot; the memory with nothing open, open, left, and after the context is closed.
async function openAloneRun(sample, { typing = false } = {}) {
  const dir = await folderFor(`alone-${sample.name}`, [sample.name]);
  return withServer(async (server) => {
    const folder = await register(server, dir);
    const blank = await blankMemory(server);
    const session = await openWorkbench(server);
    try {
      const base = await memoryNow(session, server);
      const cold = await openAlone(session, folder, sample.name, sample.kind);
      await sleep(1500);
      const open = await memoryNow(session, server);
      const hot = [];
      for (let at = 0; at < REPS; at++) {
        await openAlone(session, folder, SMALL.name, "markdown");
        hot.push(await openAlone(session, folder, sample.name, sample.kind));
      }
      await openAlone(session, folder, SMALL.name, "markdown");
      await sleep(1500);
      const left = await memoryNow(session, server);
      await session.close();
      await sleep(2000);
      const closed = await blankMemory(server, { settle: 1500 });
      return { bytes: sizes[sample.name], workbenchMs: session.workbenchMs, serverStartMs: server.startMs, cold, hot, hotSummary: summarize(hot, ["firstScreen", "usable", "shown", "longest"]), memory: { blank, base, open, left, closed }, memoryDelta: { open: minus(open, base), left: minus(left, base), closed: minus(closed, blank) } };
    } finally {
      await session.close();
    }
  });
}

// A sample in a host's panel (a snapshot, read only; or a file's grant or a buffer of the host's memory, to edit).
async function openEmbedRun(sample, how = "snapshot") {
  const bytes = await fs.readFile(path.join(filesDir, sample.name));
  const dir = how === "file" ? await folderFor(`embed-file-${sample.name}`, [sample.name]) : null;
  return withServer(async (server) => {
    const blank = await blankMemory(server);
    const hs = await newHostSession(server, `measure ${how} ${sample.name}`);
    try {
      const edit = how !== "snapshot";
      const options = { mode: edit ? "edit" : "read", ...(how === "buffer" ? { doc: sample.at } : {}) };
      const view = edit ? "source" : null;
      const make = async (snapshot) => {
        if (how === "snapshot") return makeSnapshotPanel(hs.host, sample, bytes, { snapshot, view });
        if (how === "file") return makeFilePanel(hs.host, path.join(dir, sample.name), { view });
        return makeBufferPanel(hs.host, sample, bytes.toString("utf8"), { view });
      };
      const base = await memoryNow(hs, server);
      const first = await make();
      const slotOptions = (made) => ({ ...options, ...(how === "file" ? { file: made.made.grant.id } : {}) });
      const cold = { handIn: first.handIn, ...(await showPanel(hs, "a", first.made, slotOptions(first))) };
      await sleep(1500);
      const open = await memoryNow(hs, server);
      let leave = await closePanel(hs, "a", first.made);
      const hot = [];
      const other = how === "snapshot" ? await reportBundle("v1") : null;
      for (let at = 0; at < REPS; at++) {
        // (Another panel between: a small one shown and let go, as a host's reader changes document.)
        if (other) {
          const between = await makeSnapshotPanel(hs.host, { name: "report" }, null, { bundle: other.bundle });
          await showPanel(hs, "b", between.made, { mode: "read" });
          await closePanel(hs, "b", between.made, { prepare: false });
        }
        const again = await make(how === "snapshot" ? first.snapshot : null);
        const marks = { handIn: again.handIn, ...(await showPanel(hs, "a", again.made, slotOptions(again))) };
        await sleep(300);
        hot.push(marks);
        leave = await closePanel(hs, "a", again.made);
      }
      await sleep(1500);
      const left = await memoryNow(hs, server);
      await hs.close();
      await sleep(2000);
      const closed = await blankMemory(server, { settle: 1500 });
      return { bytes: sizes[sample.name] ?? bytes.length, how, serverStartMs: server.startMs, cold, hot, hotSummary: summarize(hot, ["ready", "firstScreen", "editable", "longest"]), leave, memory: { blank, base, open, left, closed }, memoryDelta: { open: minus(open, base), left: minus(left, base), closed: minus(closed, blank) } };
    } finally {
      await hs.close();
    }
  });
}

async function caseOpen() {
  const out = {};
  for (const key of FILES) {
    const sample = SAMPLES[key];
    log("open", sample.name, "alone");
    const alone = await openAloneRun(sample);
    log("open", sample.name, "in a panel (snapshot)");
    const embed = await openEmbedRun(sample);
    out[key] = { name: sample.name, bytes: sizes[sample.name], alone, embed };
    // To edit in a panel: the files the text surface takes (a Markdown's source, the text of 1.5 MB), by the host's file grant and by a buffer of its memory.
    if (key === "md") {
      out[key].embedFile = await openEmbedRun(sample, "file");
      out[key].embedBuffer = await openEmbedRun(sample, "buffer");
    }
  }
  // The text of 1.5 MB: alone and in a panel, to edit.
  log("open", TYPING.name);
  out.typing = { name: TYPING.name, bytes: sizes[TYPING.name], alone: await openAloneRun(TYPING), embedFile: await openEmbedRun(TYPING, "file") };
  return out;
}

// ---------- the case: hot ----------

// What a reader does with a panel that is open (a snapshot of each file): reveal, the view changed, hidden and shown, left.
async function caseHot() {
  const out = {};
  const keys = FILES.filter((key) => key !== "image");
  for (const key of keys) {
    const sample = SAMPLES[key];
    const bytes = await fs.readFile(path.join(filesDir, sample.name));
    out[key] = await withServer(async (server) => {
      const hs = await newHostSession(server, `measure hot ${sample.name}`);
      try {
        const first = await makeSnapshotPanel(hs.host, sample, bytes);
        const opened = await showPanel(hs, "a", first.made, { mode: "read" });
        await sleep(1000);
        const lines = Number(opened.summary?.lines) || 1;
        const where = (index) => Math.max(1, Math.floor((lines * (index + 1)) / (REPS + 2)));
        const reveal = [];
        for (let at = 0; at < REPS; at++) {
          const line = where(at);
          const began = performance.now();
          const placed = await Promise.race([hostCall(hs, "reveal", "a", { line }).catch((error) => ({ error: String(error?.message ?? error) })), sleep(20_000).then(() => ({ state: "timeout" }))]);
          reveal.push({ line, ms: round(performance.now() - began), state: placed?.state ?? placed?.error ?? null, at: placed?.place?.line ?? null });
          await sleep(200);
        }
        // The view changed and back (one `open` of another view: the page loads again, a generation on), where the file has two.
        const views = [];
        if (sample.views.length > 1) {
          for (let at = 0; at < REPS; at++) {
            for (const view of [sample.views[1], sample.views[0]]) {
              const began = performance.now();
              const answer = await Promise.race([hostCall(hs, "open", "a", { want: { view } }).catch((error) => ({ error: String(error?.message ?? error) })), sleep(60_000).then(() => ({ state: "timeout" }))]);
              views.push({ view, ms: round(performance.now() - began), state: answer?.state ?? answer?.error ?? null, got: answer?.ready?.view ?? null });
              await sleep(300);
            }
          }
        }
        // Hidden and shown again, put at a line.
        const swaps = [];
        for (let at = 0; at < REPS; at++) {
          await hostCall(hs, "visibility", "a", true).catch(() => {});
          await sleep(200);
          const began = performance.now();
          await hostCall(hs, "visibility", "a", false).catch(() => {});
          const placed = await Promise.race([hostCall(hs, "reveal", "a", { line: where(at + 1) }).catch((error) => ({ error: String(error?.message ?? error) })), sleep(20_000).then(() => ({ state: "timeout" }))]);
          swaps.push({ ms: round(performance.now() - began), state: placed?.state ?? placed?.error ?? null });
          await sleep(200);
        }
        const leave = await closePanel(hs, "a", first.made);
        return {
          bytes: sizes[sample.name], opened: { ready: opened.ready, firstScreen: opened.firstScreen, mode: opened.summary?.mode, view: opened.summary?.view, lines: opened.summary?.lines },
          reveal: { each: reveal, ms: spread(reveal.map((each) => each.ms)) }, view: { each: views, ms: spread(views.map((each) => each.ms)) }, hiddenShown: { each: swaps, ms: spread(swaps.map((each) => each.ms)) }, leave,
        };
      } finally {
        await hs.close();
      }
    });
  }
  return out;
}

// ---------- the case: typing ----------

// A text surface typed in (run in the frame): the keys' time to the frame after them, Event Timing, the page's own pulse.
const WATCH_KEYS = () => {
  window.__keys = [];
  window.__beat = { frame: 0, afterKey: [] };
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__keys.push([entry.name, entry.startTime, entry.duration, entry.processingStart - entry.startTime]);
    }).observe({ type: "event", durationThreshold: 16 });
  } catch {}
  addEventListener("keydown", (event) => {
    const began = event.timeStamp;
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => window.__beat.afterKey.push(performance.now() - began);
      channel.port2.postMessage(0);
    });
  }, true);
  let last = performance.now();
  const tick = () => {
    const now = performance.now();
    window.__beat.frame = Math.max(window.__beat.frame, now - last);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
const READ_KEYS = () => ({ keys: window.__keys, afterKey: window.__beat.afterKey, frameMax: window.__beat.frame });

// The surface of `frame` typed in at its end, `typed` characters at 40 ms: { keyToFrame, eventTiming, frameMaxMs, typedMs }. `done()` says whether the typed words are where they are kept (the file, the host's memory).
async function typeInto(page, frame, typed, done, { placed = false } = {}) {
  if (!placed) await caretAtEnd(page, frame);
  await sleep(300);
  await frame.evaluate(WATCH_KEYS);
  const began = Date.now();
  await page.keyboard.type(typed, { delay: 40 });
  const typedMs = Date.now() - began;
  const last = Date.now();
  let savedMs = null;
  for (let tries = 0; tries < 200; tries++) {
    if (await done()) {
      savedMs = Date.now() - last;
      break;
    }
    await sleep(100);
  }
  const read = await frame.evaluate(READ_KEYS).catch(() => null);
  const timed = (read?.keys ?? []).filter((entry) => entry[0] === "keydown" || entry[0] === "keypress");
  return {
    keys: typed.length, keyToFrame: spread(read?.afterKey ?? []), eventTiming: { n: timed.length, ...spread(timed.map((entry) => entry[2])) }, frameMaxMs: round(read?.frameMax ?? null), typedMs, savedAfterLastKeyMs: savedMs, saved: savedMs !== null,
  };
}

// The runs: the text of 1.5 MB alone (the workbench's text page) and in a panel on a file's grant; the Markdown of 1 MB alone (its block editor), in a panel on a file's grant (its source) and on a buffer of the host's memory.
const TYPING_RUNS = [
  { key: "text-alone", sample: () => TYPING, how: "alone" },
  { key: "text-file", sample: () => TYPING, how: "file" },
  { key: "md-alone", sample: () => SAMPLES.md, how: "alone" },
  { key: "md-file", sample: () => SAMPLES.md, how: "file" },
  { key: "md-buffer", sample: () => SAMPLES.md, how: "buffer" },
];

// The caret at the end of the document in `frame`: a text surface's (Control+End), or a Markdown page's last text (the block editor).
async function caretAtEnd(page, frame) {
  if (await frame.evaluate(() => Boolean(document.querySelector(".cm-content")))) {
    await frame.focus(".cm-content");
    await page.keyboard.down("Control");
    await page.keyboard.press("End");
    await page.keyboard.up("Control");
    return "surface";
  }
  const placed = await frame.evaluate(() => {
    const editable = document.querySelector("[contenteditable='true']");
    const walker = document.createTreeWalker(editable ?? document.body, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent.trim()) last = node;
    if (!last) return false;
    last.parentElement.scrollIntoView({ block: "center" });
    const range = document.createRange();
    range.setStart(last, last.length);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    (last.parentElement.closest("[contenteditable='true']") ?? editable)?.focus?.();
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  });
  return placed ? "blocks" : null;
}

async function caseTyping() {
  const out = {};
  const typed = "abcdefghij".repeat(Math.ceil(TYPED / 10)).slice(0, TYPED);
  for (const run of TYPING_RUNS) {
    const sample = run.sample();
    const bytes = await fs.readFile(path.join(filesDir, sample.name));
    const before = bytes.toString("utf8");
    const dir = run.how === "buffer" ? null : await folderFor(`typing-${run.key}`, [sample.name]);
    log("typing", run.key);
    out[run.key] = { name: sample.name, bytes: bytes.length, ...(await withServer(async (server) => {
      if (run.how === "alone") {
        const folder = await register(server, dir);
        const session = await openWorkbench(server);
        try {
          const opened = await openAlone(session, folder, sample.name, sample.kind);
          await sleep(1500);
          const frame = frameAlone(session, folder.files[sample.name]);
          const file = path.join(dir, sample.name);
          const where = await caretAtEnd(session.page, frame);
          if (!where) return { error: "no caret" };
          const typedRun = await typeInto(session.page, frame, typed, async () => (await fs.readFile(file, "utf8")).includes(typed), { placed: true });
          return { firstScreen: opened.firstScreen, usable: opened.usable, surface: where, ...typedRun };
        } finally {
          await session.close();
        }
      }
      const hs = await newHostSession(server, `measure typing ${run.key}`);
      try {
        const made = run.how === "file" ? await makeFilePanel(hs.host, path.join(dir, sample.name)) : await makeBufferPanel(hs.host, sample, before);
        const opened = await showPanel(hs, "a", made.made, { mode: "edit", ...(run.how === "buffer" ? { doc: sample.at } : { file: made.made.grant.id }) });
        await sleep(1500);
        const frame = await frameOfSlot(hs, "a");
        if (opened.summary?.mode !== "edit") return { ready: opened.ready, firstScreen: opened.firstScreen, mode: opened.summary?.mode, edit: opened.summary?.edit, error: "not editable" };
        const done = run.how === "file" ? async () => (await fs.readFile(path.join(dir, sample.name), "utf8")).includes(typed) : async () => (hs.host.memory.files.get(sample.at) ?? "").includes(typed);
        await caretAtEnd(hs.page, frame);
        const typedRun = await typeInto(hs.page, frame, typed, done, { placed: true });
        return { ready: opened.ready, firstScreen: opened.firstScreen, editable: opened.editable, mode: opened.summary?.mode, surface: "surface", ...typedRun };
      } finally {
        await hs.close();
      }
    })) };
  }
  return out;
}

// ---------- the case: cycle ----------

// Panels opened and let go again and again: three at once in a host's page. The memory after a few warm-up cycles and every ten.
async function caseCycle() {
  const md = { ...SAMPLES.md, name: "md-cycle.md", at: "docs/md-cycle.md" };
  const text = SAMPLES.text;
  const buffered = { ...md, name: "md-cycle-buffer.md", at: "docs/md-cycle-buffer.md" }; // (a buffer of the host's memory is Markdown alone today)
  const bytes = { [md.name]: Buffer.from(markdownOfSize(CYCLE_KB * 1024), "utf8") };
  bytes[text.name] = await fs.readFile(path.join(filesDir, text.name));
  return withServer(async (server) => {
    const hs = await newHostSession(server, "measure cycle");
    try {
      const snapshots = {};
      for (const sample of [md, text]) {
        if (!sample) continue;
        const put = await again("bundle", () => hs.host.push(bundleFor(sample, bytes[sample.name])));
        if (put.status !== 201 && put.status !== 200) throw new Error(`a bundle of ${sample.name}: ${put.status} ${JSON.stringify(put.json)}`);
        snapshots[sample.name] = put.json.snapshot;
      }
      const WARM = Math.min(3, CYCLES);
      const samples = [];
      const times = [];
      let slow = 0;
      const one = async (cycle) => {
        const began = performance.now();
        const shown = [];
        for (const sample of [md, text]) {
          if (!sample) continue;
          const panel = await makeSnapshotPanel(hs.host, sample, null, { snapshot: snapshots[sample.name] });
          const marks = await showPanel(hs, sample.name, panel.made, { mode: "read" });
          shown.push({ slot: sample.name, made: panel.made, marks });
        }
        const buffer = await makeBufferPanel(hs.host, buffered, bytes[md.name].toString("utf8"));
        const marks = await showPanel(hs, buffered.name, buffer.made, { mode: "edit", doc: buffered.at });
        shown.push({ slot: buffered.name, made: buffer.made, marks });
        const opened = round(performance.now() - began);
        const gone = [];
        for (const each of shown) gone.push(await closePanel(hs, each.slot, each.made));
        await again("drop", () => hs.host.memory.drop(buffered.at)).catch(() => {});
        const total = round(performance.now() - began);
        const bad = shown.filter((each) => each.marks.timedOut || each.marks.error || each.marks.summary?.state === "problem").length;
        slow += bad;
        times.push({ cycle, openedMs: opened, totalMs: total, ready: shown.map((each) => each.marks.ready), prepareCloseMs: gone.map((each) => each.prepareCloseMs), problems: bad });
      };
      let base = null;
      for (let cycle = 1; cycle <= CYCLES; cycle++) {
        await one(cycle);
        if (cycle === WARM) {
          await sleep(1000);
          base = { cycle, ...(await memoryNow(hs, server)) };
          samples.push(base);
        } else if (cycle > WARM && (cycle % 10 === 0 || cycle === CYCLES)) {
          await sleep(1000);
          samples.push({ cycle, ...(await memoryNow(hs, server)) });
        }
        if (cycle % 10 === 0) {
          log("cycle", cycle, JSON.stringify(samples.at(-1)));
          // What was read so far stays in the file: a server a watchdog stopped half way is a run that said what it had.
          if (OUT) await fs.writeFile(OUT, `${JSON.stringify({ info, results: { ...results, cycleSoFar: { cycleOf: CYCLES, cycleKB: CYCLE_KB, samples } } }, null, 1)}\n`).catch(() => {});
        }
      }
      await sleep(2500);
      const end = { cycle: CYCLES, after: true, ...(await memoryNow(hs, server, { settle: 1500 })) };
      // The slope of each reading over the cycles of the second half (per cycle), and the growth over it.
      const half = samples.filter((each) => each.cycle >= WARM + (CYCLES - WARM) / 2);
      const trend = {};
      for (const key of FIELDS) {
        trend[key] = { slopePerCycle: slope(half.map((each) => [each.cycle, each[key]])), first: samples[0]?.[key] ?? null, last: samples.at(-1)?.[key] ?? null, growth: Number.isFinite(samples.at(-1)?.[key]) && Number.isFinite(samples[0]?.[key]) ? round(samples.at(-1)[key] - samples[0][key], 1) : null };
      }
      return { cycles: CYCLES, warm: WARM, panelsPerCycle: 3, problems: slow, cycleMs: spread(times.map((each) => each.totalMs)), openedMs: spread(times.map((each) => each.openedMs)), samples, end, trend, last: times.slice(-3) };
    } finally {
      await hs.close();
    }
  });
}

// ---------- the report ----------

// The findings as a table of lines for a note: what a reader waits for, alone and in a panel.
function summaryOf(results) {
  const lines = [];
  const cell = (value) => (value === null || value === undefined ? "–" : String(value));
  if (results.open) {
    lines.push("open: file | alone cold (first screen / usable) | alone hot | panel cold (first screen / ready) | panel hot | hand in (bundle+grant+panel)");
    for (const [key, each] of Object.entries(results.open)) {
      const a = each.alone;
      const e = each.embed ?? each.embedFile;
      lines.push(`${each.name} (${round((each.bytes ?? 0) / MB, 1)} MB) | ${cell(a?.cold.firstScreen)} / ${cell(a?.cold.usable)} | ${cell(a?.hotSummary.firstScreen.p50)} / ${cell(a?.hotSummary.usable.p50)} | ${cell(e?.cold.firstScreen)} / ${cell(e?.cold.ready)} | ${cell(e?.hotSummary.firstScreen.p50)} / ${cell(e?.hotSummary.ready.p50)} | ${cell(e && Object.values(e.cold.handIn ?? {}).reduce((sum, value) => sum + (value ?? 0), 0))}`);
      void key;
    }
  }
  return lines.join("\n");
}

// ---------- run ----------
const info = { machine: await machine(), cases: CASES, files: FILES, reps: REPS, cycles: CYCLES, cycleKB: CYCLE_KB, typed: TYPED, quick: QUICK, server: RELEASE_DIR ? `release (${RELEASE_DIR}/dist/server.mjs --worker)` : RELEASE ? "release (release/npm/dist/server.mjs --worker, built from this checkout)" : "vite dev server (npm run dev:local's, another port)" };
log("machine", JSON.stringify(info.machine));
info.resets = resets;
const results = {};
try {
  await makeFiles();
  info.sizes = sizes;
  log("files", JSON.stringify(sizes));
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("No Chrome, Edge or Chromium found. Install one, or set GALLERY_BROWSER to its executable.");
  browser = await puppeteer.launch({ executablePath, headless: !process.env.HEADFUL, defaultViewport: null, networkEnabled: false, args: [...BROWSER_ARGS, "--window-size=1280,900"] });
  if (browser.process()?.pid) started.add(browser.process().pid);
  info.browser = await browser.version();
  const todo = { open: caseOpen, hot: caseHot, typing: caseTyping, cycle: caseCycle };
  for (const name of CASES) {
    if (!todo[name]) throw new Error(`no case ${name}`);
    log("case", name);
    const at = performance.now();
    results[name] = await todo[name]();
    log("case", name, "done", `${round((performance.now() - at) / 1000)} s`);
    if (OUT) await fs.writeFile(OUT, `${JSON.stringify({ info, results }, null, 1)}\n`);
  }
  info.machine.cpuBusyPercentAtEnd = await cpuBusy();
  info.machine.freeMemoryGBAtEnd = round(os.freemem() / 2 ** 30, 1);
  const output = { info, results };
  if (OUT) await fs.writeFile(OUT, `${JSON.stringify(output, null, 1)}\n`);
  console.log(JSON.stringify(output, null, 1));
  console.error(`\n${summaryOf(results)}`);
} finally {
  await browser?.close().catch(() => {});
  await cleanup();
  // Nothing this run started is left running.
  const left = [...started].filter((pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });
  if (left.length) {
    log("still running, stopped:", left.join(" "));
    for (const pid of left) {
      try {
        process.kill(pid);
      } catch {}
    }
  }
}
