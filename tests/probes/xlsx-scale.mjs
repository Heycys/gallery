// Usage: node --max-old-space-size=2048 --expose-gc tests/probes/xlsx-scale.mjs [--cases grid,wide,strings,merges,sparse,switch,grounds,checks] [--mode reader|page|both|edit]
//        [--rows 1000000] [--cols 12] [--strings 5000000] [--merges 100000] [--sheets 10] [--sheet-rows 80000] [--idle 4] [--tail 30]
//        [--times 3] [--dir <folder of the workbooks: made if a file is not there, kept when it was there>] [--keep] [--release] [--out <file.json>]
//
// The scale of the Excel viewer (X6 of the Excel work; docs/folders.md "Excel workbooks", its Performance): how long a reader waits for
// a workbook of the largest kinds and what the server holds while it has it, measured once so that the limits in
// src/formats/xlsx/index.mjs are the ones the numbers say. Not part of kit:check; writes nothing but the workbooks under --dir (a
// temporary folder, taken away unless it is --dir's and was there) and, in the page mode, a server's data folders in a temporary
// folder of their own.
//
// The workbooks (tests/fixtures/xlsx/generate.mjs, never kept in git; each made on the first run and left in --dir for the next):
//   grid     1,000,000 rows x 12 columns of every kind of cell (D1: 12 million cells)
//   wide     20 rows of 16,384 columns (the sheet's last column is XFD)
//   strings  a shared string table of 5,000,000 texts, a column of them
//   merges   100,000 merged areas
//   sparse   two cells, A1 and XFD1048576 (D2)
//   switch   10 sheets of --sheet-rows rows each (D5: the reader switches between them faster than they read)
//   grounds  1,000,000 cells with nothing in them on one ground, 10 across, beside 100,000 rows of words (one area)
//   checks   the same cells, each on another ground than the ones beside it (GROUNDS_MOST reached: the worst there is)
//
// Two ways of looking, each its own mode:
//   reader  (default) this process is the server's side: createFolderSheets over a file (src/server/folder-sheets.mjs, the pool of
//           workers behind it), asked as a page asks (joined, page, rows). Read in it: the first window (page(): the catalog, the first
//           rows), the whole sheet read, a window at the start, middle and end (median of 5) and the last window's cells, a find through
//           the whole sheet, how long the main thread was ever kept from its loop (the lag of a 10 ms timer), the process's resident
//           memory (a thread of its own reads it every 20 ms: the peak and what it came back to), its heap and the buffers outside it;
//           then the page's stream closed: the memory when the workbook is let go (the idle time is --idle seconds here, 5 minutes
//           in the server), and --tail seconds after it, with and without a garbage collection asked for. Only this mode is exact
//           about the reading itself: no server's other work (Vite, the HTTP routes) is in it.
//   page    a real server (Vite as `npm run dev:local` runs it; with --release the release's own, release/npm/dist/server.mjs, what a
//           reader runs) and Chrome driven by puppeteer-core: the workbook's page (its generated page, as the workbench puts it in a
//           frame) opened, the time to its first cells drawn (the page's own mark, data-first-screen) and to the sheet read to its end
//           (data-done, its clock started in the page), the server process's resident memory (tasklist/ps, each ~150 ms: the peak),
//           and, with the page closed and the server's idle time passed (--idle), what it came back to.
//   the switch case, in the reader mode: the reader goes through the 10 sheets one after another faster than they read (a request
//           every 15 ms); the pool's jobs ran, cancelled, workers started (D5: only the last sheet is read, the others cancelled); a
//           second view of the same workbook (a second tab) shares the store the first holds. In the page mode: Ctrl+PageDown nine times.
//
//   edit    a workbook edited (docs/folders.md "Editing a workbook", "How long"): this process is the server's side as in the reader mode,
//           writing too. The cases are those of tests/fixtures/xlsx/edit/heavy.mjs (without --cases all of them: sheets of 1 to 100 MB of
//           XML, 10,000 to 200,000 formulas, and the most the limits let through), each run --times times, every run in a process of its
//           own: the first edit after the workbook is opened (its formulas looked up), that one undone, a second edit. Of each the time,
//           the longest the main thread stood still and the most memory the process had. `ofReading` is the first edit's time over
//           that of opening and reading the same workbook in the same process a moment before: what a busy machine moves least.
//
// Every time is in milliseconds, every memory in MB. The machine's busy share (CPU) and free memory are read before and after each
// case and said in the output, because other work on the machine moves every time here (not the sizes, and not what the cancel
// leaves running). A time the plan holds to "when the machine is quiet" (D1: first window 1.5 s, read 10 s) is only to be read
// against that when the line's own `cpuBusy` says it was.
import "../unit/workspace-env.mjs";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Worker } from "node:worker_threads";
import { createFolderSheets, createSheetBudget } from "../../src/server/folder-sheets.mjs";
import { sheetPoolFacts, stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { limitsOf } from "../../src/formats/xlsx/index.mjs";
import { projectRoot, viteConfigFile } from "../../src/shared/paths.mjs";
import { ZipFileWriter } from "../fixtures/xlsx/zipwrite.mjs";
import { MAIN, REL, XML, book, esc } from "../fixtures/xlsx/book.mjs";
import { stylesOf } from "../fixtures/xlsx/colors.mjs";
import { KINDS, columnName } from "../fixtures/xlsx/generate.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const MiB = 1024 * 1024;
const CASES = String(flag("--cases", "grid,wide,strings,merges,sparse,switch")).split(",").filter(Boolean);
const MODE = flag("--mode", "reader");
const ROWS = Number(flag("--rows", 1_000_000));
const COLS = Number(flag("--cols", 12));
const STRINGS = Number(flag("--strings", 5_000_000));
const MERGES = Number(flag("--merges", 100_000));
const SHEETS = Number(flag("--sheets", 10));
const SHEET_ROWS = Number(flag("--sheet-rows", 80_000));
const IDLE = Number(flag("--idle", 4));
const TAIL = Number(flag("--tail", 30));
const OUT = flag("--out", null);
const KEEP = process.argv.includes("--keep");
const TIMES = Number(flag("--times", 3));
const RELEASE = process.argv.includes("--release");
const GIVEN_DIR = flag("--dir", null);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (number, digits = 0) => (Number.isFinite(number) ? Math.round(number * 10 ** digits) / 10 ** digits : null);
const mb = (bytes) => round(bytes / MiB, 1);
const median = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);
const log = (...args) => console.error("[xlsx-scale]", ...args);

