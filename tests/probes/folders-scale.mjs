// Usage: node tests/probes/folders-scale.mjs [--case default|az|wide|unrelated|names|shapes (several: a,b)] [--docs 5000] [--folders 100] [--json 0] [--keep]
//   az:        [--az-dirs 20001] [--timeout 60]
//   wide:      [--wide 6001,50001] [--kind md,py]
//   unrelated: [--tiers 10000,40000,160000] [--huge] [--target 100] [--watch]
//   names:     [--names-py 6001]
//   shapes:    [--shape project,desktop,flat] [--part scan,runtime] [--scale 1] [--from <another checkout>]
//   any:       [--runs 1] [--fresh] [--cache <folder>] [--heap 2048] [--min-free 8] [--floor 4] [--quiet 65]
//
// The scale probe of local folders (stage P1b; the file tree's plan of 0.5.2, 3.1). Without --case, the first one below, as it always was.
//
// default: a synthetic
// folder of --docs Markdown files in --folders folders (a level and a level below it), each a page or two of headings,
// paragraphs, lists, links, a table and now and then an HTML block, added through a real server, timing what the reader waits for: 添加文件夹…'s preview and its add, the column's first level (the folder read whole as its runtime
// starts; since C1 its first answer may be the registry's, `pending`: then also how long until it is whole, firstLevelWhole) and a folder opened, a document's page (its first and a second time), and 搜索文档: the first answer (the
// index starting), the whole folder read into the index, a search once it is, and after the server starts again (the
// index kept by each file's size and time: no file read). Writes nothing outside a temporary folder; not part of
// kit:check.
// --json N (MF-1 of the multi-format work): N small .json files besides, spread over the same folders (a
// plain text format, listed and searched as the notes are), and the FileRegistry's database (files.db) measured;
// then JSON hidden (文件夹设置's 显示的格式) and the first level and a folder read again.
//
// The cases below are the baselines the file tree's steps are set against (3.1 of that plan). Each runs the
// folder's runtime in a process of its own (a child of this one, `--heap` MB of heap, `--expose-gc`: one tier of one case a process,
// so that the resident memory, the longest block of the event loop and the writes of the registry are that tier's alone), behind a
// server of its own (the tests' way: tests/unit/folder-env.mjs, folder-early.mjs), the data folder, the assets folder and 我的文档 temporary ones.
// The registry is wrapped in a Proxy counting `records()` (how many times the whole registry of the folder is copied, and how many
// records are copied), `fs.stat`, `fs.lstat`, `readdir` and `readFile` are counted, the writes of the registry are counted (the number
// its database gives each: src/server/registry-db.mjs seqOf; until 0.5.3 the renames of files.json), and the event loop is watched by a 10 ms timer (the longest block, the blocks past 50 ms) and
// `monitorEventLoopDelay`. Every time is a wall time of the client in this process, an HTTP request included (about 1 ms of it).
//   az:        folder A holds --az-dirs empty folders (20,001: past the 20,000 of the scan) and A/first.md, folder Z holds Z/last.md. Three reads,
//              each timed from the runtime made: `restart` (the registry first learns the two documents, a read with A's folders passed over
//              by a .gitignore taken away after; then the folder is read in full as a restart reads it: no record may be lost,
//              `missingRecords` 0), `added` (a registry of nothing: the folder as it is added, nothing located: does the tree list Z by
//              itself) and `located` (the same, Z/last.md located the moment the root level is read). Per read: the root level's first answer
//              (`rootFirstMs`), its first answer that is no longer the registry's alone (`rootReadMs`: not `pending`, and where the answer says
//              `coverage.direct`, complete), Z listed in it by a definitive answer (`zListedMs`, null: never within --timeout seconds;
//              `zSeenWhilePending`: listed by the registry's answer alone; `zListedAfterRootMs`, the plan's 2 s), Z's level listing last.md
//              (`zFileMs`), the path Z/last.md located (`zLocateMs` once the root level is read, `zLocateEarlyMs` the moment the runtime is open,
//              restart's only, `zLocateAfterReadyMs`), the read's end (`readyMs`), the coverage and its reasons at the end (the root's `tree`
//              answer), the root's rows, and the records marked missing (`missingRecords`, `lastMdState`).
//   wide:      one level of --wide files (6001, 50001), --kind md (documents of the folder: 文档's level) or py (no document: 全部文件's
//              alone). Times and bytes of the level's first answer, of its answer once the folder is read (`tree`, five asks), of 全部文件's
//              (`entries`, five asks: rows, cut, more), and the pages route (folder/level, folder/first: 052-ft4-pages) of each view
//              that answers (a level of py files is none of 文档's): the first page cold (its snapshot made: 全部文件's level read whole)
//              and again, the last page, the last row found by its key, every key at once (fields=keys), the RSS after; the first document.
//   unrelated: the target level p0/d0 of --target (100) documents and --tiers other documents in other branches (leaves of 100, 100 leaves
//              to a branch). Per tier: the first read (`readyMs`, the loop's longest block and blocks past 50 ms in it, the registry's writes,
//              the stat calls), the target level asked first while it reads, then 20 times (`treeP50Ms`, `treeP95Ms`, the whole-registry
//              copies and the records copied per request, the stat calls per request), the root level, an external write to the target level
//              and to a far branch told to the runtime as its watcher would (`noticed`: the wall time to the workbench's being told, `onTree`;
//              --watch: the real watcher's news instead, the write itself to onTree), the peak resident memory, and the memory after a collection.
//              --huge adds the 360,000 tier (the report's; --heap 4096 for it).
//   names:     the 2.1 sample of the problem record: 10,002 Markdown files (A/pack000..099/memoPPP-NNN.md and two at the root) and 6,002
//              Python files (B/file00000..06000.py and script.py), added to a real server, 全部文件 on (`all=<folder id>`): quick open's
//              answers for the full names file00008.py, file06000.py and the deep note memo099-099.md (also by its whole path): whether
//              the file is among the results, its rank, the first answer's time and the time until it is no longer `pending`, `cut`,
//              `more`, and the folder's state in `roots` (2.1 of the 0.5.2 file tree). Set GALLERY_ASSETS_DIR and GALLERY_NO_PACKS=1 for it.
//   shapes:    whole folders as people add them (lf-whole of 0.5.4, docs/folders.md "Scanning"), every name made up, every file empty:
//              project, a project full of runs (32,680 folders, 58,720 files: four batches of 2,658 cases side by side, a few folders a case,
//              data files beside logs, four levels of 2,534 files), desktop, a whole desktop (100,000 folders, 300,000 files: forty projects
//              of code, notes, pictures and data, a few levels deep), flat, one folder of 100,000 files. --scale 0.1 makes a tenth of each.
//              --part scan: scanFolder alone (ms, the folders and files found, those not read, the longest block, the heap after a collection
//              with its answer held, and with it let go); runtime: the folder's runtime made on it (ready, the longest block, what the reads
//              did not reach, the heap after a collection), then quick open's names over all its files (how long until all of them are asked,
//              the heap after, a query's time). --from: the src/ of another checkout measured (the numbers before a change).
// A sample is made once and kept in <tmp>/gallery-probe-<case>-<n> (--cache another folder; --fresh makes it again; 160,000 documents
// are a few minutes' work once, then 45 s per 160,000 files); a probe never writes into one beyond a few files named probe-write-*,
// taken away as it ends. --runs N runs each one N times and gives their median beside them (the machine's load is said in each run's
// `cpuBusy`: measure when it is quiet). The child of a run waits for --min-free GB of free memory (8) for a minute, then --floor GB (4) suffice (15 minutes at most), and for the processor's busy share to be under --quiet per cent (65; 3 minutes at most). Not part of kit:check.
import "../unit/workspace-env.mjs";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { connect, seqOf, storeFile } from "../../src/server/registry-db.mjs";
import { shapeOf } from "./shapes.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const has = (name) => process.argv.includes(name);
const list = (value) => String(value).split(",").map((each) => each.trim()).filter(Boolean);
const numbers = (value) => list(value).map(Number);
const keep = has("--keep");
const FRESH = has("--fresh");
const CACHE = flag("--cache", os.tmpdir());
const HEAP = Number(flag("--heap", 2048));
const RUNS = Math.max(1, Number(flag("--runs", 1)));
const MIN_FREE = Number(flag("--min-free", 8));
const FLOOR = Number(flag("--floor", 4));
const QUIET = Number(flag("--quiet", 65));
const SELF = fileURLToPath(import.meta.url);
const ROLE = flag("--role", "main");

