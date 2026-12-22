// Usage: node --max-old-space-size=2048 tests/probes/data-columns.mjs [--columns 500,1000] [--rows 2000] [--hot 3] [--out <file.json>] [--keep] [--release]
//
// A wide table's cost (MF-13 of the multi-format work: the columns drawn as they come into view): CSVs of
// --columns columns (500 and 1000) and --rows rows (2000), each opened from the sidebar and scrolled across, read as a reader
// meets them. Not part of kit:check; writes nothing outside a temporary folder (and Vite's cache folder under
// node_modules/.cache/vite-test/, taken away after).
//
// An isolated server (a Vite as `npm run dev:local` runs it, or with --release the release's own) on a port of GALLERY_TEST_PORTS
// (or one the OS gives), its four roots in the temporary folder; an installed Chrome driven by puppeteer-core (1280 × 900), as
// tests/probes/formats-baseline.mjs does. For each width:
//   open      the first open (cold: the server's index and the browser's caches of that file empty) and --hot more with
//             small.csv opened between: from the click on the sidebar's row to the first rows drawn and the workbench showing
//             them (firstScreen), and the page's own clock from its navigation to its first screen (pageFirstScreen); the
//             page's nodes and the cells drawn then
//   sweep     scrollLeft from 0 to its end in 60 steps, one a frame (each step past a viewport: every column drawn anew)
//   wheel     120 steps of 100 px across from the middle, one a frame (a wheel's or a trackpad's pace)
//   down      60 steps of 102 px down (three rows) with the table scrolled half across, one a frame (new rows drawn)
// For each scroll: the gaps between frames (median, 95th, most, how many past 50 ms and past 33 ms) and the page's script, layout
// and style time per step (CDP Performance metrics before and after, divided by the steps), and the nodes after it.
import "../unit/workspace-env.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { projectRoot, viteConfigFile } from "../../src/shared/paths.mjs";
import { writeCsv } from "../fixtures/formats/generate.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const WIDTHS = String(flag("--columns", "500,1000")).split(",").map(Number).filter((each) => each > 0);
const ROWS = Number(flag("--rows", 2000));
const HOT = Number(flag("--hot", 3));
const OUT = flag("--out", null);
const KEEP = process.argv.includes("--keep");
const RELEASE = process.argv.includes("--release");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (number, digits = 0) => (Number.isFinite(number) ? Math.round(number * 10 ** digits) / 10 ** digits : null);
const median = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);
const log = (...args) => console.error("[probe]", ...args);

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-data-columns-"));
const dirs = { data: path.join(temporary, "data"), home: path.join(temporary, "home"), assets: path.join(temporary, "assets"), trash: path.join(temporary, "trash"), tmp: path.join(temporary, "tmp"), sheets: path.join(temporary, "sheets"), cache: path.join(projectRoot, "node_modules", ".cache", "vite-test", path.basename(temporary)) };
const nameOf = (columns) => `wide-${columns}.csv`;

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

