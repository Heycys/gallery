// Usage: node tests/probes/formats-baseline.mjs [--cases md,csv,jsonl,switch,switchmix,json10,logline,typing,big,tiers,switchwide,position,agent,rootsize,large,tabs,split|abc] [--jsonl-mb 1024] [--hot 5] [--rounds 30] [--reps 5] [--tiers open20,json20,tree10,json100,dense] [--viewport WxH] [--out <file.json>] [--keep] [--release] [--release-dir <folder>]
//        the A0 cases (below): [--passes 3] [--idle 10] [--writes 50] [--write-gap 100] [--root-sizes 2000,10000,20000] [--large-jsonl-mb 200]
//        the memory of switchwide and tabs (C2, below "the memory"): [--sample-every 10] [--dumps <round,round>]
//        the tabs (C2): [--tabs 8] [--tab-rounds 120] [--pair-rounds 40] [--tab-idle 30]
//
// The baseline of the formats Gallery shows today (MF-0 of the multi-format work, its step 0):
// what a reader waits for and what the page holds on to, measured once before the
// new formats come so that each later segment is judged against it. Not part of kit:check; writes nothing outside a temporary folder
// (and Vite's cache folder under node_modules/.cache/vite-test/, taken away after).
//
// An isolated server (a Vite as `npm run dev:local` runs it, or with --release the release's own, release/npm/dist/server.mjs) on a
// port of GALLERY_TEST_PORTS (or one the OS gives): GALLERY_DATA_DIR, GALLERY_DEFAULT_WORKSPACE, GALLERY_ASSETS_DIR and
// GALLERY_SYSTEM_TRASH in the temporary folder, GALLERY_NO_BROWSER=1; and an installed
// Chrome driven by puppeteer-core, as the browser scenarios drive it (tests/browser/harness.mjs). Cases:
//   md       a Markdown of 100 KB: the first screen, cold and hot
//   csv      a CSV of 500 columns (200 rows): the first screen, the nodes it holds, a scroll across to its last column
//   jsonl    a JSONL of --jsonl-mb megabytes (1024: 1 GB): the first screen, the index built in the background (its time, the server's
//            memory while it is), a window far down read
//   switch   --rounds (30) documents opened one after another from the sidebar (Markdown, CSV, JSONL and a text, a JSON and a YAML in
//            turn): the frames, the event streams (open connections), the workers (the browser's and the server's threads), the nodes, the
//            listeners, the heap and the server's memory as they are with nothing opened, at the first document, along the way and after,
//            back at the first document and left alone: whether they come down
// MF-15 added, to the cases above and the same ways of timing:
//   switchmix  the switch with a .txt, a .json, a .yaml and a log among the sixteen documents it goes through (switch: MF-0's twelve)
//   json10   a JSON of 10 MB (2 to 20 MB: the plan's "restricted tier"; a JSON is not tiered, its page says the size: docs/folders.md
//            "The tiers") and a .txt of 10 MB (the limited tier, read only, its lines cut): the first screen, cold and hot, a scroll
//            down the whole of it
//   logline  a log of 2 MB with one line of 1 MB in it (a line past TEXT_LONG_LINE takes the file to the limited tier, its lines cut at
//            TEXT_LINE_SHOWN): the first screen, cold and hot, a scroll down the whole of it
//   typing   a .txt, a .json (in its text view) and a .yaml of about 1.5 MB (the editing tier), typed in at a steady pace (40 ms a key):
//            with the saves answered at once, and with each save's answer held back 1.5 s (the save still out while the typing goes on):
//            the keys' latency (the browser's Event Timing: from the key to the next paint, as INP reads it), the long tasks, whether
//            every typed character is in the file at the end and how long after the last key that took
//   big      documents of many sizes opened cold and hot (a Markdown of 1 and 2 MB, a .txt, a .json and a .yaml of 1.9 MB, a .txt of
//            10 MB, a log of 30 MB: the stream tier), only for the blocking below
//   tiers    the size tiers of 2026-12-12 as Astra measured them (not in the default cases; its own comment below, "tiers")
// The browser's viewport is its window's own (--window-size=1280,900), none emulated unless --viewport says so: an emulated one made
// Event Timing say seconds for keys drawn in 10 ms (Astra's report b). A typing run says its viewport, where its caret was, every key's
// time to the frame after it (`keyToFrame.each`) and how many of its keys the browser's Event Timing told at all (`eventTiming`).
// A0 `abc-baseline` of the plan for the workbench's viewing, the document architecture and the tabs (its table of what is measured):
// `--cases abc` is these five, and the switch cases below carry the first part of it:
//   switchwide  the switch of the plan's table (`--rounds 100`): a Markdown of 10 KB, 40 KB and 1 MB, two Gallery documents, two CSV, two
//               JSONL, a plain page and an animated one, 11 documents in turn; the time from the click to the new page *shown* (the
//               workbench swapped it in) and to its first screen and usable, p50 and p95, all and by kind; whether a blank frame came
//               between (`flash`: frames in which no page was shown or the one shown had nothing in it); the memory of the browser's
//               processes (the private working set on Windows; the workbench's renderer, all renderers, all processes) read on one light
//               document every `--sample-every` rounds, its slope and plateau over the second half of the rounds (`--rounds 300`: 150
//               to 300), the 1 MB Markdown apart as the peak (C2 changed this: "the memory" below caseSwitch says why); the idle
//               CPU of the browser's and the server's processes over `--idle` seconds (10) with the first page shown and with the
//               animated page shown. The two older switch cases (`switch`, `switchmix`) carry the memory, the idle CPU and p50/p95 too
//               (their memory as A0 read it: on whatever was shown, the slope of the last 20 rounds)
//   position    where the reader comes back to: a document of each format (Markdown, a Gallery document, a CSV table, a JSONL list, a
//               JSON tree, a plain page, a text, a YAML, a log of the stream tier) scrolled to 60%, left for a small text and opened again:
//               whether its scroll position and the element at its top are the same (a table of formats that do not come back)
//   agent       an Agent writing: `--writes` (50) writes of the open Markdown and then of the open CSV, one every `--write-gap` (100) ms: for
//               each the time until the page shows it (p50, p95, max, how many different states the page showed); then as many new files
//               and as many renames in the folder: the time until the sidebar shows each
//   rootsize    the first file of a known path opened in a root of 2000, 10000 and 20000 files (`--root-sizes`), `--passes` (3) times each, a
//               server of its own: the add, the first level, the whole tree, a locate and the page of a file three folders down, the
//               workbench's open of README.md, the server's memory, and the same locate on a server started again with the root known
//   large       a Markdown of 3 MB and of 25 MB and one in GBK (not UTF-8): what the page says and how long it takes; a JSONL of
//               `--large-jsonl-mb` (200): its first screen, its index, a window far down, and the memory of the browser and the server at each
// C2 `tab-warm` (not in `abc`): `tabs`, the switch of switchwide through the tabs of a desktop window (its own comment, caseTabs).
// SV9 `split-measure-docs` of the split view's plan (not in `abc`): `split`, a desktop window of two panes each showing a Markdown of 1 MB
// against the same window with one: the memory (the peak, what falls back when a side is closed), the second pane's first screen, the keys'
// time to the frame in each pane and in turns (its own comment, caseSplit; `--split-keys` 100 a run).
// --split-idle also samples 65 and 310 s after closing a pane, across the scan cache and worker idle timeouts.
// The browser never has DevTools' Network domain on (C2: it held about 200 MB of A0's numbers; openWorkbench says how the failed
// requests and the event streams are seen without it).
// Blocking (every case; D7 of the multi-format work: what a Worker would be moved for): the browser's long tasks
// (the Long Tasks API, 50 ms and more, kept from 200 ms: every frame of the workbench, the page's own and each document's) and the
// server's lags (a request for a cheap route every 25 ms: how long it waits for the server's one thread), each put to the phase of the
// case (a label with the document's name and size) it started in: `results.<case>.blocking` lists the 200 ms and more, the longest
// of each phase are in `phases`.
//
// What is timed, and from where to where (every time in milliseconds, from the click on the document's row in the sidebar, the clock
// of the workbench's page, read where the probe next looks: it looks about every 15 ms, so a time is true to that):
//   frame     the document's iframe is in the page (the workbench asked for it); `reused`: it was there already (a recently shown document
//             is kept, the swap is all there is)
//   ttfb      the iframe's first byte of the page (its PerformanceNavigationTiming responseStart, from its own start: what the server
//             spent before it said anything), `htmlEnd` its last byte, `dcl` the page's DOMContentLoaded, `fcp` its first contentful paint
//   content   the document's first content is in its page (a heading or a paragraph, or a row of a table)
//   ready     the page is up as a reader can use it: Markdown's editor started (the `data-ge-editing` mark and content), a table's rows
//             drawn (the `data-doc-ready` mark and a row)
//   shown     the workbench swapped it in (its iframe no longer `data-pending`)
//   firstScreen  the later of content and shown: when a reader has the document's first content in front of them
//   usable       the later of ready and shown: when it can be worked in (Markdown: the editor started)
// Cold: the server started anew just before (its caches and loaded modules empty) and a browser context of its own (empty caches); the
// operating system's file cache is whatever the file just made left in it (the 1 GB file is made by its own case, the machine given
// time to be quiet after it, and does not fit in the cache whole on a small machine). With Vite, its dependencies are bundled into
// the cache folder of this run first, by one throwaway server (a developer's second start, not their first). Hot: the same document
// opened again after another (the server's and the browser's caches warm). Each case runs on a server started for it; the machine's
// busy share (CPU) is read for two seconds before and after and said in the output, as the other work on it moves every number here.
// The release's server (--release, after `node src/cli/release-build.mjs`) is what a reader runs; Vite is what a developer runs, its
// pages made of modules it transforms, so its numbers are the developer's, not the reader's.
import "../unit/workspace-env.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { projectRoot, viteConfigFile } from "../../src/shared/paths.mjs";
import { MB, makeNamed, markdownOfSize, record, writeCsv, writeJson, writeJsonl, writeLog, writeText, writeYaml } from "../fixtures/formats/generate.mjs";
import { browserMemory, browserProcesses, idleCpu, processTable } from "./process-metrics.mjs";
import { animatedPage, galleryDocument, gbkMarkdown, makeSizedRoot, markdownNote, plainPage } from "./workbench-roots.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const ABC = ["switchwide", "position", "agent", "rootsize", "large"];
const CASES = String(flag("--cases", "md,csv,jsonl,switch,switchmix,json10,logline,typing,big")).split(",").filter(Boolean).flatMap((name) => (name === "abc" ? ABC : [name]));
// The A0 cases: how many passes of the cheap ones (rootsize), the idle CPU's seconds (0: not read), the Agent's writes and the gap between them (ms), the roots' sizes, the large JSONL's size.
const PASSES = Number(flag("--passes", 3));
const IDLE = Number(flag("--idle", 10));
const WRITES = Number(flag("--writes", 50));
const WRITE_GAP = Number(flag("--write-gap", 100));
const ROOT_SIZES = String(flag("--root-sizes", "2000,10000,20000")).split(",").filter(Boolean).map(Number);
const LARGE_JSONL_MB = Number(flag("--large-jsonl-mb", 200));
const JSONL_MB = Number(flag("--jsonl-mb", 1024));
const HOT = Number(flag("--hot", 5));
const ROUNDS = Number(flag("--rounds", 30));
const OUT = flag("--out", null);
// --files a,b: of the typing case, only these documents (typing.txt, typing.json, typing.yaml); --held 0,1500: only these delays of the saves' answers.
const FILES = String(flag("--files", "")).split(",").filter(Boolean);
// --docs a,b: of the big case, only these documents (by file name).
const DOCS = String(flag("--docs", "")).split(",").filter(Boolean);
// --open-timeout <seconds>: how long the big case waits for one document (a Markdown of a megabyte takes minutes).
const OPEN_TIMEOUT = Number(flag("--open-timeout", 120)) * 1000;
// --settle <seconds>: the switch cases read the page and the server once more this long after the last round (0: not).
const SETTLE = Number(flag("--settle", 0));
// --trace <dir>: of the typing case, the browser's trace of each run's typing (what the thread, the compositor and the GPU did) written there.
const TRACE = flag("--trace", null);
const HELD = String(flag("--held", "0,1500")).split(",").filter(Boolean).map(Number);
const KEEP = process.argv.includes("--keep");
// --release-dir <folder>: with --release, the built package there (a copy of release/npm: C2 kept the build before a change to time it
// beside the one after) instead of this checkout's release/npm.
const RELEASE_DIR = flag("--release-dir", null);
const RELEASE = process.argv.includes("--release") || Boolean(RELEASE_DIR);
// --viewport 1280x900: an emulated viewport (none: the window's own, --window-size below; see openWorkbench).
const VIEWPORT = (() => {
  const said = /^(\d+)x(\d+)$/.exec(String(flag("--viewport", "")));
  return said ? { width: Number(said[1]), height: Number(said[2]) } : null;
})();
// --reps 5: of the tiers case, how many rounds of each (a server and a browser context of their own each); --tiers a,b: which of it.
const REPS = Number(flag("--reps", 5));
const TIERS = String(flag("--tiers", "open20,json20,tree10,json100,dense")).split(",").filter(Boolean);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (number, digits = 0) => (Number.isFinite(number) ? Math.round(number * 10 ** digits) / 10 ** digits : null);
const median = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);
// The A0 cases' way of saying a spread of times: the numbers of `list` (what is not one left out) as { n, p50, p95, min, max }.
const percentile = (sorted, share) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] : null);
const spread = (list) => {
  const sorted = list.filter((value) => value !== null && value !== undefined && Number.isFinite(value)).sort((a, b) => a - b);
  return { n: sorted.length, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), min: sorted[0] ?? null, max: sorted.at(-1) ?? null };
};
// The least-squares slope of y over x, `points` [[x, y]] (null with fewer than 2 distinct x).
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
  node: process.version, uptimeHours: round(os.uptime() / 3600, 1), cpuBusyPercent: await cpuBusy(), when: new Date().toISOString(),
});

// A process's resident memory in MB (null where it cannot be read), as the system says it.
function rssMB(pid) {
  try {
    if (process.platform === "win32") {
      const out = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" }).stdout;
      const kb = Number(String(out).trim().split('","').pop()?.replace(/[^\d]/g, ""));
      return kb ? round(kb / 1024, 0) : null;
    }
    const kb = Number(spawnSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim());
    return kb ? round(kb / 1024, 0) : null;
  } catch {
    return null;
  }
}

// A process's threads and handles (the server's: its worker_threads are threads), as the system says it; null where it cannot be read.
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

// How many TCP connections are established with the server's port, as the system says it (the server's side of each): the browser's
// keep-alive connections and the pages' event streams alike.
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