const MB = 1024 * 1024;
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values) => {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const percentile = (values, share) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * share) - 1))] : null;
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const pad = (value, width) => String(value).padStart(width, "0");

// ---------- the machine ----------
// How busy the processor was over the next `ms`, as a share of all its cores (the numbers say a time past its line may be the machine's).
function cpuTimes() {
  let busy = 0;
  let total = 0;
  for (const { times } of os.cpus()) {
    const all = times.user + times.nice + times.sys + times.idle + times.irq;
    total += all;
    busy += all - times.idle;
  }
  return { busy, total };
}
async function cpuBusy(ms = 800) {
  const before = cpuTimes();
  await sleep(ms);
  const after = cpuTimes();
  return round(((after.busy - before.busy) / Math.max(1, after.total - before.total)) * 100, 0);
}
// A process of the probe (2 GB of heap at most, one at a time) is let start once --min-free GB are free; the machine shared with other
// sessions' tests often sits a little under that, so after a minute 4 GB (--floor) are enough, and below them it waits up to 15 minutes.
async function waitForMemory() {
  const started = Date.now();
  const free = () => os.freemem() / 1024 ** 3;
  while (Date.now() - started < 15 * 60 * 1000 && (free() < FLOOR || (free() < MIN_FREE && Date.now() - started < 60 * 1000))) await sleep(5000);
  return round(free(), 1);
}
// Measuring wants a quiet machine: the processor's busy share (over a second) below --quiet per cent, waited for 3 minutes at most (the share
// is in the run's own numbers either way: cpuBusyBefore, cpuBusyAfter).
async function waitForQuiet() {
  const started = Date.now();
  let busy = await cpuBusy(1000);
  while (busy > QUIET && Date.now() - started < 3 * 60 * 1000) {
    await sleep(5000);
    busy = await cpuBusy(1000);
  }
  return { cpuBusyAtSpawn: busy, quietWaitedS: Math.round((Date.now() - started) / 1000) };
}