// ---------- the machine ----------
const cpuTimes = () => os.cpus().reduce((sum, cpu) => ({ idle: sum.idle + cpu.times.idle, total: sum.total + Object.values(cpu.times).reduce((a, b) => a + b, 0) }), { idle: 0, total: 0 });
async function cpuBusy(ms = 2000) {
  const first = cpuTimes();
  await sleep(ms);
  const second = cpuTimes();
  return round((1 - (second.idle - first.idle) / (second.total - first.total)) * 100);
}
const machine = async () => ({ cpuBusy: await cpuBusy(1500), freeGB: round(os.freemem() / 2 ** 30, 1) });

// ---------- the workbooks ----------
const temporary = GIVEN_DIR ? null : await fs.mkdtemp(path.join(os.tmpdir(), "gallery-xlsx-scale-"));
const dir = GIVEN_DIR ? path.resolve(GIVEN_DIR) : path.join(temporary, "books");
await fs.mkdir(dir, { recursive: true });

// The workbook of SHEETS sheets of SHEET_ROWS rows of 8 columns each (a number, a shared string, a decimal, a date, a formula, a
// boolean, a percentage, a text), written as it is made.
async function writeSwitch(file) {
  const pool = Array.from({ length: 512 }, (_, at) => `行 ${at}`);
  const strings = `${XML}<sst xmlns="${MAIN}" count="${pool.length}" uniqueCount="${pool.length}">${pool.map((text) => `<si><t>${esc(text)}</t></si>`).join("")}</sst>`;
  const files = book({ sheets: Array.from({ length: SHEETS }, (_, at) => ({ name: `表${at + 1}`, xml: "" })), strings });
  const writer = new ZipFileWriter(file);
  try {
    for (const each of files) {
      const at = /^xl\/worksheets\/sheet(\d+)\.xml$/.exec(each.name);
      if (!at) {
        await writer.add(each.name, [Buffer.from(each.data, "utf8")]);
        continue;
      }
      await writer.add(each.name, (async function* () {
        yield `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData>`;
        let piece = "";
        for (let r = 1; r <= SHEET_ROWS; r += 1) {
          let cells = "";
          for (let col = 1; col <= 8; col += 1) {
            const ref = `${columnName(col)}${r}`;
            cells += col === 2 ? `<c r="${ref}" t="s"><v>${(r * 7 + col) % 512}</v></c>`
              : col === 5 ? `<c r="${ref}"><f>A${r}*2</f><v>${r * 2}</v></c>`
              : col === 6 ? `<c r="${ref}" t="b"><v>${r % 2}</v></c>`
              : col === 8 ? `<c r="${ref}" t="inlineStr"><is><t>${`行 ${r} 列 ${col}`}</t></is></c>`
              : `<c r="${ref}"><v>${r * col + Number(at[1])}</v></c>`;
          }
          piece += `<row r="${r}">${cells}</row>`;
          if (piece.length >= 65536) {
            yield piece;
            piece = "";
          }
        }
        yield `${piece}</sheetData></worksheet>`;
      })());
    }
  } finally {
    writer.finish();
  }
  return (await fs.stat(file)).size;
}