// ---------- the folders it shows ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-formats-baseline-"));
const dirs = { data: path.join(temporary, "data"), home: path.join(temporary, "home"), assets: path.join(temporary, "assets"), trash: path.join(temporary, "trash"), tmp: path.join(temporary, "tmp"), cache: path.join(projectRoot, "node_modules", ".cache", "vite-test", path.basename(temporary)) };
const folders = { md: path.join(temporary, "md"), sheets: path.join(temporary, "sheets"), huge: path.join(temporary, "huge"), mix: path.join(temporary, "mix"), texts: path.join(temporary, "texts"), typing: path.join(temporary, "typing"), big: path.join(temporary, "big"), wide: path.join(temporary, "wide"), position: path.join(temporary, "position"), agent: path.join(temporary, "agent"), large: path.join(temporary, "large"), sized: path.join(temporary, "sized"), split: path.join(temporary, "split") };
const names = { md: "doc-100kb.md", csv: "wide-500-columns.csv", jsonl: "big.jsonl" };
const cleanup = async () => {
  if (KEEP) return console.log(`kept: ${temporary}`);
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  await fs.rm(dirs.cache, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
};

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

async function makeFolders() {
  const started = performance.now();
  const made = {};
  for (const dir of Object.values(dirs)) if (dir !== dirs.cache) await fs.mkdir(dir, { recursive: true });
  for (const dir of Object.values(folders)) await fs.mkdir(dir, { recursive: true });
  // md: the 100 KB document, and a small one to open between (the hot opens go away and come back).
  await fs.writeFile(path.join(folders.md, names.md), markdownOfSize(100 * 1024));
  await fs.writeFile(path.join(folders.md, "small.md"), "# 小\n\n一段文字。\n");
  // …and one small document of each other kind, which warmVite opens first so that the dev server has bundled the dependencies of every page by the time a case needs one
  // (a text page opened first in a cache that has not seen CodeMirror waits for Vite's optimizing: a case alone no longer waits for it, whichever kind it opens first).
  await fs.writeFile(path.join(folders.md, "small.txt"), "一行文字。\n另一行。\n");
  await fs.writeFile(path.join(folders.md, "small.json"), '{ "a": 1, "b": [1, 2] }\n');
  await fs.writeFile(path.join(folders.md, "small.csv"), "a,b\n1,2\n");
  await fs.writeFile(path.join(folders.md, "small.jsonl"), '{"a":1}\n{"a":2}\n');
  await fs.writeFile(path.join(folders.md, "small-gallery.html"), galleryDocument(0, 2 * 1024));
  await fs.writeFile(path.join(folders.md, "small-web.html"), plainPage(0));
  made.md = (await fs.stat(path.join(folders.md, names.md))).size;
  sizeOf[names.md] = made.md;
  // csv: 200 rows of 500 columns.
  await makeNamed("csv-500-columns.csv", folders.sheets);
  await fs.rename(path.join(folders.sheets, "csv-500-columns.csv"), path.join(folders.sheets, names.csv));
  await fs.writeFile(path.join(folders.sheets, "small.csv"), "a,b\n1,2\n");
  made.csv = (await fs.stat(path.join(folders.sheets, names.csv))).size;
  sizeOf[names.csv] = made.csv;
  // jsonl: the big one is made by its own case, in a folder of its own.
  // mix: what the switching goes through, 4 Markdown (5 to 40 KB), 4 CSV (one of 40 columns), 4 JSONL.
  for (let at = 1; at <= 4; at++) {
    await fs.writeFile(path.join(folders.mix, `m${at}.md`), markdownOfSize(at * 10 * 1024));
    await writeCsv(path.join(folders.mix, `c${at}.csv`), { rows: 300, columns: at === 4 ? 40 : 8 });
    await writeJsonl(path.join(folders.mix, `j${at}.jsonl`), { bytes: 150 * 1024 });
  }
  // …and four text files (a .txt, a .json, a .yaml and a log: the switch goes through them too).
  await writeText(path.join(folders.mix, "t1.txt"), { bytes: 30 * 1024 });
  await writeJson(path.join(folders.mix, "t2.json"), { bytes: 30 * 1024 });
  await writeYaml(path.join(folders.mix, "t3.yaml"), { bytes: 20 * 1024 });
  await writeLog(path.join(folders.mix, "t4.log"), { bytes: 150 * 1024 });
  made.makeMs = round(performance.now() - started);
  return made;
}

// A folder of text files of the sizes the cases below ask for, written when its case runs: { name: [writer, options] }.
async function makeTexts(folder, files) {
  await fs.mkdir(folder, { recursive: true });
  const sizes = {};
  for (const [name, [write, options]] of Object.entries(files)) {
    await write(path.join(folder, name), options);
    sizes[name] = (await fs.stat(path.join(folder, name))).size;
  }
  return sizes;
}

// ---------- the server ----------
async function startServer() {
  const port = await freePort();
  const env = {
    ...process.env, TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash,
    GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_VITE_CACHE_DIR: dirs.cache,
  };
  const releaseServer = path.join(RELEASE_DIR ? path.resolve(RELEASE_DIR) : path.join(projectRoot, "release", "npm"), "dist", "server.mjs");
  if (RELEASE && !(await fs.stat(releaseServer).catch(() => null))) throw new Error(`--release: no ${releaseServer} (npm run release:build makes it)`);
  const child = spawn(process.execPath, RELEASE ? [releaseServer, "--port", String(port), "--worker"] : [path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"), "--config", viteConfigFile, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: RELEASE ? dirs.tmp : projectRoot, env, stdio: ["ignore", "pipe", "pipe"] });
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
  // The server's lag: a request for a cheap route, again 25 ms after each answer; how long each waited is how long the server's one
  // thread was busy with something else (the probe's own process does nothing meanwhile).
  const lag = { samples: [], running: true };
  void (async () => {
    while (lag.running) {
      const at = Date.now();
      const began = performance.now();
      try {
        await fetch(`${origin}/__gallery/workspace/info`);
        lag.samples.push([at, round(performance.now() - began, 1)]);
      } catch {}
      await sleep(25);
    }
  })();
  return {
    port, origin, pid: child.pid, startMs: round(performance.now() - began), output, lag,
    post: (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((response) => response.json()),
    // A POST to a folder's route (/~<folder id>/__gallery/folder/<route>), { status, body }.
    postFolder: async (folderId, route, body) => {
      const response = await fetch(`${origin}/~${folderId}/__gallery/folder/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => null) };
    },
    async stop() {
      lag.running = false;
      if (child.exitCode === null) child.kill();
      await exited;
    },
  };
}

// A folder registered (once: the registry is in the data folder, a server started again has it), its documents by path: { id (fp-…), files: { path: file id } }.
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
const NAMES = ["Documents", "Frames", "JSEventListeners", "Nodes", "JSHeapUsedSize", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "TaskDuration", "LayoutCount"];

// ---------- blocking ----------
// The phases of the run (a label each, from the moment it began: what the probe was doing), the long tasks and server lags taken at the
// end of each workbench, and the sizes of the files (by name) for the report.
const phases = [];
const sizeOf = {};
const taken = []; // { case, tasks: [{ at, ms, frame }], lag: [[at, ms]] }
let currentCase = "";
const phase = (label) => phases.push({ at: Date.now(), label, case: currentCase });
const phaseAt = (at) => {
  let found = null;
  for (const each of phases) {
    if (each.at > at) break;
    found = each;
  }
  return found;
};
// What was long (200 ms and more) in the case `name`, and the longest of each of its phases: the browser's long tasks (frame: the
// document's page, or the workbench) and the server's lags, each by the phase it began in.
function blockingOf(name) {
  const over = [];
  const per = new Map();
  const note = (side, frame, at, ms) => {
    const found = phaseAt(at);
    if (!found || found.case !== name) return;
    const row = per.get(found.label) ?? { phase: found.label, page: { n: 0, longest: 0, frame: null }, server: { n: 0, longest: 0 } };
    per.set(found.label, row);
    const part = side === "page" ? row.page : row.server;
    part.n++;
    if (ms > part.longest) {
      part.longest = round(ms);
      if (side === "page") part.frame = frame;
    }
    if (ms >= 200) over.push({ side, phase: found.label, frame: side === "page" ? frame : null, ms: round(ms), afterPhaseStartMs: round(at - found.at) });
  };
  for (const each of taken.filter((one) => one.case === name)) {
    for (const task of each.tasks) note("page", task.frame, task.at, task.ms);
    for (const [at, ms] of each.lag) if (ms >= 100) note("server", null, at, ms); // 100 ms and more: a request that waited that long for the server
  }
  over.sort((a, b) => b.ms - a.ms);
  return { over200: over, phases: [...per.values()] };
}

// A page of the workbench on `server`, with the event streams it holds open counted (in the page: see STREAMS).
// No DevTools Network domain is ever enabled (the browser is launched with networkEnabled: false, the probe's own session does not
// enable it): with it on, Chrome keeps every request's data for DevTools (blink::NetworkResourcesData, about 22,700 objects a session
// after 100 rounds), and A0's 100 rounds read 474 MB of the workbench's renderer where a reader's browser holds about 263 (C3's check,
// 2026-12-15). A request that failed or answered 4xx/5xx still says so: Chrome logs it to the console (the Log domain puppeteer keeps on),
// "Failed to load resource: …", its address in the message's location.
// `desktop`: the page is told it is the desktop app's window before its first script (window.galleryDesktop as the shell's preload
// gives it, the title bar the page's, on Windows), so that its tab strip is there and a Ctrl+click on a row opens a tab (the
// scenarios' doc-tabs-* do the same; the release's bundle has no modules to import, so the tabs are clicked as a reader clicks them).
async function openWorkbench(browser, server, { desktop = false } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  // The window's own viewport (the browser started at --window-size), not an emulated one: an emulated 1280 × 900 made the
  // browser's Event Timing say a second and more for keys whose frames were drawn in 10 ms (Astra's report b, "为什么同一个键会量出
  // 一秒多": the wait is in the presentation of an emulated viewport, not in Gallery). --viewport WxH emulates one again, to compare.
  if (VIEWPORT) await page.setViewport(VIEWPORT);
  // The long tasks (50 ms and more) of every frame of the page, the workbench's and each document's, kept as they come: window.__long.
  // The event streams each frame opens (EventSource wrapped before any script of the frame runs), kept in window.__streams: STREAMS
  // counts the ones not closed (readyState 2) in the frames that are there.
  await page.evaluateOnNewDocument(() => {
    window.__long = [];
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__long.push([entry.startTime, entry.duration]);
      }).observe({ type: "longtask", buffered: true });
    } catch {}
    window.__streams = [];
    const Native = window.EventSource;
    if (typeof Native === "function") {
      window.EventSource = class extends Native {
        constructor(...args) {
          super(...args);
          window.__streams.push(this);
        }
      };
    }
  });
  if (desktop) {
    await page.evaluateOnNewDocument(() => {
      if (window !== window.top) return;
      window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {}, confirmClose: async () => true };
      const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - 137, 44) });
      Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    });
  }
  // What went wrong in the page's frames, the last few (a script that threw, a console error, a request that failed or answered 4xx/5xx): said when an open times out.
  const errors = [];
  const noteError = (text) => { errors.push(String(text).slice(0, 240)); if (errors.length > 12) errors.shift(); };
  page.on("pageerror", (error) => noteError(`pageerror ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const where = message.location()?.url ?? "";
    noteError(`console ${message.text()}${where ? ` (${where.replace(server.origin, "")})` : ""}`);
  });
  const cdp = await page.createCDPSession();
  await cdp.send("Performance.enable");
  // The event streams open in the page now: the address of each, from every frame of the workbench's origin (a document's page is one;
  // a plain page's own sandboxed frame is another origin and opens none of Gallery's).
  const streamsNow = async () => (await Promise.race([page.evaluate(STREAMS).catch(() => null), sleep(3000).then(() => null)])) ?? [];
  const began = performance.now();
  await page.goto(`${server.origin}/`, { waitUntil: "load" });
  await page.waitForSelector(".section[data-folder] .row.folder-doc", { timeout: 60000 });
  const workbenchMs = round(performance.now() - began);
  await sleep(1500);
  // The long tasks of the frames there are now, into `tasks` (a frame taken away keeps what an earlier sweep took of it): [{ at (epoch ms), ms, frame }].
  const tasks = new Map();
  const sweep = async () => {
    for (const frame of page.frames()) {
      if (frame.isDetached()) continue;
      const read = await Promise.race([frame.evaluate(() => ({ origin: performance.timeOrigin, list: window.__long ?? [] })).catch(() => null), sleep(3000).then(() => null)]);
      if (!read) continue;
      const url = frame.url();
      for (const [start, ms] of read.list) tasks.set(`${url}|${Math.round(read.origin + start)}|${Math.round(ms)}`, { at: read.origin + start, ms, frame: frame === page.mainFrame() ? "workbench" : url.replace(server.origin, "").replace(/^\/~fp-[a-z0-9]+\/generated\//, "") });
    }
  };
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.filter((each) => NAMES.includes(each.name)).map((each) => [each.name, each.value]));
  // The page's state with its garbage collected: what it holds on to.
  const held = async ({ processes = false } = {}) => {
    await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
    await sleep(300);
    const m = await metrics();
    const dom = await page.evaluate(() => ({ iframes: document.querySelectorAll("iframe").length, pendingIframes: document.querySelectorAll("iframe[data-pending]").length, warmIframes: document.querySelectorAll("iframe[data-warm]").length }));
    const streamUrls = await streamsNow();
    return {
      // warmIframes (C2): the pages kept in the background (ReportView's WARM_MOST); the active ones are the rest
      iframes: dom.iframes, pendingIframes: dom.pendingIframes, warmIframes: dom.warmIframes, liveFrames: page.frames().filter((frame) => !frame.isDetached()).length, cdpFrames: m.Frames, documents: m.Documents,
      streams: streamUrls.length, streamUrls, established: establishedTo(server.port), nodes: m.Nodes, listeners: m.JSEventListeners, heapMB: round(m.JSHeapUsedSize / MB, 1), serverRssMB: rssMB(server.pid),
      // The workers: the browser's (dedicated, shared and service workers of this browser context) and the server's threads (its worker_threads are among them).
      workers: browser.targets().filter((target) => target.browserContext() === context && /worker/.test(target.type())).length, serverThreads: threadsOf(server.pid)?.threads ?? null,
      // A0: every process of the browser (the private working set of the renderers added, the GPU's, the browser's own) and the server's, as the system says it.
      ...(processes ? { procs: await browserMemory(browser).catch((error) => ({ error: String(error?.message ?? error) })), serverPrivateMB: processTable([server.pid])[server.pid]?.privateMB ?? null } : {}),
    };
  };
  const close = async () => {
    await sweep().catch(() => {});
    taken.push({ case: currentCase, tasks: [...tasks.values()], lag: [...(server.lag?.samples ?? [])] });
    await context.close().catch(() => {});
  };
  return { context, page, cdp, metrics, held, streamsNow, workbenchMs, sweep, tasks, close, errors };
}

// The event streams open in the workbench's page and the frames of its origin under it (window.__streams, wrapped in openWorkbench): the
// address of each one not closed. A frame of another origin (a plain page's sandboxed one) is not read: Gallery opens none there.
const STREAMS = () => {
  const urls = [];
  const walk = (win) => {
    try {
      for (const source of win.__streams ?? []) if (source.readyState !== 2) urls.push(String(source.url).replace(location.origin, ""));
      for (const frame of win.document.querySelectorAll("iframe")) {
        try {
          if (frame.contentWindow) walk(frame.contentWindow);
        } catch {}
      }
    } catch {}
  };
  walk(window);
  return urls.sort();
};

// The poll the probe makes of a document's page: where the document's iframe is, whether it is the shown one and how far its page is.
const POLL = (fileId, kind) => {
  const iframe = [...document.querySelectorAll("iframe")].find((each) => each.src.includes(`/${fileId}.html`));
  const at = performance.timeOrigin + performance.now();
  if (!iframe) return { at, frame: false };
  let doc = null;
  try {
    doc = iframe.contentDocument;
  } catch {} // not the page's origin: nothing to read
  const state = { at, frame: true, pending: iframe.hasAttribute("data-pending"), readable: Boolean(doc) };
  const root = doc?.documentElement;
  if (!root) return state; // not written yet
  if (kind === "markdown") {
    state.content = Boolean(doc.querySelector("h1, h2, p"));
    state.ready = root.hasAttribute("data-ge-editing") && state.content;
  } else if (kind === "gallery") {
    // A Gallery document: its editor started (or the kit's own mark) and its first heading or paragraph there.
    state.content = Boolean(doc.querySelector("h1, h2, p"));
    state.ready = (root.hasAttribute("data-ge-editing") || root.hasAttribute("data-doc-ready")) && state.content;
  } else if (kind === "web") {
    // A plain page: Gallery's page that holds its sandboxed frame (data-doc-ready, the frame there); the page itself is another origin.
    state.content = Boolean(doc.querySelector("iframe"));
    state.ready = root.hasAttribute("data-doc-ready") && state.content;
  } else if (kind === "any") {
    // Whatever the document turned out to be (a Markdown too big for its editor says so in a paragraph, a text in its editor, a table): the page said something.
    const problem = Boolean(doc.querySelector("[data-folder-problem], .tv-problem"));
    state.content = problem || Boolean(doc.querySelector("h1, h2, p, .cm-line, .dv-row:not(.wait), .dv-rec, .jv-node, .tvs-row"));
    state.ready = state.content && (problem || root.hasAttribute("data-ge-editing") || root.hasAttribute("data-doc-ready"));
  } else if (kind === "text") {
    // A text page: its editor's first line drawn (or, past what it shows, the line that says why not), and the page's own mark.
    state.content = Boolean(doc.querySelector(".cm-content .cm-line, .tv-problem, .jv-node, .tvs-row, .dv-row:not(.wait)"));
    state.ready = root.hasAttribute("data-doc-ready") && state.content;
  } else {
    state.content = Boolean(doc.querySelector(".dv-row:not(.wait), .dv-rec"));
    state.ready = root.hasAttribute("data-doc-ready") && state.content;
  }
  return state;
};

// What the iframe's own browser clock says of its page: the navigation's times and the first paint, each from the frame's start.
const NAVIGATION = (fileId) => {
  const iframe = [...document.querySelectorAll("iframe")].find((each) => each.src.includes(`/${fileId}.html`));
  const win = iframe?.contentWindow;
  if (!win) return null;
  const nav = win.performance.getEntriesByType("navigation")[0];
  const fcp = win.performance.getEntriesByName("first-contentful-paint")[0];
  const doc = win.document;
  return {
    origin: win.performance.timeOrigin, requestStart: nav?.requestStart ?? null, ttfb: nav?.responseStart ?? null, htmlEnd: nav?.responseEnd ?? null, dcl: nav?.domContentLoadedEventEnd ?? null, fcp: fcp?.startTime ?? null,
    nodes: doc.getElementsByTagName("*").length, htmlBytes: nav?.encodedBodySize ?? null,
  };
};

// Opens `name` of `folder` from the sidebar (a click on its row) and watches until it is in front of the reader: the times above.
// `flash` (A0): while it waits, every frame of the workbench's page is looked at for a blank: no page shown (every iframe still `data-pending`), or the one shown with nothing in its body.
// `how` (C2): "row" a click on its row (the document replaces the one shown, in the tab there is), "newTab" a Ctrl+click on its row
// (the desktop window opens it in a tab of its own, TB3), "tab" a click on its tab in the strip (switchTab), "side" an Alt+click on its row
// (the desktop window opens it in the pane beside the one shown: the split view, SV5).
async function open(workbench, folder, name, kind, { timeout = 90000, label = "", flash = false, how = "row" } = {}) {
  const { page } = workbench;
  const fileId = folder.files[name];
  phase(`open ${name}${sizeOf[name] ? ` (${(sizeOf[name] / 1024).toFixed(sizeOf[name] < 10240 ? 1 : 0)} KB)` : ""}${label ? ` ${label}` : ""}`);
  const before = await workbench.metrics();
  const start = await page.evaluate((folderId, name, fileId, flash, how) => {
    const row = how === "tab"
      ? [...document.querySelectorAll(".doc-tab")].find((each) => (each.dataset.key ?? "").replace(/\?view=\w+$/, "").endsWith(`/${fileId}`))
      : document.querySelector(`.section[data-folder="${folderId}"] .row.folder-doc[data-path="${name}"]`);
    if (!row) return null;
    const reused = [...document.querySelectorAll("iframe")].some((each) => each.src.includes(`/${fileId}.html`));
    const t0 = performance.timeOrigin + performance.now();
    if (how === "newTab") row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true, view: window }));
    else if (how === "side") row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true, view: window })); // Alt+click: to the right (the split view's OpenIntent 'side')
    else row.click();
    if (flash) {
      const state = (window.__flash = { frames: 0, blank: 0, longest: 0, running: true });
      let blankSince = null;
      const look = () => {
        if (!state.running) return;
        const now = performance.now();
        state.frames++;
        const shown = [...document.querySelectorAll("iframe")].filter((each) => !each.hasAttribute("data-pending"));
        let empty = shown.length === 0;
        if (!empty && shown.every((each) => { try { const doc = each.contentDocument; return doc && (!doc.body || doc.body.childElementCount === 0); } catch { return false; } })) empty = true;
        if (empty) { state.blank++; blankSince ??= now; state.longest = Math.max(state.longest, now - blankSince); } else blankSince = null;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }
    return { t0, reused };
  }, folder.id, name, fileId, flash, how);
  if (!start) throw new Error(how === "tab" ? `no tab for ${name} in the strip` : `no row for ${name} in the sidebar`);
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
      // Why: what the page was at (so that "TIMED OUT" says whether the frame never came, the page never drew, or the probe looked for the wrong thing).
      marks.stuck = await page.evaluate((fileId) => {
        const iframe = [...document.querySelectorAll("iframe")].find((each) => each.src.includes(`/${fileId}.html`));
        let doc = null;
        try { doc = iframe?.contentDocument; } catch {}
        return { frame: Boolean(iframe), pending: iframe?.hasAttribute("data-pending") ?? null, readable: Boolean(doc), rootAttributes: doc ? [...doc.documentElement.attributes].map((each) => each.name).join(" ") : null, cmLines: doc?.querySelectorAll(".cm-line").length ?? null, problem: doc?.querySelector("[data-folder-problem], .tv-problem")?.textContent?.slice(0, 100) ?? null, body: (doc?.body?.innerText ?? "").slice(0, 160) };
      }, fileId).catch((error) => ({ error: String(error?.message ?? error) }));
      log("stuck", name, JSON.stringify(marks.stuck));
      log("the page's errors", JSON.stringify(workbench.errors));
      break;
    }
    await sleep(15);
  }
  if (flash) marks.flash = await page.evaluate(() => { const f = window.__flash; if (!f) return null; f.running = false; return { frames: f.frames, blankFrames: f.blank, longestBlankMs: Math.round(f.longest) }; }).catch(() => null);
  if (kind === "any") {
    // What the page turned out to be, for the cases that open what they cannot say the kind of before (the large ones).
    const frame = page.frames().find((each) => !each.isDetached() && each.url().includes(`/${fileId}.html`));
    marks.page = frame ? await frame.evaluate(() => ({ problem: (document.querySelector("[data-folder-problem], .tv-problem")?.textContent ?? "").trim().slice(0, 160) || null, editing: document.documentElement.hasAttribute("data-ge-editing"), codeMirror: Boolean(document.querySelector(".cm-editor")), stream: Boolean(document.querySelector(".tvs-scroll")), rows: document.querySelectorAll(".dv-row, .tvs-row").length, nodes: document.getElementsByTagName("*").length })).catch(() => null) : null;
  }
  marks.firstScreen = marks.timedOut || marks.content === undefined ? null : Math.max(marks.content, marks.shown);
  marks.usable = marks.timedOut ? null : Math.max(marks.ready, marks.shown);
  const nav = marks.reused ? null : await page.evaluate(NAVIGATION, fileId).catch(() => null); // a frame shown before has a navigation of its own, long ago
  if (nav) {
    const fromClick = (value) => (value === null ? null : round(nav.origin + value - start.t0, 0));
    Object.assign(marks, { requestedAt: fromClick(nav.requestStart), ttfbAt: fromClick(nav.ttfb), htmlEndAt: fromClick(nav.htmlEnd), dclAt: fromClick(nav.dcl), fcpAt: fromClick(nav.fcp), serverMs: nav.ttfb !== null && nav.requestStart !== null ? round(nav.ttfb - nav.requestStart, 0) : null, pageNodes: nav.nodes, htmlBytes: nav.htmlBytes });
  }
  const after = await workbench.metrics();
  marks.pageBusyMs = { script: round((after.ScriptDuration - before.ScriptDuration) * 1000), layout: round((after.LayoutDuration - before.LayoutDuration) * 1000), style: round((after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000), tasks: round((after.TaskDuration - before.TaskDuration) * 1000) };
  await workbench.sweep().catch(() => {});
  log("opened", name, label, marks.timedOut ? "TIMED OUT" : `firstScreen ${marks.firstScreen} usable ${marks.usable}`);
  return marks;
}

const summarize = (opens) => {
  const field = (key) => opens.map((each) => each[key]).filter((value) => value !== null && value !== undefined && Number.isFinite(value));
  const one = (key) => ({ median: median(field(key)), min: field(key).length ? Math.min(...field(key)) : null, max: field(key).length ? Math.max(...field(key)) : null });
  return { n: opens.length, reused: opens.filter((each) => each.reused).length, firstScreen: one("firstScreen"), usable: one("usable"), ttfbAt: one("ttfbAt"), fcpAt: one("fcpAt"), serverMs: one("serverMs") };
};

// ---------- the cases ----------
const results = {};
const log = (...args) => console.error("[probe]", ...args);
let browser = null;
let server = null;
const stopServer = async () => {
  if (server) await server.stop().catch(() => {});
  server = null;
};

// A fresh server, the folders registered, a workbench open on it: cold.
async function coldStart(names, { desktop = false } = {}) {
  await stopServer();
  // What the last case registered and kept is gone: a registry and a state folder as new as the server.
  for (const name of ["folders.json", "folders", "documents", "cache", "loose", "archive"]) await fs.rm(path.join(dirs.data, name), { recursive: true, force: true, maxRetries: 5 });
  server = await startServer();
  const registered = {};
  for (const name of names) registered[name] = await register(server, folders[name]);
  const workbench = await openWorkbench(browser, server, { desktop });
  return { registered, workbench };
}

// Opens `target` cold, then `HOT` times more with `other` opened between each.
async function coldAndHot(workbench, registered, target, kind, other) {
  const rss0 = rssMB(server.pid);
  const cold = await open(workbench, target.folder, target.name, kind, { label: "cold" });
  await sleep(1500);
  const settled = await workbench.held();
  const hot = [];
  for (let at = 0; at < HOT; at++) {
    await open(workbench, other.folder, other.name, other.kind, { label: "(between)" });
    hot.push(await open(workbench, target.folder, target.name, kind, { label: "hot" }));
  }
  return { serverRssBeforeMB: rss0, cold, afterCold: settled, hot, hotSummary: summarize(hot) };
}

// Vite (not the release's server) bundles its dependencies the first time a page asks, into a cache folder this run made: that is a
// developer's first start, not the case's. One throwaway server opens a Markdown first, so the cache is there as it is for the
// developer who started the server a second time.
async function warmVite() {
  if (RELEASE) return null;
  const began = performance.now();
  const { registered, workbench } = await coldStart(["md"]);
  try {
    await open(workbench, registered.md, "small.md", "markdown");
    for (const [name, kind] of [["small.txt", "text"], ["small.json", "text"], ["small.csv", "data"], ["small.jsonl", "data"], ["small-gallery.html", "gallery"], ["small-web.html", "web"]]) await open(workbench, registered.md, name, kind, { timeout: 60000, label: "(warming Vite)" });
  } finally {
    await workbench.close();
    await stopServer();
  }
  return round(performance.now() - began);
}

async function caseMarkdown() {
  const { registered, workbench } = await coldStart(["md"]);
  try {
    const target = { folder: registered.md, name: names.md };
    const out = await coldAndHot(workbench, registered, target, "markdown", { folder: registered.md, name: "small.md", kind: "markdown" });
    out.fileBytes = (await fs.stat(path.join(folders.md, names.md))).size;
    out.workbenchMs = workbench.workbenchMs;
    results.md = out;
  } finally {
    await workbench.close();
  }
}

async function caseCsv() {
  const { registered, workbench } = await coldStart(["sheets"]);
  try {
    const target = { folder: registered.sheets, name: names.csv };
    const out = await coldAndHot(workbench, registered, target, "data", { folder: registered.sheets, name: "small.csv", kind: "data" });
    // The scroll across: 60 steps to the last column, each one frame; then the table as it is when the last column is in view.
    await open(workbench, target.folder, "small.csv", "data");
    await open(workbench, target.folder, target.name, "data");
    const frame = workbench.page.frames().find((each) => each.url().includes(`/${registered.sheets.files[names.csv]}.html`) && !each.isDetached());
    out.scroll = await frame.evaluate(async () => {
      const scroller = document.querySelector(".dv-scroll");
      const frames = (steps, move) => new Promise((resolve) => {
        const gaps = [];
        let last = performance.now();
        let at = 0;
        const tick = () => {
          const now = performance.now();
          gaps.push(now - last);
          last = now;
          if (at >= steps) return resolve(gaps);
          move(at++);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const max = scroller.scrollWidth - scroller.clientWidth;
      const total = performance.now();
      const gaps = await frames(60, (at) => { scroller.scrollLeft = (max * (at + 1)) / 60; });
      const across = performance.now() - total;
      const sorted = [...gaps].sort((a, b) => a - b);
      const lastHead = [...document.querySelectorAll(".dv-th")].pop();
      const box = lastHead?.getBoundingClientRect();
      const view = scroller.getBoundingClientRect();
      return {
        scrollWidth: scroller.scrollWidth, clientWidth: scroller.clientWidth, headerCells: document.querySelectorAll(".dv-th").length, bodyCells: document.querySelectorAll(".dv-cell").length, domNodes: document.getElementsByTagName("*").length,
        lastColumnInView: Boolean(box && box.right <= view.right + 1 && box.left >= view.left - 1), acrossMs: Math.round(across), frameGapMedianMs: Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10, frameGapMaxMs: Math.round(sorted[sorted.length - 1] * 10) / 10, framesOver50ms: gaps.filter((gap) => gap > 50).length,
      };
    });
    out.fileBytes = (await fs.stat(path.join(folders.sheets, names.csv))).size;
    results.csv = out;
  } finally {
    await workbench.close();
  }
}

// The machine quiet again after what was just written (the system scans and flushes a new file of 1 GB for a while): waits up to
// `limit` ms for the CPU's busy share under 45%, and says how long it took.
async function quiet(limit = 60000) {
  const began = Date.now();
  let busy = await cpuBusy(1000);
  while (busy >= 45 && Date.now() - began < limit) busy = await cpuBusy(1000);
  return { waitedMs: Date.now() - began, cpuBusyPercent: busy };
}

async function caseJsonl() {
  const made = performance.now();
  await fs.writeFile(path.join(folders.huge, "small.md"), "# 小\n\n一段文字。\n");
  await writeJsonl(path.join(folders.huge, names.jsonl), { bytes: JSONL_MB * MB });
  const writeMs = round(performance.now() - made);
  sizeOf[names.jsonl] = (await fs.stat(path.join(folders.huge, names.jsonl))).size;
  const settled0 = await quiet();
  const { registered, workbench } = await coldStart(["huge"]);
  try {
    const folder = registered.huge;
    const rss0 = rssMB(server.pid);
    const cold = await open(workbench, folder, names.jsonl, "data", { timeout: 120000, label: "cold" });
    // The index builds in the background (its time, the server's memory while it does), then a window far down is read.
    const indexing = performance.now();
    const rss = [rssMB(server.pid)];
    let answer = null;
    for (let tries = 0; tries < 3000; tries++) {
      answer = await (await fetch(`${server.origin}/~${folder.id}/__gallery/folder/rows?doc=${folder.files[names.jsonl]}&from=0&count=1`)).json();
      rss.push(rssMB(server.pid));
      if (answer.done) break;
      await sleep(500);
    }
    const indexMs = round(performance.now() - indexing);
    const far = Math.floor((answer.total ?? 0) * 0.73);
    const at = performance.now();
    const window = await (await fetch(`${server.origin}/~${folder.id}/__gallery/folder/rows?doc=${folder.files[names.jsonl]}&from=${far}&count=100`)).json();
    const farMs = round(performance.now() - at);
    await sleep(1000);
    const settled = await workbench.held();
    // Hot: another document and back (the index is there).
    const hot = [];
    for (let each = 0; each < HOT; each++) {
      await open(workbench, folder, "small.md", "markdown");
      hot.push(await open(workbench, folder, names.jsonl, "data", { timeout: 120000, label: "hot" }));
    }
    results.jsonl = {
      writeMs, quietAfterWrite: settled0, fileBytes: (await fs.stat(path.join(folders.huge, names.jsonl))).size, serverRssBeforeMB: rss0, cold, indexMs, indexDone: Boolean(answer?.done), lines: answer?.total ?? null, serverRssDuringIndexMB: { max: Math.max(...rss.filter(Boolean)), samples: rss.filter(Boolean).length },
      farWindow: { fromLine: far, ms: farMs, rows: window.rows?.length ?? null }, afterIndex: settled, hot, hotSummary: summarize(hot),
    };
  } finally {
    await workbench.close();
    await stopServer();
    await fs.rm(path.join(folders.huge, names.jsonl), { force: true, maxRetries: 5 }).catch(() => {});
  }
}

// The documents the wide switch (A0) goes through, [name, kind] in the order of the cycle: Markdown of 10 KB, 40 KB and 1 MB, two Gallery
// documents, two CSV, two JSONL, a plain page and an animated one.
const WIDE = [["m-10k.md", "markdown"], ["g1.html", "gallery"], ["c1.csv", "data"], ["j1.jsonl", "data"], ["w-anim.html", "web"], ["m-1mb.md", "markdown"], ["m-40k.md", "markdown"], ["g2.html", "gallery"], ["c2.csv", "data"], ["w1.html", "web"], ["j2.jsonl", "data"]];
async function makeWide() {
  const dir = folders.wide;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "m-10k.md"), markdownNote(1, 10 * 1024));
  await fs.writeFile(path.join(dir, "m-40k.md"), markdownNote(2, 40 * 1024));
  await fs.writeFile(path.join(dir, "m-1mb.md"), markdownOfBytes(MB));
  await fs.writeFile(path.join(dir, "g1.html"), galleryDocument(1, 40 * 1024));
  await fs.writeFile(path.join(dir, "g2.html"), galleryDocument(2, 40 * 1024));
  await writeCsv(path.join(dir, "c1.csv"), { rows: 300, columns: 8 });
  await writeCsv(path.join(dir, "c2.csv"), { rows: 300, columns: 40 });
  await writeJsonl(path.join(dir, "j1.jsonl"), { bytes: 150 * 1024 });
  await writeJsonl(path.join(dir, "j2.jsonl"), { bytes: 150 * 1024 });
  await fs.writeFile(path.join(dir, "w-anim.html"), animatedPage());
  await fs.writeFile(path.join(dir, "w1.html"), plainPage(1));
  for (const [name] of WIDE) sizeOf[name] = (await fs.stat(path.join(dir, name))).size;
}

// The processes the idle CPU is read of: the browser's by kind, and the server.
const processGroups = async () => {
  const list = await browserProcesses(browser);
  const by = (kind) => list.filter((each) => each.kind === kind).map((each) => each.pid);
  return { renderers: by("renderer"), gpu: by("gpu"), browser: by("browser"), utility: by("utility"), server: [server.pid] };
};

// ---------- the memory, read so that it can tell a slow climb (C2 `tab-warm`, 2026-12-15) ----------
// What A0 read and why it changed: A0 took the sum of the renderers on whatever document a round had just shown, every 10 rounds over
// 100, and gave the least-squares slope of the last 20. C3's check (2026-12-15) found three things wrong with that: the probe's own
// DevTools Network sessions held about 200 of the 474 MB (gone: openWorkbench); which document is shown moves the workbench's renderer
// by ±25 MB, more than the 0.1 MB a round looked for; and the timeline's buffers (resource 250, long animation frames 200, long tasks
// 200, layout shifts 150 entries, each pinning whole pages of the renderer's heap where it was made) fill at round 100 to 150, so the
// last 20 of 100 rounds climb in a browser with nothing wrong. Now: `--rounds 300`, every `--sample-every` (10) rounds the same light
// document opened first (the anchor, ANCHOR: not timed, not a round) and the memory read on it after 1.5 s and a garbage collection;
// the steady part is the second half of the rounds (150 to 300 of 300): its slope (MB a round, least squares, on the anchor's samples
// only) with SLOPE_LIMIT (0.05) as the line, its plateau (the median); the 1 MB Markdown read each time it is shown, apart, as the peak.
// `--dumps r1,r2` (default: the middle and the last round): at those samples a detailed dump of the workbench's renderer (DevTools'
// memory-infra, read by the browser's own session: no page domain enabled), what of its Oilpan heap is live and what pages are pinned
// only by the timeline's, the console's and the navigation's records (`pinnedByRecordsMB`; C3's check had 88 to 90 MB from round 150).
const ANCHOR = "c1.csv";
const PEAK = "m-1mb.md";
const SAMPLE_EVERY = Number(flag("--sample-every", 10));
const SLOPE_LIMIT = 0.05;
const DUMPS = flag("--dumps", null);
const dumpRounds = (rounds) => (DUMPS === null ? [Math.floor(rounds / 2), rounds] : String(DUMPS).split(",").filter(Boolean).map(Number));
const hexNumber = (value) => (typeof value === "string" ? parseInt(value, 16) : Number(value));
// The kinds of objects a page of the Oilpan heap holds that are only records: a page whose live objects are all of these goes when they do.
const RECORDS = { shift: /^(LayoutShift|DOMRectReadOnly)/, loaf: /^(PerformanceLongAnimationFrameTiming|PerformanceScriptTiming|blink::ScriptTimingInfo)/, longtask: /^(PerformanceLongTaskTiming|TaskAttributionTiming)/, resource: /^(PerformanceResourceTiming|PerformanceServerTiming|blink::ResourceTimingInfo)/, otherTiming: /^Performance/, console: /^(blink::ConsoleMessage|blink::SourceLocation)/, navigation: /^NavigationHistoryEntry/ };
const recordOf = (type) => Object.entries(RECORDS).find(([, pattern]) => pattern.test(type))?.[0] ?? "other";
async function memoryDump(pid) {
  const session = await browser.target().createCDPSession();
  const events = [];
  try {
    session.on("Tracing.dataCollected", ({ value }) => events.push(...value));
    const done = new Promise((resolve) => session.once("Tracing.tracingComplete", resolve));
    await session.send("Tracing.start", { traceConfig: { recordMode: "recordUntilFull", includedCategories: ["disabled-by-default-memory-infra", "__metadata"], excludedCategories: ["*"], memoryDumpConfig: { triggers: [] } }, transferMode: "ReportEvents" });
    await sleep(300);
    await session.send("Tracing.requestMemoryDump", { deterministic: true, levelOfDetail: "detailed" });
    await sleep(300);
    await session.send("Tracing.end");
    await Promise.race([done, sleep(30000)]);
  } finally {
    await session.detach().catch(() => {});
  }
  const per = {};
  for (const event of events) {
    if (event.ph !== "v" || !event.args?.dumps) continue;
    const one = (per[event.pid] ??= { alloc: {}, counts: {} });
    for (const [name, dump] of Object.entries(event.args.dumps.allocators ?? {})) {
      if (dump.attrs?.size) one.alloc[name] = hexNumber(dump.attrs.size.value);
      if (dump.attrs?.object_count) one.counts[name] = hexNumber(dump.attrs.object_count.value);
    }
  }
  const own = per[pid] ?? Object.values(per).sort((a, b) => (b.alloc.blink_gc ?? 0) - (a.alloc.blink_gc ?? 0))[0];
  if (!own) return { error: "no dump of the renderer" };
  const pages = {};
  let consoleMessages = 0;
  for (const [key, count] of Object.entries(own.counts)) {
    const match = /^blink_gc\/main\/heap\/(NormalPageSpace\d)\/pages\/(page_\d+)\/types\/(.*)$/.exec(key);
    if (!match || !count) continue;
    const type = match[3].replace(/ \(0x[0-9a-f]+\)$/, "");
    if (type === "blink::ConsoleMessage") consoleMessages += count;
    const group = recordOf(type);
    const page = (pages[`${match[1]}/${match[2]}`] ??= new Set());
    page.add(group);
  }
  const list = Object.values(pages);
  const pageMB = (n) => round((n * 128) / 1024, 1);
  return {
    pid: Number(pid), oilpanMB: round((own.alloc.blink_gc ?? 0) / MB, 1), liveMB: round((own.alloc["blink_gc/main/allocated_objects"] ?? 0) / MB, 1),
    pagesWithLiveMB: pageMB(list.length), pinnedByRecordsMB: pageMB(list.filter((groups) => [...groups].every((group) => group !== "other")).length),
    pinnedByConsoleMB: pageMB(list.filter((groups) => groups.size === 1 && groups.has("console")).length), consoleMessages,
  };
}
// One row of the memory: the workbench's renderer (the largest), all renderers, all of the browser's processes, the server; MB.
const memoryRow = (read) => ({
  round: read.round, on: read.on ?? null,
  workbenchRenderer: read.procs?.largestRenderer?.privateMB ?? read.procs?.largestRenderer?.workingSetMB ?? null,
  renderers: read.procs?.renderers?.privateMB ?? read.procs?.renderers?.workingSetMB ?? null, rendererProcesses: read.procs?.renderers?.n ?? null,
  allBrowserProcesses: read.procs?.all?.privateMB ?? read.procs?.all?.workingSetMB ?? null, serverMB: read.serverPrivateMB ?? read.serverRssMB ?? null, heapMB: read.heapMB,
  iframes: read.iframes, warmIframes: read.warmIframes, streams: read.streams, established: read.established,
  ...(read.dump ? { dump: read.dump } : {}),
});
// The steady part of `rows` (anchor samples): from the middle round to `rounds`, the slope of each and its plateau.
function steadyOf(rows, rounds) {
  const from = Math.floor(rounds / 2);
  const part = rows.filter((row) => typeof row.round === "number" && row.round >= from);
  const per = (key) => slope(part.map((row) => [row.round, row[key]]));
  const plateau = (key) => median(part.map((row) => row[key]).filter(Number.isFinite));
  const workbench = per("workbenchRenderer");
  return {
    fromRound: from, toRound: rounds, samples: part.length, on: ANCHOR,
    workbenchRendererMBPerRound: workbench, renderersMBPerRound: per("renderers"), allBrowserMBPerRound: per("allBrowserProcesses"), serverMBPerRound: per("serverMB"),
    plateauMB: { workbenchRenderer: plateau("workbenchRenderer"), renderers: plateau("renderers"), allBrowserProcesses: plateau("allBrowserProcesses"), server: plateau("serverMB") },
    limitMBPerRound: SLOPE_LIMIT, steady: workbench !== null && workbench < SLOPE_LIMIT,
  };
}
// A sample of the memory with `anchor` shown (opened by `bring`, not timed), 1.5 s after, the garbage collected; `dump`: and the detailed dump.
async function anchoredSample(workbench, round, bring, { dump = false } = {}) {
  await bring();
  await sleep(1500);
  const read = { round, on: ANCHOR, ...(await workbench.held({ processes: true })) };
  if (dump) read.dump = await memoryDump(read.procs?.largestRenderer?.pid).catch((error) => ({ error: String(error?.message ?? error) }));
  return memoryRow(read);
}

// `variant`: "base" is MF-0's twelve documents, "mix" the sixteen of MF-15 (a .txt, a .json, a .yaml and a log among them), "wide" A0's eleven (above).
// A0 added to all three: p50 and p95 of the click to the page shown, to its first screen and to its being usable (all, by kind), whether a
// blank frame came between (`flash`), the memory of all of the browser's processes at each sample, and the idle CPU with the first page
// shown (and, wide, with the animated page). The memory: wide reads it as C2 changed it (above: on the anchor, the steady part, the
// peak apart); base and mix as before, on whatever was shown, every 10 rounds and every 5 of the last 20, the slope of the last 20.
async function caseSwitch(variant = "base") {
  const wide = variant === "wide";
  const texts = variant === "mix";
  if (wide) await makeWide();
  const { registered, workbench } = await coldStart([wide ? "wide" : "mix"]);
  try {
    const folder = registered[wide ? "wide" : "mix"];
    const cycle = [];
    const texted = ["t1.txt", "t2.json", "t3.yaml", "t4.log"];
    if (wide) cycle.push(...WIDE);
    else for (let at = 1; at <= 4; at++) cycle.push([`m${at}.md`, "markdown"], [`c${at}.csv`, "data"], [`j${at}.jsonl`, "data"], ...(texts ? [[texted[at - 1], "text"]] : []));
    const bring = () => open(workbench, folder, ANCHOR, "data", { label: "(anchor)" });
    const dumps = wide ? dumpRounds(ROUNDS) : [];
    // The workbench alone, nothing opened yet: what the page holds before any document (the frames it has of its own).
    const empty = { round: "empty", ...(await workbench.held({ processes: true })) };
    const first = await open(workbench, folder, cycle[0][0], cycle[0][1], { flash: true });
    await sleep(2000);
    const samples = [empty];
    const rows = [memoryRow(empty)];
    const peaks = [];
    const take = async (at) => {
      if (wide) {
        const row = await anchoredSample(workbench, at, bring, { dump: dumps.includes(at) });
        rows.push(row);
        log("memory", at, JSON.stringify({ workbench: row.workbenchRenderer, renderers: row.renderers, all: row.allBrowserProcesses, server: row.serverMB, ...(row.dump ? { dump: row.dump } : {}) }));
      } else {
        const read = { round: at, ...(await workbench.held({ processes: true })) };
        samples.push(read);
        rows.push(memoryRow(read));
      }
    };
    await take(0);
    const opens = [{ ...first, name: cycle[0][0], kind: cycle[0][1] }];
    const workersNow = () => browser.targets().filter((target) => target.browserContext() === workbench.context && /worker/.test(target.type())).length;
    let peak = { iframes: empty.iframes, liveFrames: empty.liveFrames, streams: empty.streams, established: empty.established ?? 0, workers: empty.workers ?? 0 };
    // The document shown: a round whose document is the one shown (the anchor just opened for a sample) opens nothing and is not timed.
    let shownName = cycle[0][0];
    for (let at = 1; at <= ROUNDS; at++) {
      const [name, kind] = cycle[at % cycle.length];
      if (name !== shownName) {
        opens.push({ ...(await open(workbench, folder, name, kind, { flash: true })), name, kind });
        shownName = name;
      }
      // The things that must not pile up, read after each open without a garbage collection (the cheap ones).
      const live = await workbench.page.evaluate(() => document.querySelectorAll("iframe").length);
      peak = { iframes: Math.max(peak.iframes, live), liveFrames: Math.max(peak.liveFrames, workbench.page.frames().filter((frame) => !frame.isDetached()).length), streams: Math.max(peak.streams, (await workbench.streamsNow()).length), established: Math.max(peak.established, establishedTo(server.port) ?? 0), workers: Math.max(peak.workers, workersNow()) };
      if (wide && name === PEAK) {
        await sleep(1000);
        peaks.push(memoryRow({ round: at, on: name, ...(await workbench.held({ processes: true })) }));
      }
      if (wide ? at % SAMPLE_EVERY === 0 || at === ROUNDS : at !== ROUNDS && (at % 10 === 0 || (at >= ROUNDS - 20 && at % 5 === 0))) {
        await take(at);
        if (wide) shownName = ANCHOR;
      }
    }
    if (!wide) await take(ROUNDS);
    // Back at the first document and left alone: whether it comes down.
    await open(workbench, folder, cycle[0][0], cycle[0][1]);
    await sleep(4000);
    const back = { round: "back", ...(await workbench.held({ processes: true })) };
    await sleep(6000);
    const later = { round: "back+6s", ...(await workbench.held({ processes: true })) };
    const settled = SETTLE ? (await sleep(SETTLE * 1000), { round: `back+${6 + SETTLE}s`, ...(await workbench.held()) }) : null;
    // The idle CPU: the first page left alone IDLE seconds, and (wide) the animated page.
    const idle = IDLE ? { first: { name: cycle[0][0], ...(await idleCpu(processGroups, IDLE)) } } : null;
    if (IDLE && wide) {
      await open(workbench, folder, "w-anim.html", "web");
      await sleep(2000);
      idle.animated = { name: "w-anim.html", ...(await idleCpu(processGroups, IDLE)) };
    }
    // What the rounds say: the times (the first open is the cold one, left out), by kind, and the memory.
    const rest = opens.slice(1);
    const byKind = Object.fromEntries([...new Set(rest.map((each) => each.kind))].map((kind) => [kind, timesOf(rest.filter((each) => each.kind === kind))]));
    const byName = Object.fromEntries([...new Set(rest.map((each) => each.name))].map((name) => [name, timesOf(rest.filter((each) => each.name === name))]));
    // The first open is from an empty workbench (no page shown before it: blank by nature), left out; it is said by itself.
    const lastRows = rows.filter((row) => typeof row.round === "number" && row.round >= ROUNDS - 20);
    results[wide ? "switchwide" : texts ? "switchmix" : "switch"] = {
      rounds: ROUNDS, documents: cycle.map(([name]) => name), ...(wide ? {} : { samples }), back, later, ...(settled ? { settled } : {}), peakDuringRounds: peak, firstScreenMedianMs: median(opens.map((each) => each.firstScreen).filter(Number.isFinite)), reusedOpens: opens.filter((each) => each.reused).length,
      opens: opens.map((each, at) => ({ at, name: each.name, kind: each.kind, shown: each.shown, firstScreen: each.firstScreen, usable: each.usable, reused: each.reused, flash: each.flash ?? null })),
      latency: { cold: { name: cycle[0][0], shown: first.shown, firstScreen: first.firstScreen, usable: first.usable }, all: timesOf(rest), notReused: timesOf(rest.filter((each) => !each.reused)), byKind, byName },
      flash: flashOf(rest, first),
      memory: {
        of: empty.procs?.memory ?? null, rows, last20: { fromRound: Math.max(1, ROUNDS - 20), note: wide ? "on the anchor's samples (every --sample-every rounds); the steady part is what counts" : "on whatever was shown", workbenchRendererMBPerRound: slope(lastRows.map((row) => [row.round, row.workbenchRenderer])), rendererMBPerRound: slope(lastRows.map((row) => [row.round, row.renderers])), allBrowserMBPerRound: slope(lastRows.map((row) => [row.round, row.allBrowserProcesses])), serverMBPerRound: slope(lastRows.map((row) => [row.round, row.serverMB])) },
        ...(wide ? { anchor: ANCHOR, sampleEvery: SAMPLE_EVERY, steady: steadyOf(rows, ROUNDS), peaks: { name: PEAK, rows: peaks, workbenchRenderer: spread(peaks.map((row) => row.workbenchRenderer)), renderers: spread(peaks.map((row) => row.renderers)) } } : {}),
      },
      idleCpu: idle,
    };
  } finally {
    await workbench.close();
  }
}
// The times of `list` (opens): p50 and p95 of shown, first screen, usable.
const timesOf = (list) => ({ shown: spread(list.map((each) => each.shown)), firstScreen: spread(list.map((each) => each.firstScreen)), usable: spread(list.map((each) => each.usable)) });
// The blank frames of `list` (opens), the first one (from an empty workbench) said apart.
const flashOf = (list, first = null) => {
  const flashes = list.map((each) => each.flash).filter(Boolean);
  return { fromEmpty: first?.flash ?? null, opens: flashes.length, opensWithABlankFrame: flashes.filter((each) => each.blankFrames > 0).length, mostBlankFrames: Math.max(0, ...flashes.map((each) => each.blankFrames)), longestBlankMs: Math.max(0, ...flashes.map((each) => each.longestBlankMs)), note: "blank: no page shown, or the one shown with an empty body; not a pixel check" };
};

// ---------- C2 `tab-warm`: the tabs of a desktop window ----------
// The browser's page told it is the desktop app's window (openWorkbench's `desktop`), the same release and the same eleven documents of
// switchwide (makeWide). The workbench's tabs are the same kernel in a browser and in the app (state/tabs.ts, navigation.ts switchTab):
// only the shell's preload, which says "this is the desktop app", differs, and the page reads nothing else of it for the tabs; the
// renderer is Chromium in both. Measured in a headless Chrome rather than in Electron so that every number of this probe (the memory, the
// frames, the streams, the connections, the idle CPU) is read the same way, and repeatably (desktop/tests/tabs.mjs is the app's own test
// of the tabs; desktop/tests/cold-start.mjs times the app's start).
//   - opened: the first document by a plain click on its row, then each of `--tabs` (8, 2 to 8) by Ctrl+click (a new tab, TB3); after each,
//     with the tabs open so far: the frames, the event streams, the server's connections (do they grow with the tabs?);
//   - switched: `--tab-rounds` (120) clicks on the next tab in the strip (the order of the strip, round and round): the time from the
//     click to the page shown and usable, p50 and p95, by kind and by document, the blank frames, the frames, the streams and the
//     connections at their most; the memory as switchwide reads it (on the anchor's tab every `--sample-every` switches; the steady part
//     from the middle; the 1 MB Markdown apart);
//   - back and forth: `--pair-rounds` (40) switches between two tabs, for each of TAB_PAIRS (the 1 MB Markdown and a Gallery document; the
//     40 KB Markdown and the other Gallery document): Q24 of the plan asks whether these are bad enough for kept pages;
//   - idle: `--tab-idle` (30) seconds on a Gallery document's tab and on the 1 MB Markdown's (the other tabs in the background): the CPU
//     of the browser's and the server's processes.
const TAB_DOCS = [["m-1mb.md", "markdown"], ["g1.html", "gallery"], [ANCHOR, "data"], ["w1.html", "web"], ["m-40k.md", "markdown"], ["j1.jsonl", "data"], ["g2.html", "gallery"], ["m-10k.md", "markdown"]];
const TAB_PAIRS = [["m-1mb.md", "g1.html"], ["m-40k.md", "g2.html"]];
const TAB_COUNT = Math.max(2, Math.min(TAB_DOCS.length, Number(flag("--tabs", 8))));
const TAB_ROUNDS = Number(flag("--tab-rounds", 120));
const PAIR_ROUNDS = Number(flag("--pair-rounds", 40));
const TAB_IDLE = Number(flag("--tab-idle", 30));
async function caseTabs() {
  await makeWide();
  const { registered, workbench } = await coldStart(["wide"], { desktop: true });
  const kindOf = Object.fromEntries(TAB_DOCS);
  try {
    const folder = registered.wide;
    const docs = TAB_DOCS.slice(0, TAB_COUNT).map(([name]) => name);
    if (!docs.includes(ANCHOR)) docs.push(ANCHOR);
    const empty = { round: "empty", ...(await workbench.held({ processes: true })) };
    // What the window holds with `n` tabs open: the frames, the streams (and their addresses), the server's connections.
    const growth = [];
    const holding = async (n) => {
      await sleep(1500);
      const read = await workbench.held();
      const tabs = await workbench.page.evaluate(() => document.querySelectorAll(".doc-tab").length);
      growth.push({ tabs: n, stripTabs: tabs, iframes: read.iframes, warmIframes: read.warmIframes, liveFrames: read.liveFrames, streams: read.streams, streamUrls: read.streamUrls, established: read.established });
    };
    const opened = [];
    opened.push({ ...(await open(workbench, folder, docs[0], kindOf[docs[0]], { label: "(first tab)" })), name: docs[0] });
    await holding(1);
    for (let at = 1; at < docs.length; at++) {
      opened.push({ ...(await open(workbench, folder, docs[at], kindOf[docs[at]], { how: "newTab", label: "(new tab)" })), name: docs[at] });
      await holding(at + 1);
    }
    const strip = await workbench.page.evaluate(() => [...document.querySelectorAll(".doc-tab")].map((each) => each.dataset.key));
    if (strip.length !== docs.length) throw new Error(`the strip has ${strip.length} tabs, ${docs.length} opened: ${JSON.stringify(strip)}`);
    const bring = () => open(workbench, folder, ANCHOR, "data", { how: "tab", label: "(anchor)" });
    const dumps = dumpRounds(TAB_ROUNDS);
    const rows = [memoryRow(empty), await anchoredSample(workbench, 0, bring)];
    const peaks = [];
    const switches = [];
    let peak = { iframes: 0, warmIframes: 0, liveFrames: 0, streams: 0, established: 0 };
    const note = async () => {
      const [live, kept] = await workbench.page.evaluate(() => [document.querySelectorAll("iframe").length, document.querySelectorAll("iframe[data-warm]").length]);
      peak = { iframes: Math.max(peak.iframes, live), warmIframes: Math.max(peak.warmIframes, kept), liveFrames: Math.max(peak.liveFrames, workbench.page.frames().filter((frame) => !frame.isDetached()).length), streams: Math.max(peak.streams, (await workbench.streamsNow()).length), established: Math.max(peak.established, establishedTo(server.port) ?? 0) };
    };
    // Round and round the strip: each switch to the tab after the one shown.
    let shown = ANCHOR;
    for (let at = 1; at <= TAB_ROUNDS; at++) {
      const name = docs[(docs.indexOf(shown) + 1) % docs.length];
      switches.push({ ...(await open(workbench, folder, name, kindOf[name], { how: "tab", flash: true })), name, kind: kindOf[name] });
      shown = name;
      await note();
      if (name === PEAK) {
        await sleep(1000);
        peaks.push(memoryRow({ round: at, on: name, ...(await workbench.held({ processes: true })) }));
      }
      if (at % SAMPLE_EVERY === 0 || at === TAB_ROUNDS) {
        const row = await anchoredSample(workbench, at, bring, { dump: dumps.includes(at) });
        rows.push(row);
        shown = ANCHOR;
        log("memory", at, JSON.stringify({ workbench: row.workbenchRenderer, renderers: row.renderers, all: row.allBrowserProcesses, server: row.serverMB, iframes: row.iframes, streams: row.streams, ...(row.dump ? { dump: row.dump } : {}) }));
      }
    }
    // Back and forth between two tabs.
    const pairs = {};
    for (const [one, other] of TAB_PAIRS) {
      if (!docs.includes(one) || !docs.includes(other)) continue;
      const list = [];
      if (shown !== one) await open(workbench, folder, one, kindOf[one], { how: "tab", label: "(pair start)" });
      for (let at = 0; at < PAIR_ROUNDS; at++) {
        const name = at % 2 === 0 ? other : one;
        list.push({ ...(await open(workbench, folder, name, kindOf[name], { how: "tab", flash: true, label: "(pair)" })), name, kind: kindOf[name] });
        await note();
      }
      shown = list.at(-1)?.name ?? one;
      pairs[`${one} ↔ ${other}`] = { switches: list.length, all: timesOf(list), byName: Object.fromEntries([one, other].map((name) => [name, timesOf(list.filter((each) => each.name === name))])), flash: flashOf(list), reused: list.filter((each) => each.reused).length };
    }
    // Left alone on a tab: the idle CPU with the other tabs in the background (the 1 MB Markdown first, then a Gallery document with it
    // left behind: kept in the background where pages are kept).
    const idle = {};
    if (TAB_IDLE) {
      for (const name of [PEAK, "g1.html"]) {
        if (!docs.includes(name)) continue;
        if (shown !== name) await open(workbench, folder, name, kindOf[name], { how: "tab", label: "(idle)" });
        shown = name;
        await sleep(2000);
        const read = await workbench.held({ processes: true });
        const memory = memoryRow(read);
        idle[name] = {
          iframes: read.iframes, warmIframes: read.warmIframes, streams: read.streams, established: read.established,
          // what the window holds with that tab shown and the others behind it (a page kept among them: its memory too)
          memory: { workbenchRenderer: memory.workbenchRenderer, renderers: memory.renderers, allBrowserProcesses: memory.allBrowserProcesses, serverMB: memory.serverMB },
          ...(await idleCpu(processGroups, TAB_IDLE)),
        };
      }
    }
    const settled = await workbench.held({ processes: true });
    const byKind = Object.fromEntries([...new Set(switches.map((each) => each.kind))].map((kind) => [kind, timesOf(switches.filter((each) => each.kind === kind))]));
    const byName = Object.fromEntries([...new Set(switches.map((each) => each.name))].map((name) => [name, timesOf(switches.filter((each) => each.name === name))]));
    results.tabs = {
      tabs: docs.length, documents: docs, rounds: TAB_ROUNDS, pairRounds: PAIR_ROUNDS, way: "a headless Chrome told it is the desktop app's window (window.galleryDesktop), the release's server; tabs opened by Ctrl+click on the sidebar's rows, switched by clicks on the strip",
      opened: opened.map((each) => ({ name: each.name, shown: each.shown, usable: each.usable, reused: each.reused })), growth,
      switches: { n: switches.length, reused: switches.filter((each) => each.reused).length, all: timesOf(switches), byKind, byName, flash: flashOf(switches) },
      pairs, peakDuringRounds: peak,
      settled: { iframes: settled.iframes, warmIframes: settled.warmIframes, liveFrames: settled.liveFrames, streams: settled.streams, streamUrls: settled.streamUrls, established: settled.established },
      memory: { of: empty.procs?.memory ?? null, rows, anchor: ANCHOR, sampleEvery: SAMPLE_EVERY, steady: steadyOf(rows, TAB_ROUNDS), peaks: { name: PEAK, rows: peaks, workbenchRenderer: spread(peaks.map((row) => row.workbenchRenderer)), renderers: spread(peaks.map((row) => row.renderers)) } },
      idleCpu: idle,
    };
  } finally {
    await workbench.close();
  }
}


// ---------- SV9 `split-measure-docs`: the split window (the plan for the split view, 1.3 "量") ----------
// A window of two panes, each a Markdown of 1 MB, against the same window with one: what the second pane costs. The browser is told it is
// the desktop app's window as `tabs` does it (openWorkbench's `desktop`), the second pane opened as a reader opens it, by Alt+click on a
// row of the sidebar (OpenIntent 'side'), one side closed by the divider's menu (关闭右侧), every key typed with the real keyboard after a
// real click into the page. Three Markdowns of 1 MB (`split-a.md`, `split-b.md`, `split-c.md`: the same generator, a title each):
//   1  one pane, a.md opened cold (the first screen and when it can be worked in), its memory (settled: 2 s after, the garbage collected;
//      peak: the most of the reads taken as it opened and after the typing, no collection), 100 keys typed at 40 ms (`--split-keys`);
//   2  b.md opened to the side (Alt+click): the second pane's first screen and usable, the memory the same two ways, the connections and
//      streams; 100 keys in the left pane (not the focus pane: the click is the one that moves the focus), 100 in the right, and 100
//      in turns of 10 (a click on the other pane between, both saves on their way: the two panes' pages written at once); each key's time
//      to the frame after it (keydown to the frame callback and the task after it: the main thread's share, no presentation feedback),
//      p50 and p95, and the Event Timing of the keys it tells; whether every typed letter is in its file and how long after the last key;
//   3  the right side closed: the memory at once, 10 s and 30 s after (what falls back; against the one pane's right after it opened, and
//      against the one pane's after the same typing, as the closed pane's page has typed text in it), the frames, the streams;
//   4  c.md opened alone (one pane, a document of the same size never opened before, as b.md was): the first screen to compare the
//      second pane's with ("the connection limit" of the plan's risks: two pages and their streams under one host's six); the one pane typed in
//      once more before it (`singleAgain`: the first run of a page just opened is the slowest, so the split's runs are read against this one too).
// The plan's limits (1.3): the split's peak at most 2 × the single pane's, plus 15%; one side closed, 10 s after, at most 1.2 × the single
// pane's. Said for each of the workbench's renderer, all renderers, every browser process, and every browser process with the server;
// the verdict is on every browser process (the window), the others beside it. The machine's busy share (CPU, over each typing run) and
// its free memory are in every run: the other work on it moves the times, and the times are said as the load found them.
const SPLIT_KEYS = Number(flag("--split-keys", 100));
const SPLIT_ORDER = flag("--split-order", "lr"); // the left pane typed in first (lr) or the right (rl): the second run of the two is a little slower on a server that has just saved the first
const SPLIT_FILES = { "split-a.md": "分屏甲", "split-b.md": "分屏乙", "split-c.md": "分屏丙" };
const SPLIT_LIMITS = { peakOverSingle: 2 * 1.15, peakOverSingleStrict: 2 + 0.15, closedOverSingle: 1.2 };
async function makeSplit() {
  const text = markdownOfBytes(MB);
  for (const [name, title] of Object.entries(SPLIT_FILES)) {
    await fs.writeFile(path.join(folders.split, name), text.replace(/^# .*/, `# ${title}`));
    sizeOf[name] = (await fs.stat(path.join(folders.split, name))).size;
  }
}
// The page's keys: Event Timing of the keys it tells and each key's time to the frame after it, kept in the page (once; reset before a run).
const KEYS_IN = () => {
  if (window.__splitKeys) return;
  const kept = (window.__splitKeys = { since: performance.now(), events: [], keys: [] });
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.startTime >= kept.since && /^(keydown|keypress|keyup|beforeinput|input)$/.test(entry.name) && entry.interactionId) {
          kept.events.push([entry.interactionId, entry.duration]);
        }
      }
    }).observe({ type: "event", durationThreshold: 16 });
  } catch {}
  addEventListener("keydown", (event) => {
    const began = event.timeStamp;
    // Keep keydown order even if a message runs late. A callback from a previous run writes only to that run.
    const key = { toRaf: null, after: null };
    kept.keys.push(key);
    requestAnimationFrame(() => {
      key.toRaf = performance.now() - began;
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        key.after = performance.now() - began;
        channel.port1.close();
        channel.port2.close();
      };
      channel.port2.postMessage(0);
    });
  }, true);
};
const keysReset = (frame) => frame.evaluate(() => Object.assign(window.__splitKeys, { since: performance.now(), events: [], keys: [] }));
const keysRead = (frame) => frame.evaluate(() => window.__splitKeys).catch(() => null);
// The busy share of the processor and the free memory over an interval: `const meter = busyMeter(); … meter()`.
function busyMeter() {
  const read = () => os.cpus().reduce((sum, cpu) => ({ idle: sum.idle + cpu.times.idle, total: sum.total + Object.values(cpu.times).reduce((a, b) => a + b, 0) }), { idle: 0, total: 0 });
  const first = read();
  const free = [os.freemem()];
  const timer = setInterval(() => free.push(os.freemem()), 1000);
  return () => {
    clearInterval(timer);
    const second = read();
    return { cpuBusyPercent: round((1 - (second.idle - first.idle) / (second.total - first.total)) * 100, 0), freeMemoryGBLeast: round(Math.min(...free, os.freemem()) / 2 ** 30, 1) };
  };
}
// A real click at the end of the first paragraph of the page in slot `pane`, where the caret is then (a click is what moves the focus to that pane;
// no key is pressed here, so that every keydown the page sees is a typed letter).
async function pressAtEndOf(workbench, pane) {
  const at = await workbench.page.evaluate((pane) => {
    const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const node = frame?.contentDocument?.querySelector("main p");
    if (!frame || !node) return null;
    const outer = frame.getBoundingClientRect();
    const range = frame.contentDocument.createRange();
    range.selectNodeContents(node);
    const last = [...range.getClientRects()].at(-1);
    // A click 2 px inside a narrow final i or j puts the caret BEFORE it. The
    // next burst would then split the previous one even though every key saved.
    return last ? { x: outer.left + last.right + 1, y: outer.top + last.top + last.height / 2 } : null;
  }, pane);
  if (!at) throw new Error(`no paragraph to press at in pane ${pane}`);
  await workbench.page.mouse.click(at.x, at.y);
  await sleep(400);
  const atEnd = await workbench.page.evaluate((slot) => {
    const frame = document.querySelector(`.report-view[data-pane="${slot}"] > iframe.report-frame:not([data-pending])`);
    const p = frame?.contentDocument?.querySelector("main p");
    const selection = frame?.contentWindow?.getSelection();
    if (document.activeElement !== frame || !selection?.isCollapsed || !selection.rangeCount || !p?.contains(selection.focusNode)) return false;
    const tail = selection.getRangeAt(0).cloneRange();
    tail.setEnd(p, p.childNodes.length);
    return tail.toString() === "";
  }, pane);
  if (!atEnd) throw new Error(`click missed the end of the first paragraph in pane ${pane}`);
}
const splitFrame = (workbench, folder, name) => frameOf(workbench, folder, name);
// The slots shown now: [{ pane, left, width, file id }], by their place on the screen.
const splitPanesNow = (workbench) => workbench.page.evaluate(() => [...document.querySelectorAll(".report-panes > .report-pane")].map((node) => {
  const box = node.getBoundingClientRect();
  const shown = node.querySelector(":scope > .report-view > iframe.report-frame:not([data-pending])");
  return { pane: node.dataset.pane, left: Math.round(box.left), width: Math.round(box.width), page: /\/generated\/([^/?#]+)\.html/.exec(shown?.getAttribute("src") ?? "")?.[1] ?? null };
}).sort((a, b) => a.left - b.left));
// The least, the median and the 95th of the keys' times to the frame (every key) and of the Event Timing's (the ones of 16 ms and more).
function keyTimes(reads) {
  const keys = reads.flatMap((read) => read.keys);
  const complete = keys.filter((key) => Number.isFinite(key.after));
  // Interaction ids belong to one document. A real click precedes every burst and must not enter the keyboard distribution.
  const durations = reads.flatMap((read) => {
    const byInteraction = new Map();
    for (const [id, duration] of read.events) byInteraction.set(id, Math.max(byInteraction.get(id) ?? 0, duration));
    return [...byInteraction.values()];
  }).sort((a, b) => a - b);
  return {
    keydowns: keys.length,
    keyToFrame: splitSpread(complete.map((key) => key.after)),
    keyToRaf: splitSpread(complete.map((key) => key.toRaf)),
    rafToMessage: splitSpread(complete.map((key) => key.after - key.toRaf)),
    eventTiming: { reported: durations.length, p50: round(percentile(durations, 0.5), 1), p95: round(percentile(durations, 0.95), 1), max: round(durations.at(-1) ?? null, 1) },
  };
}
function splitSpread(list) {
  const sorted = [...list].sort((a, b) => a - b);
  return { n: sorted.length, p50: round(percentile(sorted, 0.5), 1), p95: round(percentile(sorted, 0.95), 1), max: round(sorted.at(-1) ?? null, 1), over50: sorted.filter((value) => value > 50).length, over100: sorted.filter((value) => value > 100).length };
}
// Reserve z for the start and y for the end of a base-24 run id. No 10-key burst can occur inside a previous 100-key run.
// For tiny --split-keys smoke runs (1 or 2), the four single-pane ids alone suffice. Check the increment on disk in all cases.
function lettersOf(run, count) {
  const id = [...run.toString(24)].map((digit) => String.fromCharCode(97 + parseInt(digit, 24))).join("");
  const tag = count < 3 ? id : `z${id}y`;
  return tag + Array.from({ length: count - tag.length }, (_, at) => String.fromCharCode(97 + ((at + run * 7) % 25))).join("");
}
function occurrences(text, letters) {
  let n = 0;
  for (let at = text.indexOf(letters); at !== -1; at = text.indexOf(letters, at + 1)) n++;
  return n;
}
// `bursts`: [{ pane (slot), name, letters }] typed one after another, a click at the end of the pane's first paragraph before each; then the files are read until every one
// holds its pane's letters. { keys, typedMs, saved: [{ name, ok, ms }], load, ...keyTimes }.
async function typeBursts(workbench, folder, bursts, label) {
  const names = [...new Set(bursts.map((each) => each.name))];
  const expected = new Map();
  const exact = new Map();
  for (const name of names) {
    const before = await textOf(path.join(folders.split, name));
    // makeSplit writes an H1, a blank line and the plain first paragraph.
    const end = before.indexOf("\n", before.indexOf("\n\n") + 2);
    if (end < 0) throw new Error(`no first paragraph in ${name}`);
    const added = bursts.filter(each => each.name === name).map(each => each.letters).join("");
    exact.set(name, before.slice(0, end) + added + before.slice(end));
    expected.set(name, bursts.map((each) => ({ letters: each.letters, count: occurrences(before, each.letters) + Number(each.name === name) })));
    const frame = splitFrame(workbench, folder, name);
    if (!frame) throw new Error(`no frame for ${name}`);
    await frame.evaluate(KEYS_IN);
    await keysReset(frame);
  }
  phase(`typing ${label}`);
  const meter = busyMeter();
  const began = Date.now();
  for (const burst of bursts) {
    await pressAtEndOf(workbench, burst.pane);
    await workbench.page.keyboard.type(burst.letters, { delay: 40 });
  }
  const typedMs = Date.now() - began;
  const last = Date.now();
  const load = meter();
  phase(`waiting for saves ${label}`);
  await sleep(300);
  // Poll both files from the same last key. Each burst must appear exactly once more in its own file and never leak to the other.
  const saved = names.map((name) => ({ name, ok: false, ms: null }));
  while (Date.now() - last < 40000) {
    await Promise.all(saved.map(async (entry) => {
      const name = entry.name;
      const now = await textOf(path.join(folders.split, name)).catch(() => null);
      entry.ok = now === exact.get(name) && expected.get(name).every(({ letters, count }) => occurrences(now, letters) === count);
      entry.ms = entry.ok ? (entry.ms ?? Date.now() - last) : null;
    }));
    if (saved.every((entry) => entry.ok)) break;
    await sleep(100);
  }
  phase(`after typing ${label}`);
  const reads = [];
  for (const name of names) {
    const frame = splitFrame(workbench, folder, name);
    const read = frame && await keysRead(frame);
    reads.push(read || { events: [], keys: [] });
  }
  // In turns (a pane typed in more than once): the first key after each click apart from the others (each key of a pane's run is one entry of its page's list, a burst after another).
  const turned = names.length > 0 && bursts.length > names.length;
  const firsts = [];
  const rest = [];
  if (turned) {
    names.forEach((name, at) => {
      const length = bursts.find((each) => each.name === name).letters.length;
      reads[at].keys.forEach(({ after }, index) => {
        if (Number.isFinite(after)) (index % length === 0 ? firsts : rest).push(after);
      });
    });
  }
  const complete = names.every((name, at) => {
    const expectedKeys = bursts.filter((each) => each.name === name).reduce((sum, each) => sum + each.letters.length, 0);
    return reads[at].keys.length === expectedKeys && reads[at].keys.every((key) => Number.isFinite(key.after));
  });
  return { keys: bursts.reduce((sum, each) => sum + each.letters.length, 0), typedMs, saved, load, complete, ...keyTimes(reads), ...(turned ? { afterAClick: splitSpread(firsts), otherKeys: splitSpread(rest) } : {}) };
}
// One raw read of the browser's memory (no collection), as MB: the workbench's renderer, all renderers, every process of the browser.
async function rawMemory() {
  const m = await browserMemory(browser);
  const mb = (row) => row?.privateMB ?? row?.workingSetMB ?? null;
  return { workbenchRenderer: mb(m.largestRenderer), renderers: mb(m.renderers), all: mb(m.all), memory: m.memory };
}
// Reads taken every 0.5 s (plus the time a read takes) until stopped: for the peak while a document opens.
function memoryWatch() {
  const rows = [];
  let on = true;
  const loop = (async () => {
    while (on) {
      const read = await rawMemory().catch(() => null);
      rows.push(read && { ...read, established: establishedTo(server.port) });
      await sleep(500);
    }
  })();
  return { rows, async stop() { on = false; await loop; return rows.filter(Boolean); } };
}
const mostOf = (rows, key) => { const values = rows.map((row) => row[key]).filter(Number.isFinite); return values.length ? Math.max(...values) : null; };
// What the window holds, settled: `held` collects the garbage first. { workbenchRenderer, renderers, all, server, allAndServer, frames, streams, established }.
async function settledMemory(workbench) {
  const read = await workbench.held({ processes: true });
  const row = memoryRow(read);
  return {
    workbenchRenderer: row.workbenchRenderer, renderers: row.renderers, all: row.allBrowserProcesses, server: row.serverMB,
    allAndServer: Number.isFinite(row.allBrowserProcesses) && Number.isFinite(row.serverMB) ? round(row.allBrowserProcesses + row.serverMB, 1) : null,
    iframes: read.iframes, warmIframes: read.warmIframes, streams: read.streams, established: read.established, heapMB: read.heapMB,
    nodes: read.nodes, listeners: read.listeners, serverThreads: read.serverThreads,
  };
}
const peakOf = (rows, after) => {
  const all = [...rows, ...after.filter(Boolean)];
  const part = (list) => ({ workbenchRenderer: mostOf(list, "workbenchRenderer"), renderers: mostOf(list, "renderers"), all: mostOf(list, "all") });
  return { ...part(all), establishedMost: mostOf(all, "established"), reads: all.length, whileOpening: { ...part(rows), reads: rows.length }, afterTyping: after.filter(Boolean)[0] ?? null };
};
// Keep the quotient unrounded through the verdict. For example, 1.204 exceeds the 1.20 limit.
const ratios = (more, base, keys = ["workbenchRenderer", "renderers", "all", "allAndServer"]) => Object.fromEntries(keys.map((key) => [key, Number.isFinite(more[key]) && Number.isFinite(base[key]) && base[key] ? more[key] / base[key] : null]));
async function caseSplit() {
  if (!Number.isSafeInteger(SPLIT_KEYS) || SPLIT_KEYS < 1) throw new Error("--split-keys must be a positive integer");
  await makeSplit();
  const { registered, workbench } = await coldStart(["split"], { desktop: true });
  try {
    const folder = registered.split;
    const out = { way: "a headless Chrome told it is the desktop app's window (window.galleryDesktop), the second pane opened by Alt+click on a row, a side closed by the divider's menu, keys typed with the real keyboard after a real click; the release's server (--release) or Vite's", files: Object.fromEntries(Object.keys(SPLIT_FILES).map((name) => [name, sizeOf[name]])), keys: SPLIT_KEYS, limits: SPLIT_LIMITS, load: { before: await machine() } };
    const empty = await settledMemory(workbench);
    // 1: one pane
    const watchA = memoryWatch();
    const firstOpen = await open(workbench, folder, "split-a.md", "markdown", { label: "(one pane, cold)", timeout: 240000 });
    const openRowsA = await watchA.stop();
    await sleep(2000);
    const singleSettled = await settledMemory(workbench);
    if ((await splitPanesNow(workbench)).length !== 1) throw new Error("one pane expected");
    const singleTyping = await typeBursts(workbench, folder, [{ pane: "a", name: "split-a.md", letters: lettersOf(0, SPLIT_KEYS) }], "one pane");
    const singleAfterTyping = await rawMemory().catch(() => null);
    const singleSettledAfter = await settledMemory(workbench);
    out.single = { open: openOf(firstOpen), memory: { empty, settled: singleSettled, settledAfterTyping: singleSettledAfter, peak: peakOf(openRowsA, [singleAfterTyping]) }, typing: singleTyping };
    // 2: two panes
    const watchB = memoryWatch();
    const secondOpen = await open(workbench, folder, "split-b.md", "markdown", { how: "side", label: "(second pane, cold, to the side)", timeout: 240000 });
    const openRowsB = await watchB.stop();
    const sides = await splitPanesNow(workbench);
    if (sides.length !== 2 || !sides.every((each) => each.page)) throw new Error(`two panes expected, got ${JSON.stringify(sides)}`);
    await sleep(2000);
    const splitSettled = await settledMemory(workbench);
    const [leftId, rightId] = sides.map((each) => each.page);
    if (leftId !== folder.files["split-a.md"] || rightId !== folder.files["split-b.md"]) throw new Error(`a.md on the left and b.md on the right expected, got ${JSON.stringify(sides)}`);
    const inLeft = () => typeBursts(workbench, folder, [{ pane: "a", name: "split-a.md", letters: lettersOf(1, SPLIT_KEYS) }], "split, the left pane (not the focus when it began)");
    const inRight = () => typeBursts(workbench, folder, [{ pane: "b", name: "split-b.md", letters: lettersOf(2, SPLIT_KEYS) }], "split, the right pane");
    let left;
    let right;
    if (SPLIT_ORDER === "rl") {
      right = await inRight();
      left = await inLeft();
    } else {
      left = await inLeft();
      right = await inRight();
    }
    const turns = [];
    const per = 10;
    for (let at = 0; at * per < SPLIT_KEYS; at++) {
      const leftTurn = at % 2 === 0;
      turns.push({ pane: leftTurn ? "a" : "b", name: leftTurn ? "split-a.md" : "split-b.md", letters: lettersOf(4 + at, per) });
    }
    const both = await typeBursts(workbench, folder, turns, `split, in turns of ${per} keys`);
    const splitAfterTyping = await rawMemory().catch(() => null);
    const splitSettledAfter = await settledMemory(workbench);
    out.split = { order: SPLIT_ORDER, second: openOf(secondOpen), panes: sides, memory: { settled: splitSettled, settledAfterTyping: splitSettledAfter, peak: peakOf(openRowsB, [splitAfterTyping]) }, typing: { left, right, inTurns: both } };
    // 3: one side closed (the divider's menu)
    const closing = await workbench.page.evaluate(() => {
      const divider = document.querySelector(".split-divider")?.getBoundingClientRect();
      return divider ? { x: divider.left + divider.width / 2, y: divider.top + divider.height / 2 } : null;
    });
    if (!closing) throw new Error("no divider");
    await workbench.page.mouse.click(closing.x, closing.y, { button: "right" });
    await sleep(400);
    const picked = await workbench.page.evaluate(() => {
      const item = [...document.querySelectorAll(".menu .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "关闭右侧");
      item?.click();
      return Boolean(item);
    });
    if (!picked) throw new Error("no 关闭右侧 in the divider's menu");
    const closedAt = Date.now();
    for (let tries = 0; tries < 100 && (await splitPanesNow(workbench)).length !== 1; tries++) await sleep(100);
    const oneLeft = (await splitPanesNow(workbench)).length === 1;
    const sinceClose = () => Date.now() - closedAt;
    const closed0 = { startedMs: sinceClose(), ...(await rawMemory().catch(() => null)), ...(await workbench.held().then((read) => ({ iframes: read.iframes, streams: read.streams, established: read.established }))), finishedMs: sinceClose() };
    const readAfterClose = async () => ({ startedMs: sinceClose(), ...(await settledMemory(workbench)), finishedMs: sinceClose() });
    await sleep(Math.max(0, 10000 - (Date.now() - closedAt)));
    const closed10 = await readAfterClose();
    await sleep(20000);
    const closed30 = await readAfterClose();
    out.closed = { onePaneLeft: oneLeft, atOnce: closed0, tenSecondsAfter: closed10, thirtySecondsAfter: closed30 };
    if (process.argv.includes("--split-idle")) {
      out.closed.idle = [];
      for (const seconds of [65, 310]) {
        await sleep(Math.max(0, seconds * 1000 - (Date.now() - closedAt)));
        out.closed.idle.push({ seconds, ...(await readAfterClose()) });
      }
    }
    // the one pane again, typed in once more (the first run of a page just opened is slower than the ones after it: the split's runs are of a page that has been typed in)
    out.singleAgain = { typing: await typeBursts(workbench, folder, [{ pane: "a", name: "split-a.md", letters: lettersOf(3, SPLIT_KEYS) }], "one pane again, after the side is closed") };
    // 4: c.md alone, as b.md was opened (never opened before)
    const aloneOpen = await open(workbench, folder, "split-c.md", "markdown", { label: "(one pane, cold, a document never opened)", timeout: 240000 });
    out.alone = { open: openOf(aloneOpen) };
    out.ratios = {
      peakOverSingle: ratios(out.split.memory.peak, out.single.memory.peak, ["workbenchRenderer", "renderers", "all"]),
      settledOverSingle: ratios(splitSettled, singleSettled),
      closedTenSecondsOverSingle: ratios(closed10, singleSettled),
      closedTenSecondsOverSingleAfterTyping: ratios(closed10, singleSettledAfter),
      closedThirtySecondsOverSingle: ratios(closed30, singleSettled),
    };
    const peakAll = out.ratios.peakOverSingle.all;
    const closedAll = out.ratios.closedTenSecondsOverSingle.all;
    const typing = [singleTyping, left, right, both, out.singleAgain.typing];
    out.verdict = {
      saved: { ok: typing.every((run) => run.saved.every((file) => file.ok)) },
      keysRecorded: { ok: typing.every((run) => run.complete) },
      peakAllBrowserProcesses: { ratio: peakAll, limit: SPLIT_LIMITS.peakOverSingleStrict, ok: peakAll !== null && peakAll <= SPLIT_LIMITS.peakOverSingleStrict },
      peakWorkbenchRenderer: { ratio: out.ratios.peakOverSingle.workbenchRenderer, limit: SPLIT_LIMITS.peakOverSingleStrict, ok: out.ratios.peakOverSingle.workbenchRenderer !== null && out.ratios.peakOverSingle.workbenchRenderer <= SPLIT_LIMITS.peakOverSingleStrict },
      closedAllBrowserProcesses: { ratio: closedAll, limit: SPLIT_LIMITS.closedOverSingle, ok: closedAll !== null && closedAll <= SPLIT_LIMITS.closedOverSingle },
      closedWorkbenchRenderer: { ratio: out.ratios.closedTenSecondsOverSingle.workbenchRenderer, limit: SPLIT_LIMITS.closedOverSingle, ok: out.ratios.closedTenSecondsOverSingle.workbenchRenderer !== null && out.ratios.closedTenSecondsOverSingle.workbenchRenderer <= SPLIT_LIMITS.closedOverSingle },
      closedAllBrowserProcessesAgainstSingleAfterTyping: { ratio: out.ratios.closedTenSecondsOverSingleAfterTyping.all, limit: SPLIT_LIMITS.closedOverSingle, ok: out.ratios.closedTenSecondsOverSingleAfterTyping.all !== null && out.ratios.closedTenSecondsOverSingleAfterTyping.all <= SPLIT_LIMITS.closedOverSingle },
      closedWorkbenchRendererAgainstSingleAfterTyping: { ratio: out.ratios.closedTenSecondsOverSingleAfterTyping.workbenchRenderer, limit: SPLIT_LIMITS.closedOverSingle, ok: out.ratios.closedTenSecondsOverSingleAfterTyping.workbenchRenderer !== null && out.ratios.closedTenSecondsOverSingleAfterTyping.workbenchRenderer <= SPLIT_LIMITS.closedOverSingle },
      note: "the limit of the peak is 2 + 0.15 of the one pane's (the stricter reading; 2 × 1.15 = 2.3 is the looser, in limits.peakOverSingle)",
    };
    out.load.after = await machine();
    results.split = out;
  } finally {
    await workbench.close();
  }
}
// The marks of an open the report keeps.
const openOf = (marks) => ({ shown: marks.shown, firstScreen: marks.firstScreen, usable: marks.usable, ttfbAt: marks.ttfbAt ?? null, serverMs: marks.serverMs ?? null, pageNodes: marks.pageNodes ?? null, htmlBytes: marks.htmlBytes ?? null, pageBusyMs: marks.pageBusyMs, timedOut: marks.timedOut ?? false });


// ---------- MF-15's cases: texts of every size ----------
// The iframe of the document `name` of `folder` in the workbench's page (null when none).
const frameOf = (workbench, folder, name) => workbench.page.frames().find((each) => !each.isDetached() && each.url().includes(`/${folder.files[name]}.html`)) ?? null;

// The viewport the keys were typed in (the workbench's, its device scale) and where the caret was in it (CSS pixels of the workbench's
// page, the iframe's place added): a key's latency differs with them (Astra's report b, "为什么同一个键会量出一秒多").
async function viewAndCaret(workbench, frame) {
  const viewport = await workbench.page.evaluate(() => ({ inner: [innerWidth, innerHeight], outer: [outerWidth, outerHeight], scale: devicePixelRatio })).catch(() => null);
  const caret = await frame.evaluate(() => {
    const box = document.querySelector(".cm-cursor-primary, .cm-cursor")?.getBoundingClientRect();
    const at = frameElement?.getBoundingClientRect();
    if (!box || !at) return null;
    const x = Math.round(at.left + box.left);
    const y = Math.round(at.top + box.top);
    return { x, y, inView: y >= at.top && y + box.height <= at.bottom };
  }).catch(() => null);
  return { viewport: { ...viewport, emulated: Boolean(VIEWPORT) }, caret };
}

// A scroll down the whole of the document in `frame` (the window scrolls a text page): `steps` steps, each one frame; the gaps between
// the frames, and what is drawn at the end.
const scrollDown = (frame, steps = 80) => frame.evaluate(async (steps) => {
  const scroller = document.scrollingElement;
  const max = scroller.scrollHeight - scroller.clientHeight;
  const gaps = [];
  const began = performance.now();
  let last = began;
  for (let at = 1; at <= steps; at++) {
    scroller.scrollTop = (max * at) / steps;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const now = performance.now();
    gaps.push(now - last);
    last = now;
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  const one = (value) => Math.round(value * 10) / 10;
  return {
    scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight, steps, totalMs: Math.round(performance.now() - began), frameGapMedianMs: one(sorted[Math.floor(sorted.length / 2)]),
    frameGapMaxMs: one(sorted[sorted.length - 1]), framesOver50ms: gaps.filter((gap) => gap > 50).length, framesOver200ms: gaps.filter((gap) => gap > 200).length, lines: document.querySelectorAll(".cm-line, .dv-row").length, domNodes: document.getElementsByTagName("*").length,
  };
}, steps);

// Each of `names` (of the folder `folders.texts`, `files` written first) on a server of its own, opened cold and hot, then scrolled down.
async function caseTexts(key, files, names) {
  Object.assign(sizeOf, await makeTexts(folders.texts, { "small.txt": [writeText, { bytes: 1024 }], ...files }));
  const out = { sizes: Object.fromEntries(Object.keys(files).map((name) => [name, sizeOf[name]])), docs: {} };
  try {
    for (const name of names) {
      const { registered, workbench } = await coldStart(["texts"]);
      try {
        const folder = registered.texts;
        const run = await coldAndHot(workbench, registered, { folder, name }, "text", { folder, name: "small.txt", kind: "text" });
        await open(workbench, folder, "small.txt", "text", { label: "(before the scroll)" });
        await open(workbench, folder, name, "text", { label: "for the scroll" });
        phase(`scroll ${name}`);
        const frame = frameOf(workbench, folder, name);
        run.scroll = frame ? await scrollDown(frame) : null;
        run.page = frame ? await frame.evaluate(() => ({ lines: document.querySelectorAll(".cm-line, .dv-row").length, problem: document.querySelector(".tv-problem")?.textContent ?? null, note: document.querySelector("[data-tv-note] .tv-note-words")?.textContent ?? null, domNodes: document.getElementsByTagName("*").length })).catch(() => null) : null;
        run.fileBytes = sizeOf[name];
        out.docs[name] = run;
      } finally {
        await workbench.close();
      }
    }
  } finally {
    await stopServer();
    for (const name of ["small.txt", ...Object.keys(files)]) await fs.rm(path.join(folders.texts, name), { force: true, maxRetries: 5 }).catch(() => {});
  }
  results[key] = out;
}
const caseJson10 = () => caseTexts("json10", { "json-10mb.json": [writeJson, { bytes: 10 * MB }], "txt-10mb.txt": [writeText, { bytes: 10 * MB }] }, ["json-10mb.json", "txt-10mb.txt"]);
const caseLogline = () => caseTexts("logline", { "log-long-line-2mb.log": [writeLog, { bytes: 2 * MB, longLine: MB }] }, ["log-long-line-2mb.log"]);

// ---------- typing ----------
// A JSON of `bytes` bytes at least as an editor writes it: an array of records, each key a line, indented by two spaces (no line wraps).
async function writePretty(file, { bytes }) {
  const parts = [];
  let size = 4;
  for (let at = 0; size < bytes; at++) {
    const part = JSON.stringify(record(at), null, 2).split("\n").map((line) => `  ${line}`).join("\n");
    parts.push(part);
    size += Buffer.byteLength(part) + 2;
  }
  await fs.writeFile(file, `[\n${parts.join(",\n")}\n]\n`);
}
// Whether `now` is `before` with `typed` put in whole at one place.
function insertedAsOne(before, now, typed) {
  if (now.length !== before.length + typed.length) return false;
  let prefix = 0;
  while (prefix < before.length && before[prefix] === now[prefix]) prefix++;
  for (let at = Math.max(0, prefix - typed.length); at <= prefix; at++) if (before.slice(0, at) + typed + before.slice(at) === now) return true;
  return false;
}
// A file's text, read again when the server has it open (Windows: EBUSY, EPERM) a moment.
async function textOf(file) {
  for (let tries = 0; ; tries++) {
    try {
      return await fs.readFile(file, "utf8");
    } catch (error) {
      if (tries >= 40 || !["EBUSY", "EPERM", "EACCES"].includes(error.code)) throw error;
      await sleep(50);
    }
  }
}

// 100 keys of a steady pace typed into `name`'s editor, where a reader would (the end of a .txt; the end of a .yaml's first line, a
// comment; a .json's text view, right after the digit of the second record's "id", so that every key is a digit of a number, a text
// that stays JSON), the saves answered at once (`held` 0) or each held back `held` ms in the page (the save still out as the keys go
// on), then the file read until it is what typing should have made of it: the keys' latency (Event Timing: from the key to the
// next paint, 16 ms and more; the keys under it are not told), whether the file is right and how long after the last key.
async function typeRun(workbench, folder, name, held) {
  const { page } = workbench;
  const frame = frameOf(workbench, folder, name);
  if (!frame) return { error: "no frame" };
  const file = path.join(folders.typing, name);
  const before = await textOf(file);
  if (name.endsWith(".json")) {
    const clicked = await page.evaluate(() => {
      const button = document.querySelector('.topbar .tb-data-view[data-tool="text"]');
      button?.click();
      return Boolean(button);
    });
    const shown = await frame.waitForFunction(() => [...document.querySelectorAll(".cm-content .cm-line")].some((line) => line.getBoundingClientRect().width > 0), { timeout: 30000 }).then(() => true, () => false);
    if (!shown) return { error: "the text view did not show", clicked, frame: await frame.evaluate(() => ({ views: [...document.querySelectorAll("[data-tv-editor], [data-jv-tree]")].map((node) => `${node.tagName}.${node.className} ${node.hidden} ${node.getBoundingClientRect().width}x${node.getBoundingClientRect().height}`), lines: document.querySelectorAll(".cm-line").length })).catch(() => null), tabs: await page.evaluate(() => [...document.querySelectorAll(".topbar .tb-data-view")].map((node) => [node.dataset.tool, node.getAttribute("aria-selected")])) };
  }
  await frame.focus(".cm-content");
  const press = async (key, modifier = null) => {
    if (modifier) await page.keyboard.down(modifier);
    await page.keyboard.press(key);
    if (modifier) await page.keyboard.up(modifier);
  };
  let typed;
  let expected;
  if (name.endsWith(".txt")) {
    await press("End", "Control");
    typed = "abcdefghij".repeat(10);
    expected = before + typed;
  } else if (name.endsWith(".yaml")) {
    await press("Home", "Control");
    await press("End");
    typed = "abcdefghij".repeat(10);
    const end = before.indexOf("\n");
    expected = before.slice(0, end) + typed + before.slice(end);
  } else {
    await press("Home", "Control");
    await press("ArrowDown");
    await press("ArrowDown");
    await press("End");
    await press("ArrowLeft");
    await press("ArrowLeft");
    typed = "1234567890".repeat(10);
    const lines = before.split("\n");
    const place = lines[0].length + 1 + lines[1].length + 1 + lines[2].length - 2; // before the 0 of `"id": 0,` (line 3)
    expected = before.slice(0, place) + typed + before.slice(place);
  }
  const where = await viewAndCaret(workbench, frame);
  await frame.evaluate((held) => {
    window.__keys = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__keys.push([entry.name, entry.startTime, entry.duration, entry.processingStart - entry.startTime, entry.interactionId]);
    }).observe({ type: "event", durationThreshold: 16 });
    // The page's own pulse: a timer every 10 ms and a frame callback, how late each came (a thread held up shows here whatever the Long Tasks API says).
    window.__beat = { timer: 0, timerOver100: 0, frame: 0, frameOver100: 0, afterKey: [] };
    // From each key to the next frame callback and the task after it (the frame drawn, as far as the page can tell: no presentation feedback).
    addEventListener("keydown", (event) => {
      const began = event.timeStamp;
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => window.__beat.afterKey.push(performance.now() - began);
        channel.port2.postMessage(0);
      });
    }, true);
    let lastTimer = performance.now();
    setInterval(() => {
      const now = performance.now();
      const late = now - lastTimer - 10;
      lastTimer = now;
      window.__beat.timer = Math.max(window.__beat.timer, late);
      if (late > 100) window.__beat.timerOver100++;
    }, 10);
    let lastFrame = performance.now();
    const tick = () => {
      const now = performance.now();
      const gap = now - lastFrame;
      lastFrame = now;
      window.__beat.frame = Math.max(window.__beat.frame, gap);
      if (gap > 100) window.__beat.frameOver100++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    if (held) {
      const real = window.fetch.bind(window);
      window.fetch = async (...args) => {
        const answer = await real(...args);
        if (String(args[0]).includes("/text-edit")) await new Promise((resolve) => setTimeout(resolve, held));
        return answer;
      };
    }
  }, held);
  phase(`typing ${name} (${(sizeOf[name] / 1024).toFixed(0)} KB)${held ? `, saves held back ${held} ms` : ""}`);
  const traceFile = TRACE ? path.join(TRACE, `typing-${name}-held${held}.json`) : null;
  if (traceFile) {
    await fs.mkdir(TRACE, { recursive: true });
    await page.tracing.start({ path: traceFile, categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink", "cc", "viz", "gpu", "latencyInfo", "input", "benchmark"] });
  }
  const began = Date.now();
  await page.keyboard.type(typed, { delay: 40 });
  const typedMs = Date.now() - began;
  if (traceFile) await page.tracing.stop();
  const last = Date.now();
  let savedMs = null;
  let now = before;
  while (Date.now() - last < 30000) {
    now = await textOf(file).catch(() => now);
    if (now === expected) {
      savedMs = Date.now() - last;
      break;
    }
    await sleep(50);
  }
  const keys = await frame.evaluate(() => window.__keys ?? []).catch(() => []);
  const beat = await frame.evaluate(() => window.__beat ?? null).catch(() => null);
  // An interaction (a key's down, press and up) is as slow as its slowest event.
  const byInteraction = new Map();
  for (const [kind, , duration, delay, id] of keys) {
    if (!id) continue;
    const kept = byInteraction.get(id) ?? { duration: 0, delay: 0, kind };
    byInteraction.set(id, { duration: Math.max(kept.duration, duration), delay: Math.max(kept.delay, delay), kind });
  }
  const durations = [...byInteraction.values()].map((each) => each.duration).sort((a, b) => a - b);
  const delays = [...byInteraction.values()].map((each) => each.delay).sort((a, b) => a - b);
  const at = (list, share) => (list.length ? list[Math.min(list.length - 1, Math.floor(list.length * share))] : null);
  return {
    typedKeys: typed.length, typedMs, savedMs, fileRight: now === expected, insertedAsOne: insertedAsOne(before, now, typed), fileBytesAfter: Buffer.byteLength(now), ...where,
    // The browser tells only the interactions of 16 ms and more (Event Timing's least threshold): `reported` of `keys`; the latency
    // below is of those alone, not of every key (keyToFrame is of every key).
    eventTiming: { reported: byInteraction.size, keys: typed.length },
    keyLatency: { interactionsSlowerThan16ms: durations.length, median: at(durations, 0.5), p95: at(durations, 0.95), max: durations.at(-1) ?? null, over100: durations.filter((value) => value >= 100).length, over200: durations.filter((value) => value >= 200).length },
    inputDelay: { median: at(delays, 0.5), p95: at(delays, 0.95), max: delays.at(-1) ?? null },
    pulse: beat ? { timerLateMaxMs: round(beat.timer), timerLateOver100: beat.timerOver100, frameGapMaxMs: round(beat.frame), frameGapOver100: beat.frameOver100 } : null,
    // From each key (its keydown) to the frame callback after it and the task after that, the page's own clock: the main thread's share of the key's latency, with no presentation feedback in it.
    keyToFrame: beat?.afterKey?.length ? (() => {
      const sorted = [...beat.afterKey].sort((a, b) => a - b);
      return { n: sorted.length, median: round(sorted[Math.floor(sorted.length / 2)], 1), p95: round(sorted[Math.floor(sorted.length * 0.95)], 1), max: round(sorted.at(-1), 1), over50: sorted.filter((value) => value > 50).length, over100: sorted.filter((value) => value > 100).length, each: beat.afterKey.map((value) => round(value, 1)) };
    })() : null,
    // Where in the typing the slow keys were: [ms from the first key, ms it took], 100 ms and more, 40 of them at most.
    slowKeys: (() => {
      const first = Math.min(...keys.filter((key) => key[4]).map((key) => key[1]));
      return [...new Map(keys.filter((key) => key[4] && key[2] >= 100).map((key) => [key[4], [Math.round(key[1] - first), Math.round(key[2])]])).values()].slice(0, 40);
    })(),
  };
}

async function caseTyping() {
  const files = { "typing.txt": [writeText, { bytes: 1_500_000 }], "typing.json": [writePretty, { bytes: 1_500_000 }], "typing.yaml": [writeYaml, { bytes: 1_300_000 }] };
  Object.assign(sizeOf, await makeTexts(folders.typing, files));
  const out = { sizes: Object.fromEntries(Object.keys(files).map((name) => [name, sizeOf[name]])), runs: [] };
  for (const name of Object.keys(files).filter((each) => !FILES.length || FILES.includes(each))) {
    for (const held of HELD) {
      const { registered, workbench } = await coldStart(["typing"]);
      try {
        const folder = registered.typing;
        const opened = await open(workbench, folder, name, "text", { label: "to type in" });
        await sleep(1500);
        out.runs.push({ name, bytes: sizeOf[name], savesHeldBackMs: held, firstScreen: opened.firstScreen, usable: opened.usable, ...(await typeRun(workbench, folder, name, held)) });
      } finally {
        await workbench.close();
      }
      // The typed file written as it was made: the next run starts from the same bytes.
      await makeTexts(folders.typing, { [name]: files[name] });
    }
  }
  results.typing = out;
}

// ---------- big: the sizes ----------
// Documents of many sizes, each opened cold (its first open on this server) and hot (twice, another document between).
async function caseBig() {
  const markdowns = { "md-0.4mb.md": 300_000, "md-0.7mb.md": 500_000, "md-1.4mb.md": 1_000_000, "md-1.9mb.md": 1_330_000 };
  for (const [name, bytes] of Object.entries(markdowns)) await fs.writeFile(path.join(folders.big, name), markdownOfSize(bytes));
  Object.assign(sizeOf, await makeTexts(folders.big, {
    "small.txt": [writeText, { bytes: 1024 }], "txt-1.9mb.txt": [writeText, { bytes: 1_800_000 }], "json-1.9mb.json": [writeJson, { bytes: 1_900_000 }], "yaml-1.5mb.yaml": [writeYaml, { bytes: 1_300_000 }],
    "txt-10mb.txt": [writeText, { bytes: 10 * MB }], "log-30mb.log": [writeLog, { bytes: 30 * MB }],
  }));
  for (const name of Object.keys(markdowns)) sizeOf[name] = (await fs.stat(path.join(folders.big, name))).size;
  const docs = [["md-0.4mb.md", "markdown"], ["md-0.7mb.md", "markdown"], ["md-1.4mb.md", "markdown"], ["md-1.9mb.md", "markdown"], ["txt-1.9mb.txt", "text"], ["json-1.9mb.json", "text"], ["yaml-1.5mb.yaml", "text"], ["txt-10mb.txt", "text"], ["log-30mb.log", "text"]].filter(([name]) => !DOCS.length || DOCS.includes(name));
  const hot = HOT;
  const out = { docs: {}, hotOpens: Math.min(2, hot) };
  const { registered, workbench } = await coldStart(["big"]);
  try {
    const folder = registered.big;
    for (const [name, kind] of docs) {
      phase(`about to open ${name}`);
      const cold = await open(workbench, folder, name, kind, { timeout: OPEN_TIMEOUT, label: "cold" });
      await sleep(1500);
      const warm = [];
      for (let at = 0; at < Math.min(2, hot); at++) {
        await open(workbench, folder, "small.txt", "text", { label: "(between)" });
        warm.push(await open(workbench, folder, name, kind, { timeout: OPEN_TIMEOUT, label: "hot" }));
      }
      out.docs[name] = { bytes: sizeOf[name], kind, cold, hot: warm, hotSummary: summarize(warm) };
    }
    out.afterAll = await workbench.held();
  } finally {
    await workbench.close();
  }
  results.big = out;
}

// ---------- tiers: the size tiers of 2026-12-12 ----------
// The re-measurement of the
// tiers as made (docs/folders.md "The tiers", "Its text fetched"), --reps rounds of each, each round a server, a data folder and a
// browser context of its own, the medians said. Sizes in decimal MB, each file 32 bytes under its size
// (room for what is typed), UTF-8, LF:
//   open20   a .txt and a .yaml of 20 MB opened (the edit tier, the page's text fetched), a character typed at the end: from the click
//            to the first screen and to the editor usable, from the key to the file on disk with it (its bytes compared whole)
//   json20   a .json of 20 MB (past 10 MB: it opens in its text) the same
//   tree10   a .json of 10 MB opened in its tree: a value changed, a key added (at the end of the root: the file's tail), a key
//            deleted (its head), each from the key or the click to the file on disk with it
//   json100  a .json of 100 MB (the stream tier): the first screen, the index done, the last window drawn after a scroll to the end
//   dense    a .json and a .yaml of 2 MB with one line of 999,000 bytes of small objects (simplified: no colours, no wrapping, still
//            edited): nine keys typed at its end, 40 ms apart, from each key to the frame after it (p95), the file compared whole
const TIER = 1_000_000;
const tierFolder = () => path.join(temporary, "tiers");

// A file of exactly `target` bytes: `head`, then `item(at)` while it fits, then `tail(pad)` where `pad` is the bytes left.
async function writeExact(file, target, { head = "", item, join = "", tail }) {
  const handle = await fs.open(file, "w");
  let size = Buffer.byteLength(head);
  let lines = 0;
  try {
    let chunk = [head];
    for (let at = 0; ; at++) {
      const part = (at ? join : "") + item(at);
      const bytes = Buffer.byteLength(part);
      if (size + bytes > target - 400) break;
      chunk.push(part);
      size += bytes;
      if (chunk.length >= 2000) {
        const text = chunk.join("");
        lines += text.split("\n").length - 1;
        await handle.write(text);
        chunk = [];
      }
    }
    const rest = tail(target - size);
    if (size + Buffer.byteLength(rest) !== target) throw new Error(`writeExact: ${file} would be ${size + Buffer.byteLength(rest)} bytes, not ${target}`);
    chunk.push(rest);
    const text = chunk.join("");
    lines += text.split("\n").length - 1;
    await handle.write(text);
  } finally {
    await handle.close();
  }
  return { bytes: target, lines };
}
const note = "复测用的普通说明文字，没有特别长的行。";
const tierWriters = {
  txt: (file, target) => writeExact(file, target, { item: (at) => `第 ${at} 段：${"这是一段复测用的普通文字，句子不长，行也不长。".repeat(3)}\n\n`, tail: (left) => `${"x".repeat(left - 1)}\n` }),
  yaml: (file, target) => writeExact(file, target, { item: (at) => `- id: ${at}\n  label: 记录 ${at}\n  note: "${note}"\n`, tail: (left) => `# ${"x".repeat(left - 3)}\n` }),
  json: (file, target) => writeExact(file, target, {
    head: '{\n  "name": "probe",\n  "count": 1,\n  "records": [\n',
    join: ",\n",
    item: (at) => `    {\n      "id": ${at},\n      "label": "记录 ${at}",\n      "note": "${note}"\n    }`,
    tail: (left) => {
      const shell = '\n  ],\n  "pad": ""\n}\n';
      return `\n  ],\n  "pad": "${"x".repeat(left - Buffer.byteLength(shell))}"\n}\n`;
    },
  }),
};
// A 2 MB file whose line 2 (JSON) or 1 (YAML) is `line` bytes of small objects, ending in a string (JSON) or a scalar (YAML) to type in.
async function writeDense(file, kind, target, line) {
  const each = kind === "json" ? (at) => `{"i":${at},"v":"ab"}` : (at) => `{i: ${at}, v: ab}`;
  const [open, close, last] = kind === "json" ? ['  "dense": [', '"}],', (at) => `{"i":${at},"v":"`] : ["dense: [", "}]", (at) => `{i: ${at}, v: `];
  const sep = kind === "json" ? "," : ", ";
  const parts = [open];
  let size = Buffer.byteLength(open);
  let at = 0;
  for (; ; at++) {
    const part = each(at) + sep;
    if (size + part.length + 40 > line) break;
    parts.push(part);
    size += part.length;
  }
  const lead = last(at);
  parts.push(lead, "p".repeat(line - size - lead.length - close.length), close);
  const dense = parts.join("");
  if (Buffer.byteLength(dense) !== line) throw new Error(`writeDense: ${Buffer.byteLength(dense)} bytes, not ${line}`);
  const head = kind === "json" ? `{\n${dense}\n  "records": [\n` : `${dense}\nrecords:\n`;
  return writeExact(file, target, kind === "json"
    ? { head, join: ",\n", item: (n) => `    {\n      "id": ${n},\n      "label": "记录 ${n}",\n      "note": "${note}"\n    }`, tail: (left) => `\n  ],\n  "pad": "${"x".repeat(left - Buffer.byteLength('\n  ],\n  "pad": ""\n}\n'))}"\n}\n` }
    : { head, item: (n) => `  - id: ${n}\n    label: 记录 ${n}\n    note: "${note}"\n`, tail: (left) => `# ${"x".repeat(left - 3)}\n` });
}

// The file's size, read again when the server has it open a moment.
const sizeNow = (file) => fs.stat(file).then((stat) => stat.size, () => -1);
// Waits (polling every 20 ms, 60 s at most) until `done()`; the ms it took from `began` (performance.now()), or null.
async function until(began, done, limit = 60000) {
  while (performance.now() - began < limit) {
    if (await done().catch(() => false)) return round(performance.now() - began);
    await sleep(20);
  }
  return null;
}
const pressKey = async (page, key, modifier = null) => {
  if (modifier) await page.keyboard.down(modifier);
  await page.keyboard.press(key);
  if (modifier) await page.keyboard.up(modifier);
};
// One character typed where the caret is: from the key to the file `before.length + 1` bytes long, then its bytes compared whole.
async function oneKeySaved(workbench, frame, file, before, offset, char) {
  const expected = Buffer.concat([before.subarray(0, offset), Buffer.from(char), before.subarray(offset)]);
  const where = await viewAndCaret(workbench, frame);
  const began = performance.now();
  await workbench.page.keyboard.type(char);
  const savedMs = await until(began, async () => (await sizeNow(file)) === expected.length);
  const now = await fs.readFile(file).catch(() => Buffer.alloc(0));
  return { savedMs, fileRight: Buffer.compare(now, expected) === 0, ...where };
}
// Each of `kinds` opened, a character typed at its end.
async function tierOpenSave(key, kinds, size) {
  const out = { size, rounds: {} };
  for (const kind of kinds) {
    const name = `tier-${size / TIER}mb.${kind}`;
    const file = path.join(tierFolder(), name);
    const runs = [];
    for (let rep = 1; rep <= REPS; rep++) {
      await fs.rm(tierFolder(), { recursive: true, force: true, maxRetries: 5 });
      await fs.mkdir(tierFolder(), { recursive: true });
      await tierWriters[kind](file, size - 32);
      sizeOf[name] = size - 32;
      const before = await fs.readFile(file);
      const { registered, workbench } = await coldStart(["tiers"]);
      try {
        const folder = registered.tiers;
        const opened = await open(workbench, folder, name, "text", { timeout: OPEN_TIMEOUT, label: `round ${rep}` });
        const frame = frameOf(workbench, folder, name);
        const facts = frame ? await frame.evaluate(() => { const data = JSON.parse(document.getElementById("gallery-data")?.textContent ?? "{}"); return { fetch: Boolean(data.fetch), tier: data.tier ?? null, opens: data.opens ?? null, editor: Boolean(document.querySelector(".cm-editor")), readonly: Boolean(document.querySelector(".tv-problem")) }; }).catch(() => null) : null;
        await sleep(1500);
        let typed = null;
        if (frame && facts?.editor) {
          await frame.focus(".cm-content");
          await pressKey(workbench.page, "End", "Control");
          await sleep(300);
          // A .txt: "x" at the end; a YAML: "#" (a comment); a JSON: " " (white space after it): the text still reads as it did.
          typed = await oneKeySaved(workbench, frame, file, before, before.length, kind === "txt" ? "x" : kind === "yaml" ? "#" : " ");
        }
        phase(`${name} round ${rep} done`);
        runs.push({ rep, firstScreen: opened.firstScreen, usable: opened.usable, ttfbAt: opened.ttfbAt, htmlBytes: opened.htmlBytes, serverMs: opened.serverMs, page: facts, ...typed, serverRssMB: rssMB(server.pid) });
        log(name, rep, JSON.stringify(runs.at(-1)));
      } finally {
        await workbench.close();
      }
    }
    out.rounds[name] = { runs, median: { firstScreen: median(runs.map((run) => run.firstScreen).filter(Number.isFinite)), usable: median(runs.map((run) => run.usable).filter(Number.isFinite)), savedMs: median(runs.map((run) => run.savedMs).filter(Number.isFinite)) }, fileRight: `${runs.filter((run) => run.fileRight).length}/${runs.length}` };
  }
  results[key] = out;
}

// The row of key `key` of the tree (its part `part`, a selector), in `frame`.
const treeRow = (frame, key, part = null) => frame.evaluateHandle((key, part) => {
  const row = [...document.querySelectorAll("[data-jv-tree] .jv-node")].find((node) => node.querySelector(".jv-k")?.textContent === key);
  return (part ? row?.querySelector(part) : row) ?? null;
}, key, part).then((handle) => handle.asElement());
const menuPick = async (frame, label) => {
  const handle = await frame.waitForFunction((label) => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.querySelector(".ge-pop-label")?.textContent === label && row.getBoundingClientRect().width > 0) ?? false, { timeout: 8000 }, label).catch(() => null);
  return handle?.asElement() ?? null;
};
const headOf = async (file, bytes = 200) => {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
};
const tailOf = async (file, bytes = 300) => {
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(bytes, size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, size - buffer.length);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
};
async function tierTree() {
  const size = 10 * TIER;
  const name = "tier-10mb.json";
  const file = path.join(tierFolder(), name);
  const runs = [];
  for (let rep = 1; rep <= REPS; rep++) {
    await fs.rm(tierFolder(), { recursive: true, force: true, maxRetries: 5 });
    await fs.mkdir(tierFolder(), { recursive: true });
    await tierWriters.json(file, size - 32);
    sizeOf[name] = size - 32;
    const { registered, workbench } = await coldStart(["tiers"]);
    const run = { rep };
    try {
      const folder = registered.tiers;
      const { page } = workbench;
      const opened = await open(workbench, folder, name, "text", { timeout: OPEN_TIMEOUT, label: `round ${rep}` });
      Object.assign(run, { firstScreen: opened.firstScreen, usable: opened.usable });
      const frame = frameOf(workbench, folder, name);
      await frame.waitForFunction(() => document.querySelectorAll("[data-jv-tree] .jv-node").length >= 3, { timeout: 30000 });
      await sleep(1500);
      // A value: count 1 → 2 (the file's head).
      await (await treeRow(frame, "count", "[data-edit='value']")).click();
      await sleep(150);
      await pressKey(page, "a", "Control");
      await page.keyboard.type("2");
      let began = performance.now();
      await page.keyboard.press("Enter");
      run.valueMs = await until(began, async () => (await headOf(file)).includes('"count": 2'));
      await sleep(800);
      // A key added at the end of the root (the file's tail).
      await (await frame.$("[data-jv-tree] [data-act='add']")).click();
      await sleep(150);
      await page.keyboard.type("added");
      began = performance.now();
      await page.keyboard.press("Enter");
      run.addMs = await until(began, async () => (await tailOf(file)).includes('"added": null'));
      await page.keyboard.press("Escape");
      await sleep(800);
      // A key deleted: name (the file's head).
      const row = await treeRow(frame, "name");
      await row.hover();
      await (await treeRow(frame, "name", ".jv-menu")).click();
      const pick = await menuPick(frame, "删除");
      began = performance.now();
      await pick.click();
      run.deleteMs = await until(began, async () => !(await headOf(file)).includes('"name": "probe"'));
      await sleep(500);
      const parsed = JSON.parse(await fs.readFile(file, "utf8"));
      run.fileRight = parsed.count === 2 && parsed.added === null && !("name" in parsed) && Array.isArray(parsed.records);
      run.serverRssMB = rssMB(server.pid);
    } catch (error) {
      run.error = String(error?.message ?? error);
    } finally {
      await workbench.close();
    }
    phase(`${name} round ${rep} done`);
    runs.push(run);
    log(name, rep, JSON.stringify(run));
  }
  const med = (key) => median(runs.map((run) => run[key]).filter(Number.isFinite));
  results.tree10 = { size, runs, median: { firstScreen: med("firstScreen"), usable: med("usable"), valueMs: med("valueMs"), addMs: med("addMs"), deleteMs: med("deleteMs") }, fileRight: `${runs.filter((run) => run.fileRight).length}/${runs.length}` };
}

async function tierStream() {
  const size = 100 * TIER;
  const name = "tier-100mb.json";
  const file = path.join(tierFolder(), name);
  const runs = [];
  for (let rep = 1; rep <= REPS; rep++) {
    await fs.rm(tierFolder(), { recursive: true, force: true, maxRetries: 5 });
    await fs.mkdir(tierFolder(), { recursive: true });
    const { lines } = await tierWriters.json(file, size - 32);
    sizeOf[name] = size - 32;
    const { registered, workbench } = await coldStart(["tiers"]);
    const run = { rep, lines };
    try {
      const folder = registered.tiers;
      const clicked = performance.now();
      const opened = await open(workbench, folder, name, "text", { timeout: OPEN_TIMEOUT, label: `round ${rep}` });
      Object.assign(run, { firstScreen: opened.firstScreen, usable: opened.usable, htmlBytes: opened.htmlBytes });
      const frame = frameOf(workbench, folder, name);
      run.stream = await frame.evaluate(() => Boolean(document.querySelector(".tvs-scroll .tvs-row"))).catch(() => false);
      // The index done: the status line hidden (from the click; read every 20 ms).
      run.indexedAt = await until(clicked, () => frame.evaluate(() => document.querySelector(".tvs-status")?.hidden === true), 120000);
      await sleep(300);
      const began = performance.now();
      await frame.evaluate(() => { const scroll = document.querySelector(".tvs-scroll"); scroll.scrollTop = scroll.scrollHeight; });
      run.lastWindowMs = await until(began, () => frame.evaluate((lines) => [...document.querySelectorAll(".tvs-row")].some((row) => Number(row.dataset.line) === lines && row.dataset.state === "line"), lines), 30000);
      run.heapMB = (await workbench.held()).heapMB;
      run.serverRssMB = rssMB(server.pid);
    } catch (error) {
      run.error = String(error?.message ?? error);
    } finally {
      await workbench.close();
    }
    phase(`${name} round ${rep} done`);
    runs.push(run);
    log(name, rep, JSON.stringify(run));
  }
  const med = (key) => median(runs.map((run) => run[key]).filter(Number.isFinite));
  results.json100 = { size, runs, median: { firstScreen: med("firstScreen"), usable: med("usable"), indexedAt: med("indexedAt"), lastWindowMs: med("lastWindowMs") }, lastWindowShown: `${runs.filter((run) => Number.isFinite(run.lastWindowMs)).length}/${runs.length}` };
}

async function tierDense() {
  const out = {};
  for (const kind of ["json", "yaml"]) {
    const name = `tier-dense.${kind}`;
    const file = path.join(tierFolder(), name);
    const runs = [];
    for (let rep = 1; rep <= REPS; rep++) {
      await fs.rm(tierFolder(), { recursive: true, force: true, maxRetries: 5 });
      await fs.mkdir(tierFolder(), { recursive: true });
      await writeDense(file, kind, 2 * TIER - 32, 999_000);
      sizeOf[name] = 2 * TIER - 32;
      const before = await fs.readFile(file);
      const { registered, workbench } = await coldStart(["tiers"]);
      const run = { rep };
      try {
        const folder = registered.tiers;
        const { page } = workbench;
        const opened = await open(workbench, folder, name, "text", { timeout: OPEN_TIMEOUT, label: `round ${rep}` });
        Object.assign(run, { firstScreen: opened.firstScreen, usable: opened.usable });
        const frame = frameOf(workbench, folder, name);
        if (kind === "json") {
          await page.evaluate(() => document.querySelector('.topbar .tb-data-view[data-tool="text"]')?.click());
          await frame.waitForFunction(() => [...document.querySelectorAll(".cm-content .cm-line")].some((line) => line.getBoundingClientRect().width > 0), { timeout: 30000 });
        }
        run.simple = await frame.evaluate(() => Boolean(document.querySelector("[data-tv-note]")) && !document.querySelector(".cm-lineWrapping")).catch(() => null);
        await sleep(1000);
        await frame.focus(".cm-content");
        await pressKey(page, "Home", "Control");
        if (kind === "json") await pressKey(page, "ArrowDown");
        const atLine = performance.now();
        await pressKey(page, "End");
        for (let at = 0; at < (kind === "json" ? 4 : 2); at++) await pressKey(page, "ArrowLeft");
        run.toLineEndMs = round(performance.now() - atLine);
        await sleep(500);
        const text = before.toString("utf8");
        const lineEnd = kind === "json" ? text.indexOf("\n", 2) : text.indexOf("\n");
        const offset = Buffer.byteLength(text.slice(0, lineEnd - (kind === "json" ? 4 : 2)));
        Object.assign(run, await viewAndCaret(workbench, frame));
        await frame.evaluate(() => {
          window.__afterKey = [];
          window.__keys = [];
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) window.__keys.push([entry.name, entry.duration, entry.interactionId]);
          }).observe({ type: "event", durationThreshold: 16 });
          addEventListener("keydown", (event) => {
            const began = event.timeStamp;
            requestAnimationFrame(() => {
              const channel = new MessageChannel();
              channel.port1.onmessage = () => window.__afterKey.push(performance.now() - began);
              channel.port2.postMessage(0);
            });
          }, true);
        });
        const typed = "abcdefghi";
        await page.keyboard.type(typed, { delay: 40 });
        const expected = Buffer.concat([before.subarray(0, offset), Buffer.from(typed), before.subarray(offset)]);
        const began = performance.now();
        run.savedAfterLastKeyMs = await until(began, async () => (await sizeNow(file)) === expected.length, 30000);
        await sleep(300);
        run.fileRight = Buffer.compare(await fs.readFile(file), expected) === 0;
        const each = await frame.evaluate(() => window.__afterKey).catch(() => []);
        const reported = await frame.evaluate(() => new Set(window.__keys.map((key) => key[2]).filter(Boolean)).size).catch(() => null);
        const sorted = [...each].sort((a, b) => a - b);
        run.keyToFrame = { n: sorted.length, median: round(sorted[Math.floor(sorted.length / 2)], 1), p95: round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))], 1), each: each.map((value) => round(value, 1)) };
        run.eventTiming = { reported, keys: typed.length };
      } catch (error) {
        run.error = String(error?.message ?? error);
      } finally {
        await workbench.close();
      }
      phase(`${name} round ${rep} done`);
      runs.push(run);
      log(name, rep, JSON.stringify({ ...run, keyToFrame: { ...run.keyToFrame, each: undefined } }));
    }
    out[name] = { runs, median: { usable: median(runs.map((run) => run.usable).filter(Number.isFinite)), keyToFrameP95: median(runs.map((run) => run.keyToFrame?.p95).filter(Number.isFinite)), savedAfterLastKeyMs: median(runs.map((run) => run.savedAfterLastKeyMs).filter(Number.isFinite)) }, fileRight: `${runs.filter((run) => run.fileRight).length}/${runs.length}` };
  }
  results.dense = out;
}