// ---------- the samples (made once, kept) ----------
async function writeAll(items, { concurrency = 96, label = "" } = {}) {
  let next = 0;
  let done = 0;
  const dirs = new Set();
  for (const [file, text] of items) dirs.add(text === null ? file : path.dirname(file)); // (null: a folder of nothing yet)
  const pending = [...dirs];
  await Promise.all(Array.from({ length: 64 }, async () => {
    for (;;) {
      const dir = pending.pop();
      if (dir === undefined) return;
      await fs.mkdir(dir, { recursive: true });
    }
  }));
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (;;) {
      const at = next++;
      if (at >= items.length) return;
      if (items[at][1] !== null) await fs.writeFile(items[at][0], items[at][1]);
      if (++done % 20000 === 0) console.error(`  ${label}: ${done} of ${items.length} files made`);
    }
  }));
}
// A sample of the named kind: made by `make(root)` once, then kept (`done.json` says it is whole; a half made one is made again). Another probe
// making the same one waits (a lock beside it, taken back after 30 minutes).
async function sampleOf(name, make) {
  const dir = path.join(CACHE, `gallery-probe-${name}`);
  const done = path.join(dir, "done.json");
  const lock = `${dir}.lock`;
  const kept = async () => (await exists(done) ? { root: path.join(dir, "root"), dir, ...JSON.parse(await fs.readFile(done, "utf8")), reused: true } : null);
  if (FRESH && !(await exists(lock))) await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  let have = await kept();
  if (have) return have;
  for (;;) {
    try {
      await fs.mkdir(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      have = await kept();
      if (have) return have;
      const age = Date.now() - (await fs.stat(lock).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs;
      if (age > 30 * 60 * 1000) await fs.rm(lock, { recursive: true, force: true });
      else await sleep(2000);
    }
  }
  try {
    have = await kept();
    if (have) return have;
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
    const root = path.join(dir, "root");
    await fs.mkdir(root, { recursive: true });
    console.error(`making the sample ${name} in ${dir}…`);
    const started = performance.now();
    const info = await make(root);
    const madeMs = Math.round(performance.now() - started);
    await fs.writeFile(done, JSON.stringify({ name, madeMs, ...info }));
    console.error(`  ${name} made in ${(madeMs / 1000).toFixed(1)} s`);
    return { root, dir, name, madeMs, ...info, reused: false };
  } finally {
    await fs.rm(lock, { recursive: true, force: true }).catch(() => {});
  }
}
const note = (index) => `# Note ${index}\n\nBody of note ${index}.\n`;

// unrelated: the target p0/d0 of `target` notes; `others` notes in other branches (leaves of 100; 100 leaves to a branch p<i>/d<j>).
const sampleUnrelated = (others, target) => sampleOf(`unrelated-${others}-${target}`, async (root) => {
  const items = [];
  for (let at = 0; at < target; at++) items.push([path.join(root, "p0", "d0", `n-${at}.md`), note(at)]);
  let leaves = 1;
  for (let at = 0; at < others; at++) {
    const leaf = 1 + Math.floor(at / 100);
    leaves = Math.max(leaves, leaf + 1);
    items.push([path.join(root, `p${Math.floor(leaf / 100)}`, `d${leaf % 100}`, `n-${at}.md`), note(target + at)]);
  }
  await writeAll(items, { label: `unrelated ${others}` });
  return { others, target, leaves, files: items.length, lastLeaf: `p${Math.floor((leaves - 1) / 100)}/d${(leaves - 1) % 100}` };
});
// az: A/first.md and `dirs` empty folders in A, Z/last.md.
const sampleAz = (dirs) => sampleOf(`az-${dirs}`, async (root) => {
  await fs.mkdir(path.join(root, "A"), { recursive: true });
  await fs.mkdir(path.join(root, "Z"), { recursive: true });
  await fs.writeFile(path.join(root, "A", "first.md"), "# First\n");
  await fs.writeFile(path.join(root, "Z", "last.md"), "# Last\n");
  let next = 0;
  await Promise.all(Array.from({ length: 64 }, async () => {
    for (;;) {
      const at = next++;
      if (at >= dirs) return;
      await fs.mkdir(path.join(root, "A", `d${pad(at, 6)}`));
    }
  }));
  return { dirs };
});
// wide: one level `wide/` of `count` files of the kind (md: a line each; py: empty), and readme.md at the root.
const sampleWide = (kind, count) => sampleOf(`wide-${kind}-${count}`, async (root) => {
  const items = [[path.join(root, "readme.md"), "# Wide\n"]];
  for (let at = 0; at < count; at++) items.push([path.join(root, "wide", `file${pad(at, 5)}.${kind}`), kind === "md" ? note(at) : ""]);
  await writeAll(items, { label: `wide ${kind} ${count}` });
  return { kind, count };
});
// names: the problem record's 2.1 sample: `packs` folders of 100 notes under A, two notes at the root, B with `py` files, script.py at the root.
const sampleNames = (py, packs = 100) => sampleOf(`names-${py}-${packs}`, async (root) => {
  const items = [[path.join(root, "readme.md"), "# Readme\n"], [path.join(root, "todo.md"), "# Todo\n"], [path.join(root, "script.py"), ""]];
  for (let pack = 0; pack < packs; pack++) for (let at = 0; at < 100; at++) items.push([path.join(root, "A", `pack${pad(pack, 3)}`, `memo${pad(pack, 3)}-${pad(at, 3)}.md`), note(pack * 100 + at)]);
  for (let at = 0; at < py; at++) items.push([path.join(root, "B", `file${pad(at, 5)}.py`), ""]);
  await writeAll(items, { label: `names ${py}` });
  return { py, packs, markdown: packs * 100 + 2, python: py + 1 };
});

// shapes (./shapes.mjs): --scale takes a share of the folders and files (the tests of the probe itself).
const sampleShape = (shape, scale) => sampleOf(`shape-${shape}${scale === 1 ? "" : `-${scale}`}`, async (root) => {
  const { dirs, files } = shapeOf(shape, scale);
  await writeAll([...dirs.map((dir) => [path.join(root, dir, "."), null]), ...files.map((file) => [path.join(root, file), ""])], { label: `shape ${shape}` });
  return { shape, folders: dirs.length, files: files.length };
});

// ---------- the measuring (in a child) ----------
// fs calls counted, and the registry's writes, as its database numbers them.
const ops = {
  stat: 0, lstat: 0, statSync: 0, lstatSync: 0, readdir: 0, readFile: 0,
  get registryWrites() {
    const stored = storeFile(process.env.GALLERY_DATA_DIR);
    if (!existsSync(stored)) return 0;
    const db = connect(stored, { readOnly: true });
    try {
      return seqOf(db);
    } finally {
      db.close();
    }
  },
};
async function countFs() {
  const fsp = (await import("node:fs/promises")).default;
  const fsSync = (await import("node:fs")).default;
  const wrap = (object, name, key = name) => {
    const original = object[name];
    object[name] = function counted(...args) {
      ops[key]++;
      return original.apply(this, args);
    };
  };
  wrap(fsp, "stat");
  wrap(fsp, "lstat");
  wrap(fsp, "readdir");
  wrap(fsp, "readFile");
  wrap(fsSync, "statSync");
  wrap(fsSync, "lstatSync");
  syncBuiltinESMExports();
}
const opsNow = () => ({ ...ops });
const opsSince = (before) => Object.fromEntries(Object.keys(ops).map((key) => [key, ops[key] - before[key]]));

// The event loop watched: a 10 ms timer (its lateness: the longest block, the blocks past 50 ms) per window, `monitorEventLoopDelay` for all.
function watchLoop() {
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  let last = performance.now();
  let max = 0;
  let over = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    const late = now - last - 10;
    last = now;
    if (late > max) max = late;
    if (late > 50) over++;
  }, 10);
  return {
    // The window opened now: what it saw is given by end() ({ loopMaxMs, loopOver50 }).
    begin() {
      last = performance.now();
      max = 0;
      over = 0;
    },
    end() {
      const now = performance.now();
      const late = now - last - 10; // a block still going on as the window ends
      return { loopMaxMs: round(Math.max(max, late > 0 ? late : 0)), loopOver50: over + (late > 50 ? 1 : 0) };
    },
    total: () => ({ delayMaxMs: round(histogram.max / 1e6), delayP99Ms: round(histogram.percentile(99) / 1e6) }),
    stop() {
      clearInterval(timer);
      histogram.disable();
    },
  };
}
const rssMB = () => round(process.memoryUsage().rss / MB, 0);
const peakMB = () => round(process.resourceUsage().maxRSS / 1024, 0);
async function collected() {
  if (typeof globalThis.gc !== "function") return { rssAfterGcMB: null, heapAfterGcMB: null };
  for (let pass = 0; pass < 3; pass++) {
    globalThis.gc();
    await sleep(150);
  }
  const usage = process.memoryUsage();
  return { rssAfterGcMB: round(usage.rss / MB, 0), heapAfterGcMB: round(usage.heapUsed / MB, 0) };
}

