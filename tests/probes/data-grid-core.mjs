// Usage: node --max-old-space-size=2048 tests/probes/data-grid-core.mjs [--file <big.csv>] [--mb 1024] [--hot 3] [--out <file.json>] [--keep] [--release]
//
// A big CSV's table under the reader's hands (docs/folders.md "The table's selection"): a CSV of --mb megabytes (1024: 1 GB; made
// once at --file, or in the temporary folder, and kept there with --file for the next run) opened from the sidebar, as
// tests/probes/data-columns.mjs opens its wide ones. Not part of kit:check; writes nothing outside a temporary folder (and Vite's
// cache folder under node_modules/.cache/vite-test/, taken away after) but the file --file names.
//   open      the first open (cold) and --hot more with small.csv opened between: from the click on the sidebar's row to the first
//             rows drawn and the workbench showing them (firstScreen), and the page's own clock (pageFirstScreen)
//   wheel     120 steps of 102 px down (three rows), one a frame, and a jump to the middle of the file: the gaps between frames, the
//             page's script, layout and style time per step, how long the jump's rows took to come
//   drag      a cell pressed and the pointer dragged under the table's bottom for 3 s (the table scrolling as the selection grows),
//             then Shift+Ctrl+End (the selection to the file's last row): the gaps between frames, how far the selection went
//   copy      10,000 cells (1,000 rows of 10 columns, most of them not read yet) copied with Ctrl+C: how long until the clipboard
//             held them all, and whether it did
// The selection's cases are left out where the page has no selection (a build before it).
import "../unit/workspace-env.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { projectRoot, viteConfigFile } from "../../src/shared/paths.mjs";
import { writeCsv } from "../fixtures/formats/generate.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const MB = Number(flag("--mb", 1024));
const HOT = Number(flag("--hot", 3));
const OUT = flag("--out", null);
const FILE = flag("--file", null);
const KEEP = process.argv.includes("--keep");
const RELEASE = process.argv.includes("--release");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (number, digits = 0) => (Number.isFinite(number) ? Math.round(number * 10 ** digits) / 10 ** digits : null);
const median = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);
const log = (...args) => console.error("[probe]", ...args);

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-data-grid-core-"));
const dirs = { data: path.join(temporary, "data"), home: path.join(temporary, "home"), assets: path.join(temporary, "assets"), trash: path.join(temporary, "trash"), tmp: path.join(temporary, "tmp"), sheets: path.join(temporary, "sheets"), cache: path.join(projectRoot, "node_modules", ".cache", "vite-test", path.basename(temporary)) };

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
    port, origin,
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
      const ready = Boolean(doc?.documentElement?.hasAttribute("data-doc-ready") && doc.querySelector(".dv-row:not(.wait)") && doc.querySelector(".dv-head-row .dv-th"));
      return { at: performance.timeOrigin + performance.now(), ready: ready && !iframe.hasAttribute("data-pending"), own: Number(doc?.documentElement?.dataset.firstScreen) || null };
    }, fileId);
    if (state.ready) return { firstScreen: round(state.at - t0), pageFirstScreen: state.own };
    if (Date.now() - began > 60000) return { firstScreen: null, timedOut: true };
    await sleep(10);
  }
}
const frameOf = (page, folder, name) => page.frames().find((each) => each.url().includes(`/${folder.files[name]}.html`) && !each.isDetached());

// Frame gaps of `steps` frames while `step(at)` runs at each (in the page).
const gapsSaid = (gaps) => {
  const sorted = [...gaps].sort((a, b) => a - b);
  return { frames: gaps.length, frameGapMedianMs: round(median(gaps), 1), frameGapP95Ms: round(sorted[Math.floor(sorted.length * 0.95)], 1), frameGapMaxMs: round(sorted.at(-1), 1), framesOver50ms: gaps.filter((gap) => gap > 50).length };
};