// 100,000 rows of a word and ten blank cells with a ground: cell format 1, or 1 and 2 in turns.
async function writeGrounds(file, checked) {
  const files = book({ sheets: [{ name: "底色", xml: "" }], styles: stylesOf([{ ground: 'rgb="FFFFF2CC"' }, { ground: 'rgb="FFE2EFDA"' }]) });
  const writer = new ZipFileWriter(file);
  try {
    for (const each of files) {
      if (!each.name.startsWith("xl/worksheets/")) {
        await writer.add(each.name, [Buffer.from(each.data, "utf8")]);
        continue;
      }
      await writer.add(each.name, (async function* () {
        yield `${XML}<worksheet xmlns="${MAIN}"><sheetData>`;
        for (let from = 1; from <= 100_000; from += 500) {
          let piece = "";
          for (let r = from; r < from + 500; r += 1) {
            let cells = `<c r="A${r}" t="inlineStr"><is><t>行 ${r}</t></is></c>`;
            for (let col = 2; col <= 11; col += 1) cells += `<c r="${columnName(col)}${r}" s="${checked ? 1 + ((r + col) % 2) : 1}"/>`;
            piece += `<row r="${r}">${cells}</row>`;
          }
          yield piece;
        }
        yield "</sheetData></worksheet>";
      })());
    }
  } finally {
    writer.finish();
  }
  return (await fs.stat(file)).size;
}

const KIND_FILE = {
  grid: { name: `grid-${ROWS}x${COLS}.xlsx`, make: (file) => KINDS.grid.make(file, { rows: ROWS, cols: COLS }) },
  wide: { name: "wide-20x16384.xlsx", make: (file) => KINDS.wide.make(file, {}) },
  strings: { name: `strings-${STRINGS}.xlsx`, make: (file) => KINDS.strings.make(file, { strings: STRINGS }) },
  merges: { name: `merges-${MERGES}.xlsx`, make: (file) => KINDS.merges.make(file, { merges: MERGES }) },
  sparse: { name: "sparse-corners.xlsx", make: (file) => KINDS.sparse.make(file) },
  switch: { name: `switch-${SHEETS}x${SHEET_ROWS}.xlsx`, make: writeSwitch },
  grounds: { name: "grounds-100000x10.xlsx", make: (file) => writeGrounds(file, false) },
  checks: { name: "checks-100000x10.xlsx", make: (file) => writeGrounds(file, true) },
};
const made = new Set();
async function workbookOf(kind) {
  const spec = KIND_FILE[kind];
  if (!spec) throw new Error(`no such case: ${kind} (${Object.keys(KIND_FILE).join(", ")})`);
  const file = path.join(dir, spec.name);
  const there = await fs.stat(file).catch(() => null);
  if (there?.size) return { file, size: there.size, makeMs: 0 };
  const began = performance.now();
  const size = await spec.make(file);
  made.add(file);
  return { file, size, makeMs: round(performance.now() - began) };
}

// ---------- the process's memory, from a thread of its own (the main thread is busy while it reads) ----------
function sampler(every = 20) {
  const buffer = new SharedArrayBuffer(16);
  const cells = new Float64Array(buffer);
  const worker = new Worker(`const { workerData: { buffer, every } } = require("node:worker_threads"); const cells = new Float64Array(buffer);
setInterval(() => { const rss = process.memoryUsage.rss(); cells[0] = rss; if (rss > cells[1]) cells[1] = rss; }, every);`, { eval: true, workerData: { buffer, every } });
  worker.unref();
  return { now: () => cells[0], peak: () => cells[1], reset: () => { cells[1] = cells[0]; }, stop: () => worker.terminate() };
}
// How long the main thread was kept from its loop: a timer of 10 ms, the longest it came late and the 95th of the lates.
function lagWatch() {
  const lates = [];
  let last = performance.now();
  const timer = setInterval(() => {
    const at = performance.now();
    lates.push(Math.max(0, at - last - 10));
    last = at;
  }, 10);
  return {
    stop() {
      clearInterval(timer);
      const sorted = lates.sort((a, b) => a - b);
      return { max: round(sorted.at(-1) ?? 0), p95: round(sorted[Math.floor(sorted.length * 0.95)] ?? 0), n: sorted.length };
    },
  };
}
const heapOf = () => {
  const use = process.memoryUsage();
  return { heapMB: mb(use.heapUsed), buffersMB: mb(use.arrayBuffers), rssMB: mb(use.rss) };
};
const collect = () => {
  if (typeof globalThis.gc === "function") {
    globalThis.gc();
    globalThis.gc();
  }
};