async function caseTiers() {
  folders.tiers = tierFolder();
  const todo = { open20: () => tierOpenSave("open20", ["txt", "yaml"], 20 * TIER), json20: () => tierOpenSave("json20", ["json"], 20 * TIER), tree10: tierTree, json100: tierStream, dense: tierDense };
  try {
    for (const name of TIERS) {
      if (!todo[name]) throw new Error(`no tier ${name}`);
      log("tier", name);
      await todo[name]();
    }
  } finally {
    await stopServer();
    await fs.rm(tierFolder(), { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
  results.tiers = { reps: REPS, tiers: TIERS };
}

// ---------- A0: where the reader comes back to, an Agent writing, the size of a root, the large ones ----------
const ms = (since) => round(performance.now() - since);
// The memory of a held() reading, short: the page's heap, the browser's processes (renderers; all) and the server's, as the system says it.
const memOf = (read) => ({ heapMB: read.heapMB, nodes: read.nodes, renderersMB: read.procs?.renderers?.privateMB ?? read.procs?.renderers?.workingSetMB ?? null, rendererProcesses: read.procs?.renderers?.n ?? null, allBrowserMB: read.procs?.all?.privateMB ?? read.procs?.all?.workingSetMB ?? null, serverRssMB: read.serverRssMB, serverPrivateMB: read.serverPrivateMB ?? null });

// ---------- position ----------
const POSITIONS = [
  { name: "p-md.md", kind: "markdown", format: "Markdown, 300 KB" },
  { name: "p-gallery.html", kind: "gallery", format: "Gallery document, 300 KB" },
  { name: "p-table.csv", kind: "data", format: "CSV table, 20,000 rows" },
  { name: "p-records.jsonl", kind: "data", format: "JSONL list, 5 MB" },
  { name: "p-tree.json", kind: "text", format: "JSON tree, 1 MB" },
  { name: "p-web.html", kind: "web", format: "plain page" },
  { name: "p-text.txt", kind: "text", format: "text, 1.5 MB" },
  { name: "p-config.yaml", kind: "text", format: "YAML, 500 KB" },
  { name: "p-stream.log", kind: "text", format: "log of the stream tier, 30 MB" },
];
const longPlainPage = () => plainPage(3).replace("</body>", () => `${Array.from({ length: 300 }, (_, at) => `<p id="p${at}">第 ${at} 段：${"这是一段用来撑出滚动距离的文字。".repeat(6)}</p>`).join("\n")}\n</body>`);
// In a document's frame: the element that scrolls (the widest range of .dv-scroll, .tvs-scroll, .cm-scroller, the tree, the window), set to `frac`.
const SET_SCROLL = (frac) => {
  const candidates = [...document.querySelectorAll(".dv-scroll, .tvs-scroll, .cm-scroller, [data-jv-tree]"), document.scrollingElement];
  let best = null;
  let span = 40;
  for (const each of candidates) if (each && each.scrollHeight - each.clientHeight > span) { best = each; span = each.scrollHeight - each.clientHeight; }
  if (!best) return { scrollable: false };
  best.scrollTop = Math.round((best.scrollHeight - best.clientHeight) * frac);
  return { scrollable: true, scroller: `${best.tagName.toLowerCase()}${best.className && typeof best.className === "string" ? `.${best.className.split(" ")[0]}` : ""}`, span };
};
// Where the page is as a reader would say it: the scroller's top, and the first block, row, line or paragraph whose bottom is below the scroller's top
// (what stands at the top of the window): its block id, row or line number where it has one, and its first words.
const READ_PLACE = () => {
  const candidates = [...document.querySelectorAll(".dv-scroll, .tvs-scroll, .cm-scroller, [data-jv-tree]"), document.scrollingElement];
  let best = null;
  let span = 40;
  for (const each of candidates) if (each && each.scrollHeight - each.clientHeight > span) { best = each; span = each.scrollHeight - each.clientHeight; }
  const edge = !best || best === document.scrollingElement ? 0 : best.getBoundingClientRect().top;
  let unit = null;
  for (const each of document.querySelectorAll("[data-block-id], .dv-row, .dv-rec, .tvs-row, .jv-node, .cm-line, h1, h2, h3, h4, p, li")) {
    const box = each.getBoundingClientRect();
    if (box.height > 0 && box.bottom > edge + 4 && box.top < innerHeight) { unit = each; break; }
  }
  const id = unit?.getAttribute("data-block-id") ?? unit?.getAttribute("data-row") ?? unit?.getAttribute("data-line") ?? "";
  return { scrollable: Boolean(best), top: best ? Math.round(best.scrollTop) : 0, span: best ? Math.round(span) : 0, signature: `${id}|${(unit?.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}` };
};

async function casePosition() {
  const dir = folders.position;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "p-md.md"), markdownNote(3, 300 * 1024));
  await fs.writeFile(path.join(dir, "p-gallery.html"), galleryDocument(3, 300 * 1024));
  await writeCsv(path.join(dir, "p-table.csv"), { rows: 20000, columns: 8 });
  await writeJsonl(path.join(dir, "p-records.jsonl"), { bytes: 5 * MB });
  await writeJson(path.join(dir, "p-tree.json"), { bytes: MB });
  await fs.writeFile(path.join(dir, "p-web.html"), longPlainPage());
  await writeText(path.join(dir, "p-text.txt"), { bytes: 1_500_000 });
  await writeYaml(path.join(dir, "p-config.yaml"), { bytes: 500 * 1024 });
  await writeLog(path.join(dir, "p-stream.log"), { bytes: 30 * MB });
  await writeText(path.join(dir, "other.txt"), { bytes: 4096 });
  for (const { name } of POSITIONS) sizeOf[name] = (await fs.stat(path.join(dir, name))).size;
  const { registered, workbench } = await coldStart(["position"]);
  const out = { note: "each document scrolled to 60%, a small text opened, the document opened again: `restored` = within 24 px of where it was, or the same element at the top, within 6 s", rows: [] };
  try {
    const folder = registered.position;
    // The frame to read: the document's own page; a plain page's own page is the one inside it (another origin).
    const targetOf = (spec) => {
      const host = frameOf(workbench, folder, spec.name);
      return spec.kind === "web" ? host?.childFrames().find((each) => !each.isDetached()) ?? null : host;
    };
    for (const spec of POSITIONS) {
      const row = { format: spec.format, file: spec.name, bytes: sizeOf[spec.name] };
      try {
        await open(workbench, folder, "other.txt", "text", { label: "(before)" });
        const first = await open(workbench, folder, spec.name, spec.kind, { label: "to scroll" });
        row.firstScreen = first.firstScreen;
        await sleep(1500);
        const target = targetOf(spec);
        if (!target) { row.error = "no frame to scroll"; out.rows.push(row); continue; }
        const set = await target.evaluate(SET_SCROLL, 0.6);
        row.scroller = set.scroller ?? null;
        row.scrollable = set.scrollable;
        await sleep(1200);
        const before = await target.evaluate(READ_PLACE);
        row.before = before;
        await open(workbench, folder, "other.txt", "text", { label: "away" });
        await sleep(1500);
        const began = Date.now();
        const back = await open(workbench, folder, spec.name, spec.kind, { label: "back" });
        row.backReused = back.reused;
        row.backFirstScreen = back.firstScreen;
        let after = null;
        let restoredAfterMs = null;
        for (const until = Date.now() + 6000; Date.now() < until; await sleep(100)) {
          const again = targetOf(spec);
          after = again ? await again.evaluate(READ_PLACE).catch(() => null) : null;
          if (after && (Math.abs(after.top - before.top) <= 24 || (before.signature.length > 3 && after.signature === before.signature && before.top > 0 && after.top > 0))) { restoredAfterMs = Date.now() - began; break; }
        }
        row.after = after;
        row.topDeltaPx = after ? after.top - before.top : null;
        row.sameElementAtTop = Boolean(after && before.signature.length > 3 && after.signature === before.signature);
        row.restored = restoredAfterMs !== null;
        row.restoredAfterBackClickMs = restoredAfterMs;
        if (!row.scrollable) row.restored = null; // nothing to restore: the document did not scroll
      } catch (error) {
        row.error = String(error?.message ?? error);
      }
      out.rows.push(row);
      log("position", spec.format, row.error ?? `restored ${row.restored} (top ${row.before?.top} → ${row.after?.top})`);
    }
    out.notRestored = out.rows.filter((row) => row.restored === false || row.error).map((row) => row.format);
  } finally {
    await workbench.close();
  }
  results.position = out;
}

// ---------- agent ----------
// In the document's frame (installed once, and again if the page was made anew): a note of when each value `Agent 写入 n` / `agent-n` is on the page; the notes so far.
const WATCH = () => {
  if (!window.__agent) {
    window.__agent = [];
    let last = null;
    const check = () => {
      const found = /(?:Agent 写入 |agent-)(\d+)/.exec(document.body?.textContent ?? "");
      const n = found ? Number(found[1]) : null;
      if (n !== last) { last = n; window.__agent.push([Date.now(), n]); }
    };
    new MutationObserver(check).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    setInterval(check, 5);
    check();
  }
  return window.__agent;
};
// `writes` of `text(n)` into `file`, one every WRITE_GAP ms (from a schedule, not from the last write: a slow write is not made up for by a longer wait), then the page's values until the last shows.
async function agentWrites(workbench, folder, name, kind, text) {
  await open(workbench, folder, "other.md", "markdown", { label: "(before)" });
  await open(workbench, folder, name, kind, { label: "to watch" });
  await sleep(2000);
  const file = path.join(folders.agent, name);
  const seen = new Map(); // `t:n` → [t, n]: what the page said, merged from every poll (a reload loses a page's list, not ours)
  const take = async () => {
    const frame = frameOf(workbench, folder, name);
    for (const each of (await frame?.evaluate(WATCH).catch(() => [])) ?? []) seen.set(`${each[0]}:${each[1]}`, each);
  };
  await take();
  if (!seen.size) log("agent", name, "no value seen before the first write; the page says", JSON.stringify(await frameOf(workbench, folder, name)?.evaluate(() => ({ list: typeof window.__agent, url: location.pathname.slice(-30), text: (document.body?.textContent ?? "").slice(0, 100) })).catch((error) => String(error?.message ?? error))));
  const writes = [];
  const began = Date.now();
  for (let at = 1; at <= WRITES; at++) {
    const wait = began + at * WRITE_GAP - Date.now();
    if (wait > 0) await sleep(wait);
    await fs.writeFile(file, text(at));
    writes.push([Date.now(), at]);
    if (at % 5 === 0) await take();
  }
  const lastWrite = writes.at(-1)[0];
  for (const until = Date.now() + 30000; Date.now() < until; await sleep(100)) {
    await take();
    if ([...seen.values()].some(([, n]) => n === WRITES)) break;
  }
  await take();
  const shown = [...seen.values()].filter(([, n]) => Number.isFinite(n)).sort((a, b) => a[0] - b[0]);
  const latency = writes.map(([at, n]) => { const first = shown.find(([, value]) => value >= n); return first ? first[0] - at : null; });
  const lastSeen = shown.find(([, n]) => n === WRITES);
  return {
    writes: WRITES, gapMs: WRITE_GAP, actualGapMs: spread(writes.slice(1).map((each, at) => each[0] - writes[at][0])), toPage: spread(latency), neverSeen: latency.filter((value) => value === null).length,
    distinctValuesShown: new Set(shown.map(([, n]) => n)).size, lastShownAfterLastWriteMs: lastSeen ? lastSeen[0] - lastWrite : null, lastShown: shown.at(-1)?.[1] ?? null,
  };
}
// `count` files made (or renamed from the ones made), one every WRITE_GAP ms, and the time until the sidebar lists each.
async function agentTree(workbench, folder) {
  await workbench.page.evaluate((folderId) => {
    window.__tree = {};
    setInterval(() => {
      for (const row of document.querySelectorAll(`.section[data-folder="${folderId}"] .row.folder-doc[data-path^="tree-"]`)) {
        const at = row.getAttribute("data-path");
        if (!(at in window.__tree)) window.__tree[at] = Date.now();
      }
    }, 5);
  }, folder.id);
  const run = async (names, make) => {
    const made = [];
    const began = Date.now();
    for (let at = 0; at < names.length; at++) {
      const wait = began + at * WRITE_GAP - Date.now();
      if (wait > 0) await sleep(wait);
      await make(at);
      made.push(Date.now());
    }
    let seen = {};
    for (const until = Date.now() + 30000; Date.now() < until; await sleep(100)) {
      seen = await workbench.page.evaluate(() => window.__tree).catch(() => seen);
      if (names.every((name) => name in seen)) break;
    }
    const latency = names.map((name, at) => (name in seen ? seen[name] - made[at] : null));
    return { count: names.length, gapMs: WRITE_GAP, toSidebar: spread(latency), neverListed: latency.filter((value) => value === null).length };
  };
  const created = Array.from({ length: WRITES }, (_, at) => `tree-a-${at}.md`);
  const renamed = Array.from({ length: WRITES }, (_, at) => `tree-b-${at}.md`);
  const create = await run(created, (at) => fs.writeFile(path.join(folders.agent, created[at]), `# 新文件 ${at}\n`));
  await sleep(1500);
  const rename = await run(renamed, (at) => fs.rename(path.join(folders.agent, created[at]), path.join(folders.agent, renamed[at])));
  return { create, rename };
}

async function caseAgent() {
  const dir = folders.agent;
  await fs.mkdir(dir, { recursive: true });
  const base = markdownNote(5, 40 * 1024);
  const markdown = (n) => base.replace("\n\n", () => `\n\nAgent 写入 ${n}\n\n`);
  const rows = Array.from({ length: 300 }, (_, at) => `${at},第 ${at} 行,${at * 3}`);
  const csv = (n) => `${["编号,名称,数量", `agent-${n},agent,${n}`, ...rows].join("\r\n")}\r\n`;
  await fs.writeFile(path.join(dir, "agent.md"), markdown(0));
  await fs.writeFile(path.join(dir, "agent.csv"), csv(0));
  await fs.writeFile(path.join(dir, "other.md"), "# 另一篇\n\n切开用的。\n");
  const { registered, workbench } = await coldStart(["agent"]);
  const out = {};
  try {
    const folder = registered.agent;
    out.markdown = await agentWrites(workbench, folder, "agent.md", "markdown", markdown);
    log("agent markdown", JSON.stringify(out.markdown.toPage));
    out.csv = await agentWrites(workbench, folder, "agent.csv", "data", csv);
    log("agent csv", JSON.stringify(out.csv.toPage));
    await open(workbench, folder, "other.md", "markdown", { label: "(before the tree)" });
    Object.assign(out, await agentTree(workbench, folder));
    log("agent tree", JSON.stringify(out.create.toSidebar), JSON.stringify(out.rename.toSidebar));
  } finally {
    await workbench.close();
  }
  results.agent = out;
}

// ---------- rootsize ----------
async function freshServer() {
  await stopServer();
  for (const name of ["folders.json", "folders", "documents", "cache", "loose", "archive"]) await fs.rm(path.join(dirs.data, name), { recursive: true, force: true, maxRetries: 5 });
  server = await startServer();
}
// A Markdown of `bytes` bytes (the fixture's markdownOfSize counts characters, and the text is mixed Chinese and English: a "1 MB" one of it is 1.5 MB on disk): that generator's text cut
// at the last section heading that keeps it within `bytes`.
function markdownOfBytes(bytes) {
  const text = markdownOfSize(Math.ceil(bytes / 1.4));
  if (Buffer.byteLength(text) <= bytes) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (Buffer.byteLength(text.slice(0, middle)) <= bytes) low = middle; else high = middle - 1;
  }
  const cut = text.lastIndexOf("\n## ", low);
  return `${text.slice(0, cut > 0 ? cut : low)}\n`;
}
// A server, a root of `made` (makeSizedRoot) added to it, the first file of a known path opened every way the plan's table names: the add, the first level, a locate and the page of a file
// three folders down (the server's side of `gallery open <path>`), the whole tree, the workbench opening README.md; then the same locate on a server started again with the root known.
// C1 (the first full read apart from opening): a level answered before the folder is read whole says `pending`; `scannedMs` is how long until
// the root's level is no longer pending (polled), measured from the first level's request (on a server of before, the first level's time).
const READ_POLL = 50;
async function untilRead(origin, id, from) {
  for (;;) {
    const level = await (await fetch(`${origin}/~${id}/__gallery/folder/tree?dir=`)).json();
    if (!level.pending) return ms(from);
    await new Promise((resolve) => setTimeout(resolve, READ_POLL));
  }
}
async function rootRun(dir, made, files, pass) {
  await freshServer();
  const run = { files, pass, madeBytes: made.bytes, serverRssAtStartMB: rssMB(server.pid) };
  const origin = server.origin;
  let at = performance.now();
  const added = await server.post("folder-add", { path: dir, after: "docs" });
  run.addMs = ms(at);
  if (!added.id) return { ...run, error: `folder-add: ${JSON.stringify(added)}` };
  const id = added.id;
  at = performance.now();
  const levelAt = at;
  const level = await (await fetch(`${origin}/~${id}/__gallery/folder/tree?dir=`)).json();
  run.firstLevelMs = ms(at);
  run.firstLevel = { documents: level.documents?.length ?? null, folders: level.folders?.length ?? null, pending: Boolean(level.pending) };
  const folder = { id, files: Object.fromEntries((level.documents ?? []).map((doc) => [doc.path, doc.id])) };
  at = performance.now();
  const located = await server.postFolder(id, "locate", { path: made.known.deep });
  run.locateMs = ms(at);
  run.locateStatus = located.status;
  at = performance.now();
  const page = located.body?.doc?.id ? await fetch(`${origin}/~${id}/generated/${located.body.doc.id}.html`) : null;
  const html = page ? await page.text() : "";
  run.pageMs = ms(at);
  run.pageStatus = page?.status ?? null;
  run.pageBytes = html.length;
  run.serverRssAfterKnownPathMB = rssMB(server.pid);
  run.scannedMs = await untilRead(origin, id, levelAt);
  at = performance.now();
  let listed = 0;
  const walk = async (rel) => {
    const tree = await (await fetch(`${origin}/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(rel)}`)).json();
    listed += tree.documents?.length ?? 0;
    for (const sub of tree.folders ?? []) await walk(sub.path ?? sub);
  };
  await walk("");
  run.fullTreeMs = ms(at);
  run.listedDocuments = listed;
  run.serverRssAfterTreeMB = rssMB(server.pid);
  const workbench = await openWorkbench(browser, server);
  try {
    run.workbenchMs = workbench.workbenchMs;
    const opened = await open(workbench, folder, made.known.top, "markdown", { label: `root of ${files}` });
    run.readme = { shown: opened.shown, firstScreen: opened.firstScreen, usable: opened.usable };
    run.serverRssAfterOpenMB = rssMB(server.pid);
  } catch (error) {
    run.readmeError = String(error?.message ?? error);
  } finally {
    await workbench.close();
  }
  // The same locate and page on a server that has just started with the root in its registry (nothing scanned yet).
  await stopServer();
  server = await startServer();
  run.restart = { startMs: server.startMs };
  at = performance.now();
  const restartAt = at;
  const again = await server.postFolder(id, "locate", { path: made.known.deep });
  run.restart.locateMs = ms(at);
  run.restart.locateStatus = again.status;
  at = performance.now();
  if (again.body?.doc?.id) await (await fetch(`${server.origin}/~${id}/generated/${again.body.doc.id}.html`)).text();
  run.restart.pageMs = ms(at);
  at = performance.now();
  const restartLevel = await (await fetch(`${server.origin}/~${id}/__gallery/folder/tree?dir=`)).json();
  run.restart.treeMs = ms(at);
  run.restart.treePending = Boolean(restartLevel.pending);
  run.restart.scannedMs = await untilRead(server.origin, id, restartAt);
  return run;
}