async function wheelCase(cdp, frame) {
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((each) => [each.name, each.value]));
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 0; });
  await sleep(600);
  const before = await metrics();
  const steps = 120;
  const gaps = await frame.evaluate((steps) => new Promise((resolve) => {
    const scroller = document.querySelector(".dv-scroll");
    const gaps = [];
    let last = performance.now();
    let at = 0;
    const tick = () => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
      if (at >= steps) return resolve(gaps.slice(1));
      at++;
      scroller.scrollTop += 102;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), steps);
  const after = await metrics();
  const per = (key) => round(((after[key] - before[key]) * 1000) / steps, 2);
  // A jump to the middle: how long its rows take to come.
  const jump = await frame.evaluate(() => new Promise((resolve) => {
    const scroller = document.querySelector(".dv-scroll");
    const t0 = performance.now();
    scroller.scrollTop = Math.round((scroller.scrollHeight - scroller.clientHeight) / 2);
    const check = () => {
      const rows = [...document.querySelectorAll(".dv-row")];
      const top = scroller.getBoundingClientRect().top + 40;
      const seen = rows.filter((row) => row.getBoundingClientRect().top > top && row.getBoundingClientRect().top < top + 300);
      if (seen.length && seen.every((row) => !row.classList.contains("wait"))) return resolve(Math.round(performance.now() - t0));
      if (performance.now() - t0 > 20000) return resolve(null);
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }));
  return { ...gapsSaid(gaps), perStepMs: { script: per("ScriptDuration"), layout: per("LayoutDuration"), style: per("RecalcStyleDuration"), task: per("TaskDuration") }, jumpToMiddleRowsMs: jump };
}

const cellBox = (frame, place, col) => frame.evaluate(({ place, col }) => {
  const cell = document.querySelector(`.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`);
  if (!cell) return null;
  const box = cell.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}, { place, col });
const at = async (page, frame, point) => {
  const box = await (await frame.frameElement()).boundingBox();
  return { x: box.x + point.x, y: box.y + point.y };
};
const selectionOf = (frame) => frame.evaluate(() => {
  const cursor = document.querySelector(".dv-cell[data-cursor]");
  return { cursor: cursor ? `${cursor.closest(".dv-row").dataset.place}:${cursor.dataset.col}` : null, lit: document.querySelectorAll(".dv-cell.in-sel").length };
});

async function dragCase(page, frame) {
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 0; document.querySelector(".dv-scroll").scrollLeft = 0; });
  await sleep(500);
  const start = await cellBox(frame, 1, 1);
  if (!start) return { skipped: "no cell" };
  const from = await at(page, frame, start);
  const frameBox = await (await frame.frameElement()).boundingBox();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 60, { steps: 4 });
  const gapsPromise = frame.evaluate(() => new Promise((resolve) => {
    const gaps = [];
    let last = performance.now();
    const t0 = last;
    const tick = () => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
      if (now - t0 > 3200) return resolve(gaps.slice(1));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
  // Under the table's bottom: the table scrolls as the selection grows.
  await page.mouse.move(from.x + 40, frameBox.y + frameBox.height - 4, { steps: 6 });
  const gaps = await gapsPromise;
  const dragged = await selectionOf(frame);
  await page.mouse.up();
  await sleep(300);
  const t0 = Date.now();
  await page.keyboard.down("Shift");
  await page.keyboard.down("Control");
  await page.keyboard.press("End");
  await page.keyboard.up("Control");
  await page.keyboard.up("Shift");
  let toEnd = null;
  for (let tries = 0; tries < 400; tries++) {
    const now = await frame.evaluate(() => {
      const cursor = document.querySelector(".dv-cell[data-cursor]");
      const row = cursor?.closest(".dv-row");
      return row && !row.classList.contains("wait") ? Number(row.dataset.place) : null;
    });
    const count = await frame.evaluate(() => Number(document.querySelector(".dv-row:last-of-type")?.dataset.place ?? -1));
    if (now !== null && now >= count - 1 && now > 1000) {
      toEnd = { place: now, ms: Date.now() - t0 };
      break;
    }
    await sleep(25);
  }
  return { draggedFor3s: { ...gapsSaid(gaps), selection: dragged }, shiftCtrlEnd: toEnd, after: await selectionOf(frame) };
}

async function copyCase(page, frame) {
  // 1,000 rows of 10 columns from the first (most of them not read yet: the first window is 400 rows), selected by a press
  // and Shift with PageDown and End, copied: the page reads the rows first and writes the clipboard as they come
  // (navigator.clipboard.write, caught here: the clipboard of a headless window is not this probe's to read).
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 0; document.querySelector(".dv-scroll").scrollLeft = 0; });
  await sleep(400);
  const start = await cellBox(frame, 0, 0);
  if (!start) return { skipped: "no cell" };
  const point = await at(page, frame, start);
  await page.mouse.click(point.x, point.y);
  await sleep(200);
  await page.keyboard.down("Shift");
  for (let tries = 0; tries < 200; tries++) {
    const now = await frame.evaluate(() => Number(document.querySelector(".dv-cell[data-cursor]")?.closest(".dv-row")?.dataset.place ?? -1));
    if (now === 999) break;
    await page.keyboard.press(now < 0 ? "ArrowDown" : now < 999 - 30 ? "PageDown" : now < 999 ? "ArrowDown" : "ArrowUp");
  }
  await page.keyboard.press("End");
  await page.keyboard.up("Shift");
  await sleep(300);
  const chosen = await selectionOf(frame);
  await frame.evaluate(() => {
    window.__clip = null;
    const write = async (items) => {
      const t0 = performance.now();
      const text = await (await items[0].getType("text/plain")).text();
      window.__clip = { text, readMs: performance.now() - t0 };
    };
    Object.defineProperty(navigator, "clipboard", { value: { write, writeText: async (text) => { window.__clip = { text }; } }, configurable: true });
  });
  const t0 = Date.now();
  const direct = await frame.evaluate(() => {
    const transfer = new DataTransfer();
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
    return transfer.getData("text/plain");
  });
  let held = null;
  for (let tries = 0; tries < 2400 && !held; tries++) {
    const text = direct || (await frame.evaluate(() => window.__clip?.text ?? ""));
    if (text) {
      const lines = text.split("\n");
      held = { ms: Date.now() - t0, lines: lines.length, cells: lines.reduce((sum, line) => sum + line.split("\t").length, 0), bytes: text.length, readFirst: !direct };
      break;
    }
    await sleep(25);
  }
  return { selected: chosen, copied10000: held };
}