// ---------- the reader mode ----------
const limitsFor = () => limitsOf({ GALLERY_SHEET_IDLE: String(IDLE * 1000) });
const TEXT_FOR = { grid: "行 7", wide: "", strings: "#4999999", merges: "merged 99999", sparse: "", switch: "行 79999", grounds: "行 99999", checks: "行 99999" };

async function readerCase(kind) {
  const { file, size, makeMs } = await workbookOf(kind);
  const before = await machine();
  collect();
  await sleep(300);
  const out = { kind, file: path.basename(file), fileMB: mb(size), makeMs, machine: { before } };
  const budget = createSheetBudget();
  const told = [];
  let streamOpen = true; // the page's stream (the runtime's listeners): open until the page is closed
  // Time only the server's synchronous GC after a large release. Exclude our own two explicit collections below.
  // With --expose-gc this is the same collector as the server's. Without the flag leave its default hook in place.
  const pauses = typeof globalThis.gc === "function" ? [] : null;
  const sheets = createFolderSheets({
    fileOf: () => file, say: (_id, line) => told.push(line), listening: () => streamOpen, limits: limitsFor(), budget,
    collect: pauses ? () => {
      const start = performance.now();
      globalThis.gc();
      pauses.push(round(performance.now() - start, 2));
    } : undefined,
  });
  const memory = sampler();
  await sleep(100);
  const base = memory.now();
  out.baseMB = mb(base);
  memory.reset();
  const docId = `scale-${kind}`;
  const view = `v-${kind}`;
  const lag = lagWatch();
  const began = performance.now();
  sheets.joined(docId, view);
  const first = await sheets.page(docId, { view });
  out.firstMs = round(performance.now() - began);
  out.firstRows = first?.window?.rows?.length ?? 0;
  out.firstDone = first?.window?.sheet?.done ?? null;
  out.sheetIndex = first?.sheet ?? null;
  if (first?.problem) {
    out.problem = first.problem;
    sheets.close();
    return out;
  }
  // The windows a page asks while the sheet reads: its first block again and again (how long each takes while the batches arrive).
  const polls = [];
  let facts = first.window?.sheet;
  while (!facts?.done) {
    const asked = performance.now();
    const [, body] = await sheets.rows(docId, { sheet: first.sheet, from: 0, to: 39, view });
    polls.push(performance.now() - asked);
    facts = body.sheet;
    if (performance.now() - began > 120_000) break;
    await sleep(60);
  }
  out.readMs = round(performance.now() - began);
  out.done = facts?.done === true;
  out.degraded = facts?.degraded ?? null;
  out.shownRows = facts?.rows ?? null;
  out.cols = facts?.extent?.cols ?? null;
  out.polls = { n: polls.length, medianMs: round(median(polls), 1), maxMs: round(Math.max(0, ...polls), 1) };
  out.peakMB = mb(memory.peak());
  out.peakAddedMB = mb(memory.peak() - base);
  out.heldMB = mb(sheets.held());
  out.afterRead = heapOf();
  // Windows: the start, the middle and the end of what is shown; a wide sheet's columns far right.
  const rowsShown = facts?.rows ?? 0;
  const windows = [];
  const spots = [{ at: "start", from: 0 }, { at: "middle", from: Math.floor(rowsShown / 2) }, { at: "end", from: Math.max(0, rowsShown - 40) }];
  const wideSpots = kind === "wide" || kind === "sparse" ? [{ at: "left", c0: 0 }, { at: "right", c0: 16000, c1: 16383 }] : [{ at: "left", c0: 0 }];
  for (const spot of spots) {
    for (const column of wideSpots) {
      const times = [];
      let cells = 0;
      for (let rep = 0; rep < 5; rep += 1) {
        const asked = performance.now();
        const [, body] = await sheets.rows(docId, { sheet: first.sheet, from: spot.from, to: spot.from + 39, c0: column.c0 ?? 0, c1: column.c1 ?? null, view });
        times.push(performance.now() - asked);
        cells = (body.rows ?? []).reduce((sum, each) => sum + each.cells.length, 0);
      }
      windows.push({ at: wideSpots.length > 1 ? `${spot.at}/${column.at}` : spot.at, ms: round(median(times), 1), cells });
    }
  }
  out.windows = windows;
  const cellAsked = performance.now();
  await sheets.cell(docId, { sheet: first.sheet, r: Math.max(0, rowsShown - 1), c: 0, view });
  out.cellMs = round(performance.now() - cellAsked, 1);
  // A find through the whole sheet (a text that is in it): asked again as the page asks until it is done.
  if (TEXT_FOR[kind]) {
    const asked = performance.now();
    let answer = null;
    let requests = 0;
    do {
      answer = (await sheets.find(docId, { sheet: first.sheet, q: TEXT_FOR[kind], view, after: 0 }))[1];
      requests += 1;
    } while (!answer.done && performance.now() - asked < 120_000);
    out.find = { q: TEXT_FOR[kind], ms: round(performance.now() - asked), requests, hits: answer.total, done: answer.done, capped: answer.capped };
  }
  out.peakAllMB = mb(memory.peak());
  out.peakAllAddedMB = mb(memory.peak() - base);
  out.lag = lag.stop();
  out.stream = { progress: told.filter((line) => line.includes('"progress"')).length, problems: told.filter((line) => line.includes('"problem"')).length };
  out.pool = sheetPoolFacts();
  // The page's stream closed: the workbook let go after its idle time; the memory then, and with a collection asked for.
  streamOpen = false;
  sheets.left(docId, view);
  const left = performance.now();
  while (sheets.facts().books.length && performance.now() - left < (IDLE + 30) * 1000) await sleep(100);
  out.releaseMs = round(performance.now() - left);
  out.released = sheets.facts().books.length === 0 && sheets.held() === 0;
  out.releasedHeldMB = mb(sheets.held());
  const natural = [];
  for (const second of [1, 5, 15, TAIL].filter((each, at, all) => each <= TAIL && all.indexOf(each) === at)) {
    await sleep(Math.max(0, left + out.releaseMs + second * 1000 - performance.now()));
    natural.push({ afterSeconds: second, rssMB: mb(memory.now()), addedMB: mb(memory.now() - base) });
  }
  out.afterRelease = natural;
  out.releaseGcMs = pauses?.slice() ?? null;
  collect();
  await sleep(500);
  out.afterCollect = { rssMB: mb(memory.now()), addedMB: mb(memory.now() - base), buffersMB: heapOf().buffersMB };
  // …and with the pool's workers ended (a worker idle keeps its own heap for WORKER_IDLE): what is the process's alone.
  stopSheetPool();
  await sleep(1000);
  out.afterWorkersEnded = { rssMB: mb(memory.now()), addedMB: mb(memory.now() - base) };
  out.machine.after = await machine();
  memory.stop();
  sheets.close();
  return out;
}