async function caseRootsize() {
  const out = { passes: PASSES, sizes: {}, note: "a root of N files: half in node_modules, a twentieth in .git/objects, the rest source, notes, data and pages (workbench-roots.mjs makeSizedRoot); the dev server's numbers unless --release" };
  for (const files of ROOT_SIZES) {
    const runs = [];
    for (let pass = 1; pass <= PASSES; pass++) {
      await fs.rm(folders.sized, { recursive: true, force: true, maxRetries: 8 });
      const made = await makeSizedRoot(folders.sized, files);
      log("rootsize", files, `pass ${pass}`);
      runs.push(await rootRun(folders.sized, made, files, pass));
      log("rootsize", files, `pass ${pass}`, JSON.stringify({ addMs: runs.at(-1).addMs, firstLevelMs: runs.at(-1).firstLevelMs, locateMs: runs.at(-1).locateMs, pageMs: runs.at(-1).pageMs, fullTreeMs: runs.at(-1).fullTreeMs, readme: runs.at(-1).readme }));
    }
    const med = (pick) => median(runs.map(pick).filter(Number.isFinite));
    out.sizes[files] = {
      runs,
      median: {
        addMs: med((run) => run.addMs), firstLevelMs: med((run) => run.firstLevelMs), locateMs: med((run) => run.locateMs), pageMs: med((run) => run.pageMs), fullTreeMs: med((run) => run.fullTreeMs), workbenchMs: med((run) => run.workbenchMs),
        readmeShown: med((run) => run.readme?.shown), readmeFirstScreen: med((run) => run.readme?.firstScreen), readmeUsable: med((run) => run.readme?.usable), serverRssAfterTreeMB: med((run) => run.serverRssAfterTreeMB), serverRssAfterOpenMB: med((run) => run.serverRssAfterOpenMB),
        restartLocateMs: med((run) => run.restart?.locateMs), restartPageMs: med((run) => run.restart?.pageMs),
        scannedMs: med((run) => run.scannedMs), restartTreeMs: med((run) => run.restart?.treeMs), restartScannedMs: med((run) => run.restart?.scannedMs),
      },
    };
  }
  await fs.rm(folders.sized, { recursive: true, force: true, maxRetries: 8 }).catch(() => {});
  results.rootsize = out;
}