const results = { mb: MB };
let browser = null;
let server = null;
try {
  for (const dir of Object.values(dirs)) if (dir !== dirs.cache) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dirs.sheets, "small.csv"), "a,b\n1,2\n");
  const big = path.join(dirs.sheets, "big.csv");
  const kept = FILE ? await fs.stat(FILE).catch(() => null) : null;
  if (kept && kept.size > MB * 1024 * 1024 * 0.9) {
    await fs.link(FILE, big).catch(() => fs.copyFile(FILE, big));
  } else {
    // About 95 bytes a row of 10 columns.
    log(`making a CSV of ${MB} MB`);
    await writeCsv(FILE ?? big, { rows: Math.round((MB * 1024 * 1024) / 95), columns: 10 });
    if (FILE) await fs.link(FILE, big).catch(() => fs.copyFile(FILE, big));
  }
  results.bytes = (await fs.stat(big)).size;
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("No Chrome, Edge or Chromium found. Install one, or set GALLERY_BROWSER to its executable.");
  browser = await puppeteer.launch({ executablePath, headless: !process.env.HEADFUL, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", "--enable-features=IsolateSandboxedIframes"] });
  server = await startServer();
  const folder = await register(server, dirs.sheets);
  const context = await browser.createBrowserContext();
  await context.overridePermissions(server.origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const page = await context.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(`${server.origin}/`, { waitUntil: "load" });
  await page.waitForSelector(`.section[data-folder="${folder.id}"] .row.folder-doc`, { timeout: 60000 });
  await sleep(1000);
  await open(page, folder, "small.csv");
  await sleep(800);
  results.open = [];
  for (let round = 0; round <= HOT; round++) {
    if (round) {
      await open(page, folder, "small.csv");
      await sleep(600);
    }
    results.open.push(await open(page, folder, "big.csv"));
    log("open", JSON.stringify(results.open.at(-1)));
    await sleep(round ? 800 : 3000);
  }
  const frame = frameOf(page, folder, "big.csv");
  const cdp = await page.createCDPSession();
  await cdp.send("Performance.enable");
  results.wheel = await wheelCase(cdp, frame);
  log("wheel", JSON.stringify(results.wheel));
  // (A build with the table's selection draws each row's six dots: the first rows', read and counted.)
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 0; });
  await sleep(800);
  const selects = await frame.evaluate(() => Boolean(document.querySelector(".dv-row-grip")));
  if (selects) {
    results.drag = await dragCase(page, frame);
    log("drag", JSON.stringify(results.drag));
    results.copy = await copyCase(page, frame);
    log("copy", JSON.stringify(results.copy));
  } else results.selection = "none in this build";
} catch (error) {
  results.error = String(error?.stack ?? error);
} finally {
  await browser?.close().catch(() => {});
  await server?.stop().catch(() => {});
  if (!KEEP) {
    await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
    await fs.rm(dirs.cache, { recursive: true, force: true }).catch(() => {});
  }
}
const said = JSON.stringify(results, null, 2);
if (OUT) await fs.writeFile(OUT, said);
console.log(said);