// The switch (D5): the reader goes through the SHEETS sheets one after another, a request every 15 ms (each sheet reads for longer
// than that): the jobs the pool ran, and cancelled; the store a second tab shares.
async function switchCase() {
  const { file, size, makeMs } = await workbookOf("switch");
  const before = await machine();
  collect();
  await sleep(300);
  const out = { kind: "switch", file: path.basename(file), fileMB: mb(size), makeMs, sheets: SHEETS, sheetRows: SHEET_ROWS, machine: { before } };
  const sheets = createFolderSheets({ fileOf: () => file, say: () => {}, listening: () => true, limits: limitsFor(), budget: createSheetBudget() }); // (a stream open all through)
  const memory = sampler();
  await sleep(100);
  const base = memory.now();
  memory.reset();
  const docId = "scale-switch";
  const view = "tab-1";
  const poolBefore = sheetPoolFacts();
  sheets.joined(docId, view);
  const began = performance.now();
  const first = await sheets.page(docId, { view });
  out.firstMs = round(performance.now() - began);
  // One reader to a sheet in turn, not waiting for the one before (a page switches before the answer comes).
  const asks = [];
  for (let at = 1; at < SHEETS; at += 1) {
    asks.push(sheets.rows(docId, { sheet: at, from: 0, to: 39, view }));
    await sleep(15);
  }
  await Promise.all(asks);
  out.switchedMs = round(performance.now() - began);
  // …then the last one read to its end.
  let facts = null;
  for (let tries = 0; tries < 1200; tries += 1) {
    facts = (await sheets.rows(docId, { sheet: SHEETS - 1, from: 0, to: 39, view }))[1].sheet;
    if (facts?.done) break;
    await sleep(50);
  }
  out.lastDone = facts?.done === true;
  out.lastRows = facts?.rows ?? null;
  out.readMs = round(performance.now() - began);
  const held = sheets.facts();
  out.sheetsHeld = held.books.flatMap((each) => each.sheets.map((sheet) => ({ index: sheet.index, state: sheet.state, bytesMB: mb(sheet.bytes) })));
  out.heldMB = mb(sheets.held());
  // A second tab on the same sheet: one store.
  sheets.joined(docId, "tab-2");
  await sheets.rows(docId, { sheet: SHEETS - 1, from: 0, to: 39, view: "tab-2" });
  const twice = sheets.facts();
  out.secondTab = { sheetsHeld: twice.books[0]?.sheets.length ?? 0, heldMB: mb(sheets.held()) };
  const poolAfter = sheetPoolFacts();
  out.pool = { started: poolAfter.started - poolBefore.started, ran: poolAfter.ran - poolBefore.ran, cancelled: poolAfter.cancelled - poolBefore.cancelled, timedOut: poolAfter.timedOut - poolBefore.timedOut, failed: poolAfter.failed - poolBefore.failed, workers: poolAfter.workers, waiting: poolAfter.waiting };
  out.peakAddedMB = mb(memory.peak() - base);
  out.machine.after = await machine();
  memory.stop();
  sheets.close();
  return out;
}