// ---------- large ----------
async function caseLarge() {
  const dir = folders.large;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "small.md"), "# 小\n\n一段文字。\n");
  await fs.writeFile(path.join(dir, "md-3mb.md"), markdownOfBytes(3 * MB));
  await fs.writeFile(path.join(dir, "md-25mb.md"), markdownOfBytes(25 * MB));
  await fs.writeFile(path.join(dir, "md-gbk.md"), gbkMarkdown(300 * 1024));
  const free = await fs.statfs(os.tmpdir()).then((stat) => (Number(stat.bavail) * Number(stat.bsize)) / MB, () => Infinity);
  const jsonl = free > LARGE_JSONL_MB * 2 + 512;
  if (jsonl) await writeJsonl(path.join(dir, "events.jsonl"), { bytes: LARGE_JSONL_MB * MB });
  for (const name of ["md-3mb.md", "md-25mb.md", "md-gbk.md", ...(jsonl ? ["events.jsonl"] : [])]) sizeOf[name] = (await fs.stat(path.join(dir, name))).size;
  const { registered, workbench } = await coldStart(["large"]);
  const out = { docs: {}, jsonl: jsonl ? null : { skipped: `${Math.round(free)} MB free in ${os.tmpdir()}: ${LARGE_JSONL_MB} MB would not fit twice over` } };
  try {
    const folder = registered.large;
    const empty = memOf(await workbench.held({ processes: true }));
    for (const name of ["md-3mb.md", "md-gbk.md", "md-25mb.md"]) {
      await open(workbench, folder, "small.md", "markdown", { label: "(between)" });
      const cold = await open(workbench, folder, name, "any", { timeout: 120000, label: "cold" });
      await sleep(1500);
      const settled = memOf(await workbench.held({ processes: true }));
      await open(workbench, folder, "small.md", "markdown", { label: "(between)" });
      const hot = await open(workbench, folder, name, "any", { timeout: 120000, label: "hot" });
      out.docs[name] = { bytes: sizeOf[name], cold, afterCold: settled, hot: { shown: hot.shown, firstScreen: hot.firstScreen, usable: hot.usable, page: hot.page } };
    }
    out.emptyBefore = empty;
    if (jsonl) {
      const name = "events.jsonl";
      await open(workbench, folder, "small.md", "markdown", { label: "(before the JSONL)" });
      const before = memOf(await workbench.held({ processes: true }));
      const clicked = performance.now();
      const cold = await open(workbench, folder, name, "data", { timeout: 120000, label: "cold" });
      const opened = memOf(await workbench.held({ processes: true }));
      let answer = null;
      for (let tries = 0; tries < 3000; tries++) {
        answer = await (await fetch(`${server.origin}/~${folder.id}/__gallery/folder/rows?doc=${folder.files[name]}&from=0&count=1`)).json();
        if (answer.done) break;
        await sleep(500);
      }
      const indexMs = ms(clicked);
      const far = Math.floor((answer.total ?? 0) * 0.73);
      const farAt = performance.now();
      const window = await (await fetch(`${server.origin}/~${folder.id}/__gallery/folder/rows?doc=${folder.files[name]}&from=${far}&count=100`)).json();
      const farMs = ms(farAt);
      await sleep(1000);
      const indexed = memOf(await workbench.held({ processes: true }));
      out.jsonl = { bytes: sizeOf[name], lines: answer?.total ?? null, indexDone: Boolean(answer?.done), cold, indexedAfterClickMs: indexMs, farWindow: { fromLine: far, ms: farMs, rows: window.rows?.length ?? null }, memory: { beforeOpen: before, afterOpen: opened, afterIndexAndWindow: indexed } };
    }
  } finally {
    await workbench.close();
    await stopServer();
    for (const name of ["md-25mb.md", "events.jsonl"]) await fs.rm(path.join(dir, name), { force: true, maxRetries: 5 }).catch(() => {});
  }
  results.large = out;
}