// The folder's runtime behind a server of its own (the tests' way), its registry counted. `onTree` keeps what the workbench is told.
const TOKEN = "f".repeat(32);
// The modules the runtime is made of, loaded before the loop is watched (loading them is a block of its own, not the read's).
const modules = (from = path.join(path.dirname(SELF), "..", "..")) => Promise.all(["server/folder-runtime.mjs", "server/file-registry.mjs", "server/document-states.mjs", "core/ids.mjs"].map((file) => import(pathToFileURL(path.join(from, "src", ...file.split("/"))).href)));
async function openRuntime({ root, id = null, onTree = null, watch = false, data, from }) {
  const [{ createFolderRuntime }, { createFileRegistry }, { createDocumentStates }, { newFolderId }] = await modules(from);
  id ??= `fp-${newFolderId()}`;
  const quiet = { warn() {}, info() {}, error() {} };
  const states = createDocumentStates({ data });
  const registry = createFileRegistry({ data, states, logger: quiet });
  await registry.load();
  const counts = { records: 0, copied: 0 };
  const counted = new Proxy(registry, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (property === "records") {
        return (...args) => {
          const out = value.apply(target, args);
          counts.records++;
          counts.copied += out.length;
          return out;
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const told = [];
  const started = performance.now();
  const runtime = createFolderRuntime({ id, root, state: path.join(data, "folders", id.slice(3)), data, watch, token: TOKEN, logger: quiet, registry: counted, onTree: (moved, dirs) => { told.push({ at: performance.now(), moved: moved?.length ?? 0, dirs: dirs ?? null }); onTree?.(moved, dirs); } });
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const answer = async (response, at) => {
    const buffer = Buffer.from(await response.arrayBuffer());
    const ms = performance.now() - at;
    let body = null;
    try {
      body = JSON.parse(buffer.toString("utf8"));
    } catch {}
    return { status: response.status, ms, bytes: buffer.length, body };
  };
  return {
    id, runtime, registry, counts, counted, told, started, origin, folderId: id.slice(3),
    get: (route) => { const at = performance.now(); return fetch(`${origin}${route}`).then((response) => answer(response, at)); },
    post: (route, body) => { const at = performance.now(); return fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then((response) => answer(response, at)); },
    async close() {
      server.close();
      await runtime.close();
    },
  };
}
const copiesSince = (counts, before) => ({ records: counts.records - before.records, copied: counts.copied - before.copied });

async function childSetup(from) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folders-scale-"));
  const data = path.join(temporary, "data");
  process.env.GALLERY_DATA_DIR = data;
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "home");
  await fs.mkdir(data, { recursive: true });
  await countFs();
  await modules(from);
  const baseMB = rssMB();
  return { temporary, data, baseMB, watch: watchLoop(), cpuBefore: await cpuBusy(), freeGB: round(os.freemem() / 1024 ** 3, 1) };
}
async function childEnd(setup, extra) {
  const gc = await collected();
  const result = { ...extra, rssBaseMB: setup.baseMB, rssPeakMB: peakMB(), ...gc, ...setup.watch.total(), cpuBusyBefore: setup.cpuBefore, cpuBusyAfter: await cpuBusy(), freeGBAtStart: setup.freeGB, cpu: os.cpus()[0]?.model, node: process.version };
  setup.watch.stop();
  if (!keep) await fs.rm(setup.temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  else console.error(`kept: ${setup.temporary}`);
  return result;
}
const treeRoute = (dir) => `/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`;
const rowsOf = (body) => (body ? (body.folders?.length ?? 0) + (body.documents?.length ?? 0) : null);

// ----- az -----
async function childAz() {
  const root = flag("--root");
  const dirs = Number(flag("--az-dirs", 20001));
  const timeout = Number(flag("--timeout", 60)) * 1000;
  const setup = await childSetup();
  const gitignore = path.join(root, ".gitignore");
  // One full read of the folder as the reader waits for it: the runtime made, the root level asked until Z is in it (or the time is out),
  // the path Z/last.md located the moment the folder is open, once its root level is read and once it is all read.
  async function read(data, id, { early = true, locate = true } = {}) {
    setup.watch.begin();
    const before = opsNow();
    const run = await openRuntime({ root, id, data });
    const t0 = run.started;
    const since = () => round(performance.now() - t0);
    const out = { zLocateMs: null, zListedMs: null, zSeenWhilePending: false, zFileMs: null, rootFirstMs: null, rootReadMs: null };
    let readyAt = null;
    run.runtime.ready.then(() => { readyAt = performance.now(); }, () => { readyAt = -1; });
    await run.runtime.opened;
    out.openedMs = since();
    if (early) {
      const located = await run.post("/__gallery/folder/locate", { path: "Z/last.md" });
      out.zLocateEarlyMs = round(located.ms);
      out.zLocateEarlyStatus = located.status;
    }
    const deadline = t0 + timeout;
    let extraUntil = Infinity;
    let last = null;
    while (performance.now() < Math.min(deadline, extraUntil)) {
      const answer = await run.get(treeRoute(""));
      last = answer.body;
      const now = since();
      if (out.rootFirstMs === null) out.rootFirstMs = now;
      const coverage = answer.body?.coverage;
      const direct = coverage?.direct;
      const definitive = answer.body && !answer.body.pending && (direct ? direct === "complete" : coverage?.state !== "running");
      if (definitive && out.rootReadMs === null) {
        out.rootReadMs = now;
        if (locate) {
          const located = await run.post("/__gallery/folder/locate", { path: "Z/last.md" });
          out.zLocateMs = round(located.ms);
          out.zLocateStatus = located.status;
          out.zLocateOk = Boolean(located.body?.ok);
        }
      }
      const zRow = answer.body?.folders?.some((folder) => folder.path === "Z" || folder.name === "Z");
      if (zRow && answer.body.pending) out.zSeenWhilePending = true;
      if (zRow && !answer.body.pending && out.zListedMs === null) {
        out.zListedMs = now;
        const level = await run.get(treeRoute("Z"));
        out.zFileMs = (level.body?.documents ?? []).some((doc) => doc.path === "Z/last.md" || /^last\b/.test(doc.name ?? "")) ? since() : null;
        out.zLevelStatus = level.status;
        break;
      }
      if (readyAt !== null && extraUntil === Infinity) extraUntil = performance.now() + 2000; // the read done: two seconds more for what the folder lists by itself
      await sleep(40);
    }
    out.timedOut = performance.now() >= deadline;
    // Not listed in the root: does Z's level answer all the same (a user cannot get there; a path given does)?
    if (out.zFileMs === null) {
      const level = await run.get(treeRoute("Z"));
      out.zLevelStatus = level.status;
      out.zLevelListsLast = (level.body?.documents ?? []).some((doc) => doc.path === "Z/last.md" || /^last\b/.test(doc.name ?? ""));
    }
    out.zListedAfterRootMs = out.zListedMs !== null && out.rootReadMs !== null ? round(out.zListedMs - out.rootReadMs) : null;
    if (readyAt === null) await Promise.race([run.runtime.ready.catch(() => {}), sleep(Math.max(0, deadline - performance.now()))]);
    out.readyMs = readyAt !== null && readyAt > 0 ? round(readyAt - t0) : null;
    out.readyTimedOut = readyAt === null || readyAt < 0;
    // The root as the read leaves it (before the path is located once more: a locate may bring Z/last.md into the tree)
    const finalRoot = await run.get(treeRoute(""));
    const coverage = finalRoot.body?.coverage ?? last?.coverage ?? null;
    out.coverage = coverage ? { state: coverage.state, ...(coverage.direct ? { direct: coverage.direct } : {}), ...(coverage.reasons ? { reasons: coverage.reasons } : {}), ...(coverage.count ? { count: coverage.count } : {}), ...(coverage.gaps ? { firstGaps: coverage.gaps.slice(0, 3) } : {}) } : null;
    out.rootRows = { folders: finalRoot.body?.folders?.map((folder) => folder.name) ?? null, documents: finalRoot.body?.documents?.length ?? null, pending: Boolean(finalRoot.body?.pending) };
    if (out.readyMs !== null) {
      const located = await run.post("/__gallery/folder/locate", { path: "Z/last.md" });
      out.zLocateAfterReadyMs = round(located.ms);
      out.zLocateAfterReadyStatus = located.status;
      out.rootRowsAfterLocate = (await run.get(treeRoute(""))).body?.folders?.map((folder) => folder.name) ?? null;
    }
    const progress = await run.get("/__gallery/folder/progress");
    out.progress = progress.status === 200 && progress.body ? progress.body : null;
    const records = run.registry.records(run.folderId);
    out.recordsPresent = records.filter((record) => record.state === "present" && !record.trashed).length;
    out.missingRecords = records.filter((record) => record.state === "missing" || record.state === "pending").length;
    out.lastMdState = records.find((record) => record.relativePath === "Z/last.md")?.state ?? null;
    out.firstMdState = records.find((record) => record.relativePath === "A/first.md")?.state ?? null;
    Object.assign(out, setup.watch.end(), { ops: opsSince(before), rssAtEndMB: rssMB() });
    await run.close();
    return { out, id: run.id };
  }
  try {
    // 1. The registry learns A/first.md and Z/last.md (A's folders passed over by a .gitignore for this read), then the .gitignore goes.
    await fs.writeFile(gitignore, "A/d*/\n");
    const seed = await openRuntime({ root, data: setup.data });
    await seed.runtime.ready;
    const seeded = seed.registry.records(seed.folderId).filter((record) => record.state === "present").map((record) => record.relativePath).sort();
    await seed.close();
    await fs.rm(gitignore, { force: true });
    // 2. The folder read in full as a restart reads it, the registry (read from its file) holding the two documents: nothing of them may be lost.
    const restart = (await read(setup.data, seed.id)).out;
    // 3. The folder added: a registry (a data folder) of nothing, the folder read in full as it is added (the path not located before it is read:
    //    the registry then knows Z/last.md only if the read found it).
    const addedData = path.join(setup.temporary, "data-added");
    await fs.mkdir(addedData, { recursive: true });
    const added = (await read(addedData, null, { early: false, locate: false })).out;
    // 4. The same, the path located the moment the root level is read (the registry told of Z/last.md by that: the tree's Z may follow).
    const locatedData = path.join(setup.temporary, "data-located");
    await fs.mkdir(locatedData, { recursive: true });
    const located = (await read(locatedData, null, { early: false, locate: true })).out;
    return childEnd(setup, { azDirs: dirs, seeded, restart, added, located });
  } finally {
    await fs.rm(gitignore, { force: true }).catch(() => {});
  }
}

// ----- wide -----
async function childWide() {
  const root = flag("--root");
  const kind = flag("--kind", "md");
  const count = Number(flag("--wide", 6001));
  const setup = await childSetup();
  const run = await openRuntime({ root, data: setup.data });
  const out = { kind, count };
  const step = async (work) => {
    setup.watch.begin();
    const value = await work();
    return { ...value, ...setup.watch.end() };
  };
  const shape = (answer, extra = {}) => ({ ms: round(answer.ms), bytes: answer.bytes, status: answer.status, ...extra });
  const dir = "wide";
  await run.runtime.opened;
  const before = opsNow();
  setup.watch.begin();
  // the level asked first, while the folder is read (the registry has nothing: it waits for the read)
  const first = await run.get(treeRoute(dir));
  out.treeFirst = { ...shape(first, { rows: rowsOf(first.body), pending: Boolean(first.body?.pending) }), ...setup.watch.end() };
  await run.runtime.ready;
  out.readyMs = round(performance.now() - run.started);
  Object.assign(out, { readLoopMaxMs: setup.watch.end().loopMaxMs, readOps: opsSince(before), rssAtReadyMB: rssMB() });
  // the level of the folder's documents, five times
  const trees = [];
  for (let at = 0; at < 5; at++) {
    const mark = { ...run.counts };
    const result = await step(async () => {
      const answer = await run.get(treeRoute(dir));
      return shape(answer, { rows: rowsOf(answer.body), pending: Boolean(answer.body?.pending), ...copiesSince(run.counts, mark) });
    });
    trees.push(result);
  }
  out.tree = { timesMs: trees.map((each) => each.ms), firstMs: trees[0].ms, medianMs: round(median(trees.map((each) => each.ms))), bytes: trees[0].bytes, rows: trees[0].rows, copies: trees[0].records, loopMaxMs: Math.max(...trees.map((each) => each.loopMaxMs)), loopOver50: trees.reduce((sum, each) => sum + each.loopOver50, 0) };
  // 全部文件's level, five times
  const entries = [];
  for (let at = 0; at < 5; at++) {
    entries.push(await step(async () => {
      const answer = await run.get(`/__gallery/folder/entries?dir=${encodeURIComponent(dir)}`);
      const body = answer.body;
      return shape(answer, { rows: body ? (body.folders?.length ?? 0) + (body.files?.length ?? 0) : null, cut: body?.cut ?? null, more: body?.more ?? null });
    }));
  }
  out.entries = { timesMs: entries.map((each) => each.ms), firstMs: entries[0].ms, medianMs: round(median(entries.map((each) => each.ms))), bytes: entries[0].bytes, rows: entries[0].rows, cut: entries[0].cut, more: entries[0].more, loopMaxMs: Math.max(...entries.map((each) => each.loopMaxMs)), loopOver50: entries.reduce((sum, each) => sum + each.loopOver50, 0) };
  // the plan's pages route (052-ft4-pages: folder/level, folder/first), each view by itself where it answers (a level of py files is no
  // level of 文档's: 404 there, 全部文件's all the same): the first page asked cold (the level's snapshot made: 全部文件's reads the level
  // whole), again, the last page, the last row found by its key, every key at once (fields=keys: 全选), the RSS after.
  const page = async (view, start, extra = "", limit = 200) => run.get(`/__gallery/folder/level?view=${view}&dir=${encodeURIComponent(dir)}&start=${start}&limit=${limit}${extra}`);
  out.pages = {};
  for (const view of ["documents", "all"]) {
    const firstPage = await step(async () => { const answer = await page(view, 0); return shape(answer, { rows: answer.body?.rows?.length ?? null }); });
    if (firstPage.status !== 200) { out.pages[view] = { status: firstPage.status }; continue; }
    const again = await step(async () => shape(await page(view, 0)));
    const open = await page(view, 0);
    const total = open.body?.total ?? null;
    const lastStart = total === null ? 0 : Math.max(0, total - 200);
    const lastPage = await step(async () => shape(await page(view, lastStart, `&version=${encodeURIComponent(open.body.version)}`)));
    const lastKey = (await page(view, lastStart)).body?.rows?.at(-1)?.key ?? null;
    const found = lastKey === null ? null : await step(async () => { const answer = await page(view, 0, `&find=${encodeURIComponent(lastKey)}`); return shape(answer, { index: answer.body?.index ?? null }); });
    const keys = await step(async () => { const answer = await page(view, 0, "&fields=keys", 200000); return shape(answer, { rows: answer.body?.rows?.length ?? null }); });
    out.pages[view] = { total, cut: open.body?.cut, more: open.body?.more, first: firstPage, again, last: lastPage, find: found, keys, rssMB: rssMB() };
  }
  out.pages.first = await step(async () => { const answer = await run.get(`/__gallery/folder/first?dir=${encodeURIComponent(dir)}`); return shape(answer, { found: Boolean(answer.body?.doc?.id) }); });
  out.rssAtEndMB = rssMB();
  await run.close();
  return childEnd(setup, out);
}

// ----- shapes -----
async function childShapes() {
  const root = flag("--root");
  const part = flag("--part", "scan");
  const from = path.resolve(flag("--from", path.join(path.dirname(SELF), "..", "..")));
  const source = (file) => import(pathToFileURL(path.join(from, "src", "server", file)).href);
  const setup = await childSetup(from);
  const out = { part };
  const window = async (work) => {
    setup.watch.begin();
    const at = performance.now();
    const value = await work();
    return [value, { ms: round(performance.now() - at, 0), ...setup.watch.end() }];
  };
  if (part === "scan") {
    const { scanFolder } = await source("folder-scan.mjs");
    const [found, said] = await window(() => scanFolder(root));
    Object.assign(out, said, { folders: found.dirs.length, files: found.docs.size, extra: found.extra, unread: found.gaps.length });
    Object.assign(out, await collected());
    out.kept = found.docs.size > 0;
  } else {
    const run = await openRuntime({ root, data: setup.data, from });
    setup.watch.begin();
    const before = opsNow();
    await run.runtime.opened;
    const asked = await run.get("/__gallery/folder/level?view=documents&dir=&start=0&limit=200");
    out.firstRowsMs = round(performance.now() - run.started, 0);
    out.firstRows = asked.body?.total ?? null;
    await run.runtime.ready;
    out.readyMs = round(performance.now() - run.started, 0);
    Object.assign(out, setup.watch.end(), { ops: opsSince(before) });
    const level = (await run.get(treeRoute(""))).body;
    out.coverage = level?.coverage?.state ?? null;
    out.unread = level?.coverage?.count ?? 0;
    out.records = run.registry.records(run.folderId).length;
    out.ready = await collected();
    // quick open over every file of it (全部文件's): warmed as the panel opens, then asked until all of it was
    const ask = async (words) => run.runtime.names(words, { all: true });
    const [, names] = await window(async () => {
      await ask("");
      while ((await ask("zz no such name")).pending) await sleep(50);
    });
    out.names = names;
    const last = await ask("zz no such name");
    Object.assign(out.names, { cut: last.cut, read: last.coverage?.read ?? null, reasons: last.coverage?.reasons ?? [] });
    const times = [];
    for (const words of ["report", "notes 0012", "周报", "sample-000001.png", "zz no such name"]) for (let at = 0; at < 4; at++) {
      const started = performance.now();
      await ask(words);
      times.push(performance.now() - started);
    }
    out.names.queryP50Ms = round(median(times));
    out.names.queryMaxMs = round(Math.max(...times));
    out.withNames = await collected();
    await run.close();
  }
  return childEnd(setup, out);
}

// ----- unrelated -----
async function childUnrelated() {
  const root = flag("--root");
  const others = Number(flag("--tier"));
  const target = Number(flag("--target", 100));
  const lastLeaf = flag("--last-leaf", "p0/d1");
  const watching = has("--watch");
  const setup = await childSetup();
  // what an earlier run left (a file named probe-write-*) taken away
  for (const dir of ["p0/d0", lastLeaf]) for (const name of await fs.readdir(path.join(root, ...dir.split("/"))).catch(() => [])) if (name.startsWith("probe-write-")) await fs.rm(path.join(root, ...dir.split("/"), name), { force: true });
  const written = [];
  try {
    const out = { others, target, watching };
    const before = opsNow();
    setup.watch.begin();
    const run = await openRuntime({ root, data: setup.data, watch: watching });
    await run.runtime.opened;
    out.openedMs = round(performance.now() - run.started);
    // the target level asked as the folder is added (the workbench's first ask), the folder read meanwhile
    const first = await run.get(treeRoute("p0/d0"));
    out.firstTree = { ms: round(first.ms), bytes: first.bytes, rows: rowsOf(first.body), pending: Boolean(first.body?.pending), status: first.status };
    await run.runtime.ready;
    out.readyMs = round(performance.now() - run.started);
    Object.assign(out, { firstRead: { ...setup.watch.end(), ops: opsSince(before), registryWrites: ops.registryWrites - before.registryWrites, copies: run.counts.records, copied: run.counts.copied }, rssAtReadyMB: rssMB() });
    // the registry's evidence is written a few seconds later (EVIDENCE_FLUSH): the writes of the first read and of what it left
    await sleep(6500);
    out.registryWritesAfterFlush = ops.registryWrites - before.registryWrites;
    // the target level, twenty times
    const times = [];
    const copiesBefore = { ...run.counts };
    const opsBefore = opsNow();
    setup.watch.begin();
    let rows = null;
    for (let at = 0; at < 20; at++) {
      const answer = await run.get(treeRoute("p0/d0"));
      times.push(answer.ms);
      rows = rowsOf(answer.body);
    }
    const copies = copiesSince(run.counts, copiesBefore);
    const used = opsSince(opsBefore);
    out.tree = { runs: 20, rows, firstMs: round(times[0]), p50Ms: round(median(times)), p95Ms: round(percentile(times, 0.95)), maxMs: round(Math.max(...times)), wholeCopiesPerRequest: copies.records / 20, recordsCopiedPerRequest: Math.round(copies.copied / 20), statPerRequest: (used.stat + used.lstat + used.statSync + used.lstatSync) / 20, readdirPerRequest: used.readdir / 20, readFilePerRequest: used.readFile / 20, ...setup.watch.end() };
    // the root level
    const rootTimes = [];
    for (let at = 0; at < 5; at++) rootTimes.push((await run.get(treeRoute(""))).ms);
    out.rootTree = { p50Ms: round(median(rootTimes)), maxMs: round(Math.max(...rootTimes)) };
    // an external write: a note written, the runtime told as its watcher would (or: the watcher's own news, --watch), told the workbench (onTree)
    const writes = async (label, dir) => {
      const results = [];
      for (let at = 0; at < 5; at++) {
        const relative = `${dir}/probe-write-${process.pid}-${label}-${at}.md`;
        const file = path.join(root, ...relative.split("/"));
        written.push(file);
        const told = run.told.length;
        const copiesMark = { ...run.counts };
        const opsMark = opsNow();
        setup.watch.begin();
        const start = performance.now();
        await fs.writeFile(file, note(900000 + at));
        if (watching) {
          const end = performance.now() + 15000;
          while (run.told.length === told && performance.now() < end) await sleep(5);
        } else {
          await run.runtime.noticed([relative]);
        }
        const done = performance.now();
        const toldAt = run.told.length > told ? run.told[run.told.length - 1].at : null;
        await sleep(watching ? 600 : 100);
        results.push({ noticedMs: round(done - start), onTreeMs: toldAt === null ? null : round(toldAt - start), ...setup.watch.end(), ...copiesSince(run.counts, copiesMark), stat: ops.stat + ops.lstat + ops.statSync + ops.lstatSync - (opsMark.stat + opsMark.lstat + opsMark.statSync + opsMark.lstatSync), registryWrites: ops.registryWrites - opsMark.registryWrites });
      }
      return {
        onTreeMedianMs: median(results.map((each) => each.onTreeMs ?? NaN)), onTreeMaxMs: Math.max(...results.map((each) => each.onTreeMs ?? 0)), noticedMedianMs: median(results.map((each) => each.noticedMs)),
        loopMaxMs: Math.max(...results.map((each) => each.loopMaxMs)), loopOver50: results.reduce((sum, each) => sum + each.loopOver50, 0), wholeCopies: median(results.map((each) => each.records)), statCalls: median(results.map((each) => each.stat)), registryWritesEach: median(results.map((each) => each.registryWrites)), told: results.filter((each) => each.onTreeMs !== null).length,
      };
    };
    out.externalWriteTarget = await writes("target", "p0/d0");
    out.externalWriteFar = await writes("far", lastLeaf);
    out.treeAfterWrites = { rows: rowsOf((await run.get(treeRoute("p0/d0"))).body) };
    out.rssAtEndMB = rssMB();
    await run.close();
    return childEnd(setup, out);
  } finally {
    for (const file of written) await fs.rm(file, { force: true }).catch(() => {});
  }
}

// ---------- the parent: samples made, a child for each ----------
function runChild(args, { heap = HEAP } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${heap}`, "--expose-gc", SELF, "--role", "child", ...args.map(String)], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    let text = "";
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.on("close", (code, signal) => {
      const line = text.split(/\r?\n/).reverse().find((each) => each.startsWith("PROBE_RESULT "));
      if (line) resolve(JSON.parse(line.slice("PROBE_RESULT ".length)));
      else resolve({ failed: true, code, signal, said: text.slice(-400) });
    });
  });
}
// The runs' median, each number of the same shape by itself (null where a run has none, the first run's where it is no number).
function medianOf(runs) {
  const walk = (values) => {
    const first = values.find((value) => value !== undefined && value !== null);
    if (typeof first === "number") return round(median(values.filter((value) => typeof value === "number")), 2);
    if (Array.isArray(first) || first === undefined || first === null) return first ?? null;
    if (typeof first === "object") return Object.fromEntries(Object.keys(first).map((key) => [key, walk(values.map((value) => value?.[key]))]));
    return first;
  };
  return walk(runs.filter((run) => !run.failed));
}
async function repeated(args, options) {
  const runs = [];
  for (let run = 0; run < RUNS; run++) {
    const free = await waitForMemory();
    const quiet = await waitForQuiet();
    const result = await runChild(args, options);
    Object.assign(result, quiet, { freeGBBeforeSpawn: free });
    runs.push(result);
  }
  return RUNS === 1 ? runs[0] : { runs, median: medianOf(runs) };
}

async function mainCases() {
  const cases = list(flag("--case", "default"));
  const all = {};
  for (const name of cases) {
    if (name === "default") continue;
    if (!["az", "wide", "unrelated", "names", "shapes"].includes(name)) throw new Error(`no case ${name}: default, az, wide, unrelated, names or shapes`);
  }
  const report = (name, result) => {
    all[name] = result;
    console.log(JSON.stringify({ case: name, ...result }, null, 1));
  };
  for (const name of cases) {
    if (name === "default") continue;
    if (name === "az") {
      const dirs = Number(flag("--az-dirs", 20001));
      const sample = await sampleAz(dirs);
      report("az", { azDirs: dirs, sample: { reused: sample.reused, madeMs: sample.madeMs }, ...(await repeated(["--case", "az", "--root", sample.root, "--az-dirs", dirs, "--timeout", flag("--timeout", 60)])) });
    }
    if (name === "wide") {
      const out = {};
      for (const kind of list(flag("--kind", "md"))) {
        for (const count of numbers(flag("--wide", 6001))) {
          const sample = await sampleWide(kind, count);
          out[`${kind}-${count}`] = { sample: { reused: sample.reused, madeMs: sample.madeMs }, ...(await repeated(["--case", "wide", "--root", sample.root, "--kind", kind, "--wide", count])) };
        }
      }
      report("wide", out);
    }
    if (name === "unrelated") {
      const target = Number(flag("--target", 100));
      const tiers = numbers(flag("--tiers", "10000,40000,160000"));
      if (has("--huge") && !tiers.includes(360000)) tiers.push(360000);
      const out = {};
      for (const tier of tiers) {
        const sample = await sampleUnrelated(tier, target);
        out[`${tier}`] = { sample: { reused: sample.reused, madeMs: sample.madeMs }, ...(await repeated(["--case", "unrelated", "--root", sample.root, "--tier", tier, "--target", target, "--last-leaf", sample.lastLeaf, ...(has("--watch") ? ["--watch"] : []), ...(has("--keep") ? ["--keep"] : [])], { heap: tier >= 300000 ? Math.max(HEAP, 4096) : HEAP })) };
      }
      // The plan's line (4): the level's p95 at the biggest tier against the smallest (≤ 2 once the tree reads only its own level).
      const at = (key) => out[key]?.median ?? out[key];
      const small = at(String(Math.min(...tiers)));
      const big = at(String(Math.max(...tiers)));
      if (tiers.length > 1 && small?.tree?.p95Ms && big?.tree?.p95Ms) out.summary = { tiers, treeP95Ms: Object.fromEntries(tiers.map((tier) => [tier, at(String(tier))?.tree?.p95Ms ?? null])), treeP95Ratio: round(big.tree.p95Ms / small.tree.p95Ms, 2) };
      report("unrelated", out);
    }
    if (name === "names") await namesCase(report);
    if (name === "shapes") {
      const scale = Number(flag("--scale", 1));
      const out = {};
      // (--root: a folder of one's own, read only, in place of a made one)
      for (const shape of has("--root") ? ["own"] : list(flag("--shape", "project,desktop"))) {
        const sample = shape === "own" ? { root: flag("--root"), reused: true } : await sampleShape(shape, scale);
        out[shape] = { folders: sample.folders ?? null, files: sample.files ?? null, reused: sample.reused, madeMs: sample.madeMs ?? null };
        for (const part of list(flag("--part", "scan,runtime"))) out[shape][part] = await repeated(["--case", "shapes", "--root", sample.root, "--part", part, ...(has("--from") ? ["--from", flag("--from")] : [])]);
      }
      report("shapes", out);
    }
  }
  if (cases.includes("default")) await defaultCase();
}

// ---------- names (through a real server: quick open's route is the home service's) ----------
async function namesCase(report) {
  const py = Number(flag("--names-py", 6001));
  const sample = await sampleNames(py);
  await waitForMemory();
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folders-scale-"));
  process.env.GALLERY_DATA_DIR = path.join(temporary, "data");
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "home");
  process.env.GALLERY_NO_BROWSER = "1";
  process.env.GALLERY_NO_SYSTEM_OPEN = "1";
  const { startProductionServer } = await import("../../src/server/production.mjs");
  const quiet = { log() {}, warn() {}, error: console.error };
  const watch = watchLoop();
  const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
  try {
    const origin = `http://127.0.0.1:${server.port}`;
    const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
    const post = (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((response) => response.json());
    const added = await post("folder-add", { path: sample.root, after: "docs" });
    if (!added.ok || !added.id) throw new Error(`the folder not added: ${JSON.stringify(added)}`);
    const names = async (words, { all = true } = {}) => {
      const at = performance.now();
      const response = await fetch(`${origin}/__gallery/workspace/names?q=${encodeURIComponent(words)}${all ? `&all=${added.id}` : ""}`);
      const body = await response.json();
      return { ms: performance.now() - at, body };
    };
    const out = { py, markdown: sample.markdown, python: sample.python };
    // the panel's own first ask as it opens (no words, the walk warmed)
    const warm = await names("");
    out.warmMs = round(warm.ms);
    // each name asked: the first answer, then until it is no more pending (the registry opening, the first read)
    const ask = async (label, words, expected) => {
      watch.begin();
      const first = await names(words);
      const started = performance.now() - first.ms;
      let answer = first;
      while (answer.body.pending && performance.now() - started < 30000) {
        await sleep(250);
        answer = await names(words);
      }
      const settledMs = round(performance.now() - started);
      const results = answer.body.results ?? [];
      const rank = results.findIndex((result) => result.path === expected);
      const again = await names(words);
      return { query: words, expected, firstMs: round(first.ms), firstPending: Boolean(first.body.pending), settledMs, hit: rank >= 0, rank: rank >= 0 ? rank + 1 : null, results: results.length, cut: Boolean(answer.body.cut), partial: Boolean(answer.body.partial), more: Boolean(answer.body.more), state: answer.body.roots?.find((root) => root.id === added.id)?.state ?? null, againMs: round(again.ms), againHit: (again.body.results ?? []).some((result) => result.path === expected), ...watch.end() };
    };
    out.queries = {
      shallowPy: await ask("shallowPy", "file00008.py", "B/file00008.py"),
      lastPy: await ask("lastPy", `file${pad(py - 1, 5)}.py`, `B/file${pad(py - 1, 5)}.py`),
      deepMd: await ask("deepMd", "memo099-099.md", "A/pack099/memo099-099.md"),
      deepMdByPath: await ask("deepMdByPath", "A/pack099/memo099-099.md", "A/pack099/memo099-099.md"),
    };
    out.rssMB = rssMB();
    out.rssPeakMB = peakMB();
    out.cpu = os.cpus()[0]?.model;
    out.node = process.version;
    report("names", out);
  } finally {
    watch.stop();
    await server.close();
    if (!keep) await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

// ---------- the default case (the first form of this probe) ----------
async function defaultCase() {
  const DOCS = Number(flag("--docs", 5000));
  const FOLDERS = Number(flag("--folders", 100));
  const JSONS = Number(flag("--json", 0));
  const [{ startProductionServer }, { createDocumentStates }, { bareFolderId }] = await Promise.all([
    import("../../src/server/production.mjs"), import("../../src/server/document-states.mjs"), import("../../src/shared/project-id.mjs"),
  ]);

  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folders-scale-"));
  process.env.GALLERY_DATA_DIR = path.join(temporary, "data");
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "home");
  process.env.GALLERY_NO_BROWSER = "1";
  process.env.GALLERY_NO_SYSTEM_OPEN = "1";
  const root = path.join(temporary, "notes");

  // ---------- the folder ----------
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const WORDS = "alpha beta gamma delta 文档 本地 文件夹 笔记 项目 计划 search index markdown gallery 周报 会议 总结 设计 测试 发布".split(" ");
  const words = (count) => Array.from({ length: count }, () => WORDS[Math.floor(random() * WORDS.length)]).join(" ");
  function noteOf(index, folder) {
    const parts = [`# Note ${index}`, "", words(40), "", `## Section ${index % 7}`, "", words(60), "", "- " + words(6), "- " + words(6), "- [ ] " + words(4), "",
      `See [the next](note-${index + 1}.md) and [a heading](#section-${index % 7}).`, "", "| a | b |", "|---|---|", `| ${words(2)} | ${words(2)} |`, "",
      "```js", `const n = ${index};`, "```", "", words(80)];
    if (index % 10 === 0) parts.push("", '<p align="center"><img src="logo.png" width="40"><br><b>Centred</b></p>');
    if (index === DOCS - 1) parts.push("", "The rare word 独一无二 lives in one note only.");
    return parts.join("\n") + "\n";
  }
  const started = performance.now();
  for (let index = 0; index < DOCS; index++) {
    const folder = index % FOLDERS;
    const dir = folder % 4 === 0 ? path.join(root, `f${folder}`, "deeper") : path.join(root, `f${folder}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, `note-${index}.md`), noteOf(index, folder));
  }
  for (let index = 0; index < JSONS; index++) {
    const folder = index % FOLDERS;
    const dir = folder % 4 === 0 ? path.join(root, `f${folder}`, "deeper") : path.join(root, `f${folder}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, `data-${index}.json`), `${JSON.stringify({ id: index, name: words(3), tags: [words(1), words(1)], nested: { value: index * 7, note: words(8) } }, null, 2)}\n`);
  }
  const made = performance.now() - started;
  const bytes = (await Promise.all((await fs.readdir(root, { recursive: true })).filter((name) => name.endsWith(".md") || name.endsWith(".json")).map((name) => fs.stat(path.join(root, name)).then((stat) => stat.size)))).reduce((a, b) => a + b, 0);

  // ---------- through a server ----------
  const quiet = { log() {}, warn() {}, error: console.error };
  let server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
  let origin = `http://127.0.0.1:${server.port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((response) => response.json());
  const timed = async (work) => {
    const at = performance.now();
    const value = await work();
    return [Math.round((performance.now() - at) * 10) / 10, value];
  };
  // The folder's id is the registry's (random since stage 1b of the unified folders' plan): the add's answer says it, never its path.
  let id = null;
  const base = () => `${origin}/~${id}`;
  const numbers = {};

  [numbers.preview] = await timed(() => post("folder-preview", { path: root }));
  let added;
  [numbers.add, added] = await timed(() => post("folder-add", { path: root, after: "docs" }));
  id = added.id;
  if (!added.ok || !id) throw new Error(`the folder not added: ${JSON.stringify(added)}`);
  const levelStarted = performance.now();
  let [firstLevel, top] = await timed(async () => (await fetch(`${base()}/__gallery/folder/tree?dir=`)).json());
  numbers.firstLevel = firstLevel;
  // C1 (docs/folders.md "Scanning"): a first level answered before the folder is read whole is the registry's (`pending`): asked again
  // until it is not, the time from the first ask to the whole one its own number.
  if (top.pending) {
    numbers.firstLevelPending = true;
    while (top.pending) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      top = await (await fetch(`${base()}/__gallery/folder/tree?dir=`)).json();
    }
    numbers.firstLevelWhole = Math.round((performance.now() - levelStarted) * 10) / 10;
  }
  const [openFolder, level] = await timed(async () => (await fetch(`${base()}/__gallery/folder/tree?dir=f1`)).json());
  numbers.openFolder = openFolder;
  const docId = level.documents[0].id;
  [numbers.pageFirst] = await timed(async () => (await fetch(`${base()}/generated/${docId}.html`)).text());
  [numbers.pageAgain] = await timed(async () => (await fetch(`${base()}/generated/${docId}.html`)).text());
  const search = (query) => fetch(`${origin}/__gallery/workspace/search?q=${encodeURIComponent(query)}`).then((response) => response.json());
  const [firstAnswer, answered] = await timed(() => search("独一无二"));
  numbers.searchFirstAnswer = firstAnswer;
  numbers.searchFirstPending = answered.pending ?? 0;
  const [indexed] = await timed(async () => {
    for (;;) {
      const answer = await search("独一无二");
      if (!answer.pending) return answer;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  });
  numbers.searchIndexed = Math.round(firstAnswer + indexed);
  const [warm, found] = await timed(() => search("独一无二"));
  numbers.searchWarm = warm;
  numbers.searchFound = found.results.length;
  [numbers.searchCommonWord] = await timed(() => search("gallery"));
  // The plain text files (MF-1): the registry's database with them in it; JSON hidden, the column read again.
  const stored = await fs.stat(storeFile(process.env.GALLERY_DATA_DIR)).catch(() => null);
  let hiddenTop = null;
  if (JSONS) {
    const settings = (body) => fetch(`${base()}/__gallery/folder/settings`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((response) => response.json());
    [numbers.hideJson] = await timed(() => settings({ hidden: ["json"] }));
    [numbers.firstLevelHidden, hiddenTop] = await timed(async () => (await fetch(`${base()}/__gallery/folder/tree?dir=`)).json());
    [numbers.openFolderHidden] = await timed(async () => (await fetch(`${base()}/__gallery/folder/tree?dir=f1`)).json());
    [numbers.showJson] = await timed(() => settings({ hidden: [] }));
  }

  // The server again: the index kept by size and time, no file read.
  await server.close();
  server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
  origin = `http://127.0.0.1:${server.port}`;
  const [again] = await timed(async () => {
    for (;;) {
      const answer = await search("独一无二");
      if (!answer.pending) return answer;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  });
  numbers.searchAfterRestart = again;
  await server.close();
  // The search index, in the data folder's cache (folder-runtime.mjs: cache/search/<folder id>.db).
  const indexFile = await fs.stat(path.join(createDocumentStates().cache("search"), `${bareFolderId(id)}.db`)).catch(() => null);

  console.log(JSON.stringify({
    docs: DOCS, json: JSONS, folders: FOLDERS, bytes, made: Math.round(made), topLevel: { folders: top.folders.length, documents: top.documents.length },
    ...(hiddenTop ? { topLevelJsonHidden: { folders: hiddenTop.folders.length, documents: hiddenTop.documents.length } } : {}),
    ms: numbers, indexBytes: indexFile?.size ?? null, registryBytes: stored?.size ?? null, cpu: os.cpus()[0]?.model, node: process.version,
  }, null, 1));
  if (!keep) await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  else console.log(`kept: ${temporary}`);
}

// ---------- go ----------
if (ROLE === "child") {
  const name = flag("--case");
  const result = await ({ az: childAz, wide: childWide, unrelated: childUnrelated, shapes: childShapes }[name])();
  process.stdout.write(`PROBE_RESULT ${JSON.stringify(result)}\n`, () => process.exit(0));
} else await mainCases();