// ---------- the page mode ----------
const run = (command, args) => new Promise((resolve) => execFile(command, args, { encoding: "utf8", windowsHide: true, maxBuffer: 16 * MiB }, (_error, stdout) => resolve(String(stdout ?? ""))));
// A process's resident memory in MB as the system says it (Windows: tasklist's working set), null where it cannot be read.
async function rssOf(pid) {
  if (process.platform === "win32") {
    const kb = Number((await run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"])).trim().split('","').pop()?.replace(/[^\d]/g, ""));
    return kb ? round(kb / 1024, 1) : null;
  }
  const kb = Number((await run("ps", ["-o", "rss=", "-p", String(pid)])).trim());
  return kb ? round(kb / 1024, 1) : null;
}
function rssWatch(pid, every = 100) {
  const points = [];
  let running = true;
  const loop = (async () => {
    while (running) {
      const at = performance.now();
      const value = await rssOf(pid);
      if (value !== null) points.push([at, value]);
      await sleep(every);
    }
  })();
  return {
    points,
    last: () => points.at(-1)?.[1] ?? null,
    peak: (from = 0) => Math.max(0, ...points.filter(([at]) => at >= from).map(([, value]) => value)),
    async stop() {
      running = false;
      await loop;
    },
  };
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
  for (let port = Number(range[1]); port <= Number(range[2]); port += 1) if ((await listenOn(port)) !== null) return port;
  throw new Error(`No free port in GALLERY_TEST_PORTS (${process.env.GALLERY_TEST_PORTS})`);
}

async function startServer(root) {
  const port = await freePort();
  const area = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-xlsx-scale-server-"));
  const dirs = Object.fromEntries(["data", "home", "assets", "trash", "tmp", "cache"].map((name) => [name, path.join(area, name)]));
  for (const each of Object.values(dirs)) await fs.mkdir(each, { recursive: true });
  const env = {
    ...process.env, TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash,
    GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_VITE_CACHE_DIR: dirs.cache, GALLERY_SHEET_IDLE: String(IDLE * 1000),
  };
  const releaseServer = path.join(projectRoot, "release", "npm", "dist", "server.mjs");
  if (RELEASE && !(await fs.stat(releaseServer).catch(() => null))) throw new Error(`--release: no ${releaseServer} (node src/cli/release-build.mjs makes it)`);
  const args = RELEASE ? [releaseServer, "--port", String(port), "--worker"] : [path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"), "--config", viteConfigFile, "--host", "127.0.0.1", "--port", String(port), "--strictPort"];
  const child = spawn(process.execPath, args, { cwd: RELEASE ? dirs.tmp : projectRoot, env, stdio: ["ignore", "pipe", "pipe"] });
  const output = [];
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  for (let tries = 0; ; tries += 1) {
    if (await fetch(`http://127.0.0.1:${port}/`).then((response) => response.ok, () => false)) break;
    if (child.exitCode !== null || tries > 600) {
      child.kill();
      throw new Error(`The server did not start:\n${output.join("")}`);
    }
    await sleep(200);
  }
  const origin = `http://127.0.0.1:${port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((response) => response.json());
  const added = await post("folder-add", { path: root, after: "docs" });
  if (!added.id) throw new Error(`folder-add ${root}: ${JSON.stringify(added)}`);
  const files = {};
  const tree = await (await fetch(`${origin}/~${added.id}/__gallery/folder/tree?dir=`)).json();
  for (const doc of tree.documents ?? []) files[doc.path] = doc.id;
  return {
    origin, pid: child.pid, folder: added.id, files,
    async stop() {
      if (child.exitCode === null) child.kill();
      await exited;
      await fs.rm(area, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    },
  };
}

async function pageCase(server, browser, kind) {
  const { file, size, makeMs } = await workbookOf(kind);
  const name = path.basename(file);
  const out = { kind, file: name, fileMB: mb(size), makeMs, machine: { before: await machine() } };
  // The file was made after the folder was registered: the folder reads again.
  let id = server.files[name];
  if (!id) {
    const tree = await (await fetch(`${server.origin}/~${server.folder}/__gallery/folder/tree?dir=`)).json();
    for (const doc of tree.documents ?? []) server.files[doc.path] = doc.id;
    id = server.files[name];
  }
  if (!id) throw new Error(`the server lists no ${name}`);
  const before = (await rssOf(server.pid)) ?? 0;
  out.serverBaseMB = before;
  const watch = rssWatch(server.pid);
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.evaluateOnNewDocument(() => {
    window.__marks = { first: null, done: null, status: [] };
    const look = () => {
      const view = document.querySelector(".sv");
      if (!view) return;
      const at = performance.now();
      if (window.__marks.first === null && document.querySelectorAll(".sv-cell span").length > 0) window.__marks.first = at;
      const status = document.querySelector(".sv-status")?.textContent ?? "";
      if (status && window.__marks.status.at(-1)?.[1] !== status) window.__marks.status.push([Math.round(at), status]);
      if (window.__marks.done === null && view.dataset.done === "1") window.__marks.done = at;
    };
    setInterval(look, 20);
  });
  const url = `${server.origin}/~${server.folder}/generated/${id}.html`;
  const began = performance.now();
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const marks = await page.waitForFunction(() => (window.__marks.done !== null ? window.__marks : false), { timeout: 150_000, polling: 100 }).then((handle) => handle.jsonValue()).catch(async () => ({ ...(await page.evaluate(() => window.__marks).catch(() => ({}))), timedOut: true }));
  out.firstScreenMs = marks.first === null || marks.first === undefined ? null : round(marks.first);
  out.readMs = marks.done === null || marks.done === undefined ? null : round(marks.done);
  out.pageToDoneMs = round(performance.now() - began);
  out.timedOut = marks.timedOut === true;
  out.statusSeen = (marks.status ?? []).filter((each, at, all) => at < 3 || at === all.length - 1).map(([ms, text]) => `${ms} ms: ${text}`);
  out.cells = await page.evaluate(() => document.querySelectorAll(".sv-cell").length).catch(() => null);
  out.pagePaint = await page.evaluate(() => ({ firstScreen: Number(document.documentElement.dataset.firstScreen ?? NaN) })).catch(() => null);
  if (kind === "switch") {
    // Ctrl+PageDown nine times a little apart: the sheets go by faster than they read.
    await page.evaluate(() => (document.querySelector(".sv-cell") ?? document.body).click());
    const switched = performance.now();
    for (let at = 1; at < SHEETS; at += 1) {
      await page.keyboard.down("Control");
      await page.keyboard.press("PageDown");
      await page.keyboard.up("Control");
      await sleep(30);
    }
    await page.waitForFunction(() => document.querySelector(".sv")?.dataset.done === "1", { timeout: 60_000, polling: 100 }).catch(() => {});
    out.switch = { ms: round(performance.now() - switched), status: await page.evaluate(() => document.querySelector(".sv-status")?.textContent ?? "") };
  }
  await sleep(500);
  out.serverPeakMB = watch.peak();
  out.serverPeakAddedMB = round(watch.peak() - before, 1);
  out.serverAtDoneMB = watch.last();
  await context.close();
  const closed = performance.now();
  const tail = [];
  for (const second of [IDLE + 2, IDLE + 10, IDLE + TAIL].filter((each, at, all) => all.indexOf(each) === at)) {
    await sleep(Math.max(0, closed + second * 1000 - performance.now()));
    tail.push({ afterSeconds: second, serverMB: watch.last(), addedMB: round(watch.last() - before, 1) });
  }
  out.afterClose = tail;
  await watch.stop();
  out.machine.after = await machine();
  return out;
}

// ---------- the edit mode ----------
async function heavyOf(name) {
  const file = path.join(dir, `edit-${name}.xlsx`);
  if (!(await fs.stat(`${file}.json`).catch(() => null))) {
    const { heavy } = await import("../fixtures/xlsx/edit/heavy.mjs");
    const { bytes, ...said } = heavy(name);
    await fs.writeFile(file, bytes);
    await fs.writeFile(`${file}.json`, JSON.stringify(said));
    made.add(file);
    made.add(`${file}.json`);
  }
  return { file, ...JSON.parse(await fs.readFile(`${file}.json`, "utf8")) };
}
// One run, in a process of its own (the edit mode starts it): its line of numbers.
async function editRun(name) {
  const { openDesk } = await import("../fixtures/xlsx/edit/desk.mjs");
  const { file, sheet, words } = await heavyOf(name);
  const bytes = await fs.readFile(file);
  const area = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-xlsx-edit-"));
  const memory = sampler();
  const watched = async (work) => {
    memory.reset();
    const lag = lagWatch();
    const began = performance.now();
    const answer = await work();
    const ms = round(performance.now() - began);
    await sleep(30);
    return { ms, longest: lag.stop().max, peakMB: mb(memory.peak()), ...(answer?.ok === false ? { refused: answer.reason } : {}), answer };
  };
  const out = { name, fileMB: mb(bytes.length), machine: await machine() };
  try {
    let desk;
    out.reading = await watched(async () => {
      desk = await openDesk(path.join(area, "one"), bytes);
      for (const { index } of (await desk.sheets.page("doc", { view: "one" })).book.sheets) await desk.window(index);
    });
    out.first = await watched(() => desk.type(sheet, words));
    const { back, uncalculated } = out.first.answer;
    out.ofReading = round(out.first.ms / out.reading.ms, 1);
    out.left = uncalculated?.count ?? null;
    out.undo = back ? await watched(() => desk.step(back)) : null;
    out.second = out.first.answer.ok ? await watched(() => desk.type(sheet, { [Object.keys(words)[0]]: "11" })) : null;
    for (const each of [out.reading, out.first, out.undo, out.second]) if (each) delete each.answer;
    desk.sheets.close();
  } finally {
    memory.stop();
    stopSheetPool();
    await fs.rm(area, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
  return out;
}
async function editCase(name) {
  await heavyOf(name);
  const runs = [];
  for (let at = 0; at < TIMES; at += 1) {
    const said = await new Promise((resolve) => execFile(process.execPath, ["--max-old-space-size=2048", process.argv[1], "--mode", "edit-one", "--cases", name, "--dir", dir], { encoding: "utf8", windowsHide: true, maxBuffer: 16 * MiB }, (error, stdout, stderr) => resolve({ error, stdout, stderr })));
    if (said.error) throw new Error(`${name}: ${said.stderr}`);
    runs.push(JSON.parse(said.stdout));
  }
  const over = (step, what, how) => (runs.some((run) => run[step]) ? how(runs.map((run) => run[step]?.[what]).filter(Number.isFinite)) : null);
  const middle = (step) => ({ ms: over(step, "ms", median), longest: over(step, "longest", (list) => Math.max(...list)), peakMB: over(step, "peakMB", (list) => Math.max(...list)) });
  return { name, fileMB: runs[0].fileMB, refused: runs[0].first.refused ?? null, left: runs[0].left, reading: middle("reading"), first: middle("first"), ofReading: median(runs.map((run) => run.ofReading)), undo: middle("undo"), second: middle("second"), machine: { cpuBusy: runs.map((run) => run.machine.cpuBusy), freeGB: runs.map((run) => run.machine.freeGB) } };
}

// ---------- the report ----------
const results = { when: new Date().toISOString(), node: process.version, mode: MODE, cases: CASES, machine: { cpus: os.cpus().length, totalGB: round(os.totalmem() / 2 ** 30, 1) }, reader: [], page: [], edit: [] };
const cleanup = async () => {
  stopSheetPool();
  if (KEEP) return log(`kept: ${temporary ?? dir}`);
  if (temporary) await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  else for (const file of made) await fs.rm(file, { force: true }).catch(() => {});
};
if (MODE === "edit-one") {
  console.log(JSON.stringify(await editRun(CASES[0])));
  process.exit(0);
}
try {
  if (MODE === "edit") {
    const { HEAVY } = await import("../fixtures/xlsx/edit/heavy.mjs");
    for (const name of process.argv.includes("--cases") ? CASES : Object.keys(HEAVY)) {
      const result = await editCase(name);
      results.edit.push(result);
      log(JSON.stringify(result));
    }
  }
  if (MODE === "reader" || MODE === "both") {
    for (const kind of CASES) {
      log(`reader: ${kind}`);
      const result = kind === "switch" ? await switchCase() : await readerCase(kind);
      results.reader.push(result);
      log(JSON.stringify(result));
    }
  }
  if (MODE === "page" || MODE === "both") {
    const { default: puppeteer } = await import("puppeteer-core");
    const { findBrowser } = await import("../../src/transfer/browser.mjs");
    for (const kind of CASES) await workbookOf(kind);
    // A server of its own for each (the memory one leaves is not the base of the next).
    const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", "--window-size=1280,900"] });
    try {
      for (const kind of CASES) {
        log(`page: ${kind}`);
        const server = await startServer(dir);
        try {
          const result = await pageCase(server, browser, kind);
          results.page.push(result);
          log(JSON.stringify(result));
        } finally {
          await server.stop();
        }
      }
    } finally {
      await browser.close().catch(() => {});
    }
  }
} finally {
  await cleanup();
}
const text = JSON.stringify(results, null, 2);
if (OUT) await fs.writeFile(OUT, text);
console.log(text);
process.exit(0);