// ---------- run ----------
const info = { machine: await machine(), cases: CASES, hot: HOT, server: RELEASE_DIR ? `release (${RELEASE_DIR}/dist/server.mjs --worker)` : RELEASE ? "release (release/npm/dist/server.mjs --worker, built from this checkout)" : "vite dev server (npm run dev:local's, another port)", jsonlMB: JSONL_MB };
log("machine", JSON.stringify(info.machine));
try {
  const free = await fs.statfs(os.tmpdir()).then((stat) => (Number(stat.bavail) * Number(stat.bsize)) / MB, () => Infinity);
  if (CASES.includes("jsonl") && free < JSONL_MB * 2 + 512) throw new Error(`${Math.round(free)} MB free in ${os.tmpdir()}: the ${JSONL_MB} MB JSONL needs about twice that`);
  info.made = await makeFolders();
  log("folders made", JSON.stringify(info.made));
  info.quietAtStart = await quiet(30000);
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("No Chrome, Edge or Chromium found. Install one, or set GALLERY_BROWSER to its executable.");
  // networkEnabled: false: puppeteer's own sessions do not enable DevTools' Network domain either (see openWorkbench).
  browser = await puppeteer.launch({ executablePath, headless: !process.env.HEADFUL, defaultViewport: null, networkEnabled: false, args: [...BROWSER_ARGS, "--window-size=1280,900"] });
  info.browser = await browser.version();
  info.viteWarmupMs = await warmVite();
  const todo = { md: caseMarkdown, csv: caseCsv, jsonl: caseJsonl, switch: () => caseSwitch("base"), switchmix: () => caseSwitch("mix"), switchwide: () => caseSwitch("wide"), tabs: caseTabs, split: caseSplit, json10: caseJson10, logline: caseLogline, typing: caseTyping, big: caseBig, tiers: caseTiers, position: casePosition, agent: caseAgent, rootsize: caseRootsize, large: caseLarge };
  for (const name of CASES) {
    if (!todo[name]) throw new Error(`no case ${name}`);
    log("case", name);
    currentCase = name;
    const at = performance.now();
    await todo[name]();
    results[name].caseMs = round(performance.now() - at);
    results[name].blocking = blockingOf(name);
  }
  info.machine.cpuBusyPercentAtEnd = await cpuBusy();
  const output = { info, results };
  if (OUT) await fs.writeFile(OUT, `${JSON.stringify(output, null, 1)}\n`);
  console.log(JSON.stringify(output, null, 1));
} finally {
  await browser?.close().catch(() => {});
  await stopServer();
  await cleanup();
}