async function startServer() {
  const port = await freePort();
  const env = {
    ...process.env, TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash,
    GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_VITE_CACHE_DIR: dirs.cache,
  };
  const releaseServer = path.join(projectRoot, "release", "npm", "dist", "server.mjs");
  const child = spawn(process.execPath, RELEASE ? [releaseServer, "--port", String(port), "--worker"] : [path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"), "--config", viteConfigFile, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: RELEASE ? dirs.tmp : projectRoot, env, stdio: ["ignore", "pipe", "pipe"] });
  const output = [];
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  const exited = new Promise((resolve) => child.once("exit", resolve));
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
    port, origin, pid: child.pid,
    post: (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((response) => response.json()),
    async stop() {
      if (child.exitCode === null) child.kill();
      await exited;
    },
  };
}

async function register(server, root) {
  const answer = await server.post("folder-add", { path: root, after: "docs" });
  if (!answer.id) throw new Error(`folder-add ${root}: ${JSON.stringify(answer)}`);
  const tree = await (await fetch(`${server.origin}/~${answer.id}/__gallery/folder/tree?dir=`)).json();
  const files = {};
  for (const doc of tree.documents ?? []) files[doc.path] = doc.id;
  return { id: answer.id, files };
}

// Opens `name` from the sidebar and waits for its rows drawn and the workbench showing it: { firstScreen, pageFirstScreen }.
async function open(page, folder, name) {
  const fileId = folder.files[name];
  const t0 = await page.evaluate((folderId, name) => {
    const row = document.querySelector(`.section[data-folder="${folderId}"] .row.folder-doc[data-path="${name}"]`);
    const at = performance.timeOrigin + performance.now();
    row.click();
    return at;
  }, folder.id, name);
  const began = Date.now();
  for (;;) {
    const state = await page.evaluate((fileId) => {
      const iframe = [...document.querySelectorAll("iframe")].find((each) => each.src.includes(`/${fileId}.html`));
      const doc = iframe?.contentDocument;
      const ready = Boolean(doc?.documentElement?.hasAttribute("data-doc-ready") && doc.querySelector(".dv-row:not(.wait)"));
      return { at: performance.timeOrigin + performance.now(), ready: ready && !iframe.hasAttribute("data-pending"), own: Number(doc?.documentElement?.dataset.firstScreen) || null };
    }, fileId);
    if (state.ready) return { firstScreen: round(state.at - t0), pageFirstScreen: state.own };
    if (Date.now() - began > 60000) return { firstScreen: null, timedOut: true };
    await sleep(10);
  }
}

const frameOf = (page, folder, name) => page.frames().find((each) => each.url().includes(`/${folder.files[name]}.html`) && !each.isDetached());
const COUNTS = () => ({ nodes: document.getElementsByTagName("*").length, cells: document.querySelectorAll(".dv-cell").length, heads: document.querySelectorAll(".dv-th").length, rows: document.querySelectorAll(".dv-row").length });

// `steps` moves of the table's scroller, one a frame (`kind`: "sweep", "wheel" or "down"): the gaps between frames and the
// page's own busy time.
async function scrollCase(cdp, frame, kind, steps) {
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((each) => [each.name, each.value]));
  await frame.evaluate((kind) => {
    const scroller = document.querySelector(".dv-scroll");
    scroller.scrollTop = 0;
    scroller.scrollLeft = kind === "sweep" ? 0 : Math.round((scroller.scrollWidth - scroller.clientWidth) / 2);
  }, kind);
  await sleep(600);
  const before = await metrics();
  const gaps = await frame.evaluate((kind, steps) => new Promise((resolve) => {
    const scroller = document.querySelector(".dv-scroll");
    const max = scroller.scrollWidth - scroller.clientWidth;
    const start = scroller.scrollLeft;
    const gaps = [];
    let last = performance.now();
    let at = 0;
    const tick = () => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
      if (at >= steps) return resolve(gaps.slice(1));
      at++;
      if (kind === "sweep") scroller.scrollLeft = (max * at) / steps;
      else if (kind === "wheel") scroller.scrollLeft = Math.min(max, start + at * 100);
      else scroller.scrollTop += 102;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), kind, steps);
  const after = await metrics();
  await sleep(300);
  const sorted = [...gaps].sort((a, b) => a - b);
  const per = (key) => round(((after[key] - before[key]) * 1000) / steps, 2);
  const view = await frame.evaluate(() => {
    const scroller = document.querySelector(".dv-scroll");
    const view = scroller.getBoundingClientRect();
    // Whether the columns in view are drawn: a point a third of the way into the view's width, down a few rows, is a cell.
    const hit = document.elementFromPoint(view.left + view.width * 0.66, view.top + 34 * 3 + 10)?.closest(".dv-cell");
    return { blankInView: !hit };
  });
  return {
    steps, frameGapMedianMs: round(median(gaps), 1), frameGapP95Ms: round(sorted[Math.floor(sorted.length * 0.95)], 1), frameGapMaxMs: round(sorted.at(-1), 1), framesOver50ms: gaps.filter((gap) => gap > 50).length, framesOver33ms: gaps.filter((gap) => gap > 33.4).length,
    perStepMs: { script: per("ScriptDuration"), layout: per("LayoutDuration"), style: per("RecalcStyleDuration"), task: per("TaskDuration") },
    after: await frame.evaluate(COUNTS), ...view,
  };
}

const results = {};
let browser = null;
let server = null;
try {
  for (const dir of Object.values(dirs)) if (dir !== dirs.cache) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dirs.sheets, "small.csv"), "a,b\n1,2\n");
  for (const columns of WIDTHS) await writeCsv(path.join(dirs.sheets, nameOf(columns)), { rows: ROWS, columns });
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("No Chrome, Edge or Chromium found. Install one, or set GALLERY_BROWSER to its executable.");
  browser = await puppeteer.launch({ executablePath, headless: !process.env.HEADFUL, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", "--enable-features=IsolateSandboxedIframes"] });
  server = await startServer();
  const folder = await register(server, dirs.sheets);
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${server.origin}/`, { waitUntil: "load" });
  await page.waitForSelector(`.section[data-folder="${folder.id}"] .row.folder-doc`, { timeout: 60000 });
  await sleep(1000);
  // Vite's first transforms of the viewer's modules are no reader's: small.csv first.
  await open(page, folder, "small.csv");
  await sleep(500);
  for (const columns of WIDTHS) {
    const name = nameOf(columns);
    log("case", name);
    const cold = await open(page, folder, name);
    await sleep(800);
    const frame = frameOf(page, folder, name);
    const shown = await frame.evaluate(COUNTS);
    const hot = [];
    for (let at = 0; at < HOT; at++) {
      await open(page, folder, "small.csv");
      hot.push(await open(page, folder, name));
    }
    await sleep(800);
    const again = frameOf(page, folder, name);
    const cdp = await page.createCDPSession();
    await cdp.send("Performance.enable");
    results[name] = {
      columns, rows: ROWS, fileBytes: (await fs.stat(path.join(dirs.sheets, name))).size, cold, shown, hotFirstScreenMedianMs: median(hot.map((each) => each.firstScreen).filter(Number.isFinite)), hotPageFirstScreenMedianMs: median(hot.map((each) => each.pageFirstScreen).filter(Number.isFinite)),
      sweep: await scrollCase(cdp, again, "sweep", 60),
      wheel: await scrollCase(cdp, again, "wheel", 120),
      down: await scrollCase(cdp, again, "down", 60),
    };
    await cdp.detach().catch(() => {});
    log(name, JSON.stringify(results[name]));
  }
  await context.close().catch(() => {});
  const output = { machine: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, memoryGB: round(os.totalmem() / 2 ** 30, 1), node: process.version, when: new Date().toISOString(), browser: await browser.version(), server: RELEASE ? "release" : "vite" }, results };
  if (OUT) await fs.writeFile(OUT, `${JSON.stringify(output, null, 1)}\n`);
  console.log(JSON.stringify(output, null, 1));
} finally {
  await browser?.close().catch(() => {});
  await server?.stop().catch(() => {});
  if (KEEP) console.error(`kept: ${temporary}`);
  else {
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    await fs.rm(dirs.cache, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}
