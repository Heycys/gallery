// Usage: node tests/probes/backlinks-scale.mjs [--case unrelated,links] [--docs 160000] [--target 100] [--hubs 100]
//                                              [--fresh] [--cache <folder>] [--heap 2048] [--min-free 8] [--wait 120] [--keep]
//
// The scale probe of 0.5.2's backlinks (docs/folders.md "The backlinks' index"; src/server/folder-backlinks.mjs), on the samples of
// tests/probes/folders-scale.mjs's `unrelated` case: --target (100) notes in p0/d0 and --docs (160,000) others in leaves of 100.
//   unrelated: that very sample (the same folder <tmp>/gallery-probe-unrelated-<docs>-<target>, made by either probe once and kept):
//              notes of no link.
//   links:     the same layout in an Obsidian vault (.obsidian/app.json) and --hubs (100) notes in hubs/, each note linking three
//              times: a Markdown link to the note before it in its leaf (its path), a wikilink to a hub by its name ([[hub-7]]:
//              each hub so named by 1,600 notes) and an embed of a picture by its name (![[pic-7.png]], none there).
// Each case runs its folder's runtime in two processes of their own (--heap MB of heap, --expose-gc; one at a time), a server of its
// own (the tests' way), the data folder, the assets folder and 我的文档 temporary ones:
//   cold:  the first full read (`readyMs`, nobody asking the backlinks: the index never starts, so this is the read of before), the
//          heap after a collection, then the first ask: until its answer is no longer `pending` (`buildMs`: every source read; the
//          loop's longest block meanwhile), the heap after a collection again (`heapGrowthMB`: the index; the plan's line: 30 MB for a
//          folder of no link, 80 MB for three links a note), an ask (HTTP, 20 times: p50, p95, max; the first one apart, which makes
//          the list a name's check reads) of a note of no backlink, of a note one links to, of a hub (links: 1,600 by name) and of
//          the picture (links: by name, none there: the file's path asked); the cache's bytes; then the runtime closed and opened
//          again on the same data: the first read, and the first ask until no longer `pending` (`restartMs`, `restartReads`: no file
//          read again).
//   early: the same folder, the backlinks asked the moment the runtime is open (its first read under way: answered at once,
//          `pending`), the first read's `readyMs` beside cold's: the same, as the index waits for it.
// Writes nothing outside the temporary folders but a sample made once (kept: --fresh makes it again). Each child waits for --min-free
// GB free (8; --wait minutes, 120, at most, else it runs none). Not part of kit:check.
import "../unit/workspace-env.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const has = (name) => process.argv.includes(name);
const list = (value) => String(value).split(",").map((each) => each.trim()).filter(Boolean);
const DOCS = Number(flag("--docs", 160000));
const TARGET = Number(flag("--target", 100));
const HUBS = Number(flag("--hubs", 100));
const CACHE = flag("--cache", os.tmpdir());
const HEAP = Number(flag("--heap", 2048));
const MIN_FREE = Number(flag("--min-free", 8));
const FRESH = has("--fresh");
const SELF = fileURLToPath(import.meta.url);
const ROLE = flag("--role", "main");
const MB = 1024 * 1024;
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};
const percentile = (values, share) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * share) - 1))] : null;
};
const exists = (file) => fs.stat(file).then(() => true, () => false);

// ---------- the samples (made once, kept; the unrelated one folders-scale.mjs's own) ----------
async function writeAll(items, { concurrency = 96, label = "" } = {}) {
  const dirs = [...new Set(items.map(([file]) => path.dirname(file)))];
  await Promise.all(Array.from({ length: 64 }, async () => {
    for (;;) {
      const dir = dirs.pop();
      if (dir === undefined) return;
      await fs.mkdir(dir, { recursive: true });
    }
  }));
  let next = 0;
  let done = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (;;) {
      const at = next++;
      if (at >= items.length) return;
      await fs.writeFile(items[at][0], items[at][1]);
      if (++done % 20000 === 0) console.error(`  ${label}: ${done} of ${items.length} files made`);
    }
  }));
}
async function sampleOf(name, make) {
  const dir = path.join(CACHE, `gallery-probe-${name}`);
  const done = path.join(dir, "done.json");
  const lock = `${dir}.lock`;
  const kept = async () => (await exists(done) ? { root: path.join(dir, "root"), ...JSON.parse(await fs.readFile(done, "utf8")), reused: true } : null);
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
    return { root, name, madeMs, ...info, reused: false };
  } finally {
    await fs.rm(lock, { recursive: true, force: true }).catch(() => {});
  }
}
const note = (index) => `# Note ${index}\n\nBody of note ${index}.\n`;
const leafOf = (at) => {
  const leaf = 1 + Math.floor(at / 100);
  return `p${Math.floor(leaf / 100)}/d${leaf % 100}`;
};
// folders-scale.mjs's unrelated sample, the same folder (made by either).
const sampleUnrelated = () => sampleOf(`unrelated-${DOCS}-${TARGET}`, async (root) => {
  const items = [];
  for (let at = 0; at < TARGET; at++) items.push([path.join(root, "p0", "d0", `n-${at}.md`), note(at)]);
  let leaves = 1;
  for (let at = 0; at < DOCS; at++) {
    const leaf = 1 + Math.floor(at / 100);
    leaves = Math.max(leaves, leaf + 1);
    items.push([path.join(root, ...leafOf(at).split("/"), `n-${at}.md`), note(TARGET + at)]);
  }
  await writeAll(items, { label: `unrelated ${DOCS}` });
  return { others: DOCS, target: TARGET, leaves, files: items.length, lastLeaf: `p${Math.floor((leaves - 1) / 100)}/d${(leaves - 1) % 100}` };
});
// The vault of three links a note (above).
const linked = (index, before) => `# Note ${index}\n\nBody of note ${index}, after [the one before](${before}).\n\nSee [[hub-${index % HUBS}]] and ![[pic-${index % 50}.png]].\n`;
const sampleLinks = () => sampleOf(`backlinks-links-${DOCS}-${TARGET}-${HUBS}`, async (root) => {
  const items = [[path.join(root, ".obsidian", "app.json"), "{}\n"]];
  for (let at = 0; at < HUBS; at++) items.push([path.join(root, "hubs", `hub-${at}.md`), `# Hub ${at}\n`]);
  for (let at = 0; at < TARGET; at++) items.push([path.join(root, "p0", "d0", `n-${at}.md`), linked(at, at ? `n-${at - 1}.md` : "n-0.md")]);
  for (let at = 0; at < DOCS; at++) items.push([path.join(root, ...leafOf(at).split("/"), `n-${at}.md`), linked(TARGET + at, at % 100 ? `n-${at - 1}.md` : `n-${at}.md`)]);
  await writeAll(items, { label: `links ${DOCS}` });
  return { others: DOCS, target: TARGET, hubs: HUBS, files: items.length - 1 };
});

// ---------- the measuring (in a child) ----------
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
    begin() {
      last = performance.now();
      max = 0;
      over = 0;
    },
    end: () => ({ loopMaxMs: round(max), loopOver50: over }),
    stop() {
      clearInterval(timer);
      histogram.disable();
    },
  };
}
async function heapMB() {
  for (let pass = 0; pass < 3; pass++) {
    globalThis.gc?.();
    await sleep(100);
  }
  return round(process.memoryUsage().heapUsed / MB, 1);
}
const TOKEN = "f".repeat(32);
async function openRuntime({ root, id, data }) {
  const [{ createFolderRuntime }, { createFileRegistry }, { createDocumentStates }] = await Promise.all([
    import("../../src/server/folder-runtime.mjs"), import("../../src/server/file-registry.mjs"), import("../../src/server/document-states.mjs"),
  ]);
  const quiet = { warn() {}, info() {}, error() {} };
  const states = createDocumentStates({ data });
  const registry = createFileRegistry({ data, states, logger: quiet });
  await registry.load();
  const started = performance.now();
  const runtime = createFolderRuntime({ id, root, state: path.join(data, "folders", id.slice(3)), data, watch: false, token: TOKEN, logger: quiet, registry });
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    runtime, started, registry,
    async get(route) {
      const at = performance.now();
      const response = await fetch(`${origin}${route}`, { headers: { "Sec-Fetch-Site": "same-origin" } });
      const body = await response.json().catch(() => null);
      return { status: response.status, ms: performance.now() - at, body };
    },
    async close() {
      server.close();
      await runtime.close();
      await registry.close();
    },
  };
}
const idAt = (run, relative) => run.runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
// Asked until its answer is no longer pending: the time to it, and the answer.
async function untilSettled(run, query, limitMs = 15 * 60 * 1000) {
  const started = performance.now();
  let answer = await run.get(`/__gallery/folder/backlinks?${query}`);
  const first = { ms: round(answer.ms), pending: answer.body?.pending, count: answer.body?.count };
  while (answer.body?.pending && performance.now() - started < limitMs) {
    await sleep(200);
    answer = await run.get(`/__gallery/folder/backlinks?${query}`);
  }
  return { first, settledMs: round(performance.now() - started), body: answer.body };
}
// An ask through HTTP (the wall time of a client in this process) and of the route itself (the server's own time, no HTTP).
async function timesOf(run, query, runs = 20) {
  const times = [];
  const own = [];
  let body = null;
  const route = run.runtime.linkModules().backlinks.routes.backlinks;
  const asked = Object.freeze(Object.fromEntries(new URLSearchParams(query)));
  for (let at = 0; at < runs; at++) {
    const started = performance.now();
    await route(asked, {});
    own.push(performance.now() - started);
    const answer = await run.get(`/__gallery/folder/backlinks?${query}`);
    times.push(answer.ms);
    body = answer.body;
  }
  return {
    routeFirstMs: round(own[0], 2), routeP50Ms: round(median(own.slice(1)), 2), routeP95Ms: round(percentile(own.slice(1), 0.95), 2), routeMaxMs: round(Math.max(...own.slice(1)), 2),
    httpP50Ms: round(median(times)), httpMaxMs: round(Math.max(...times)), count: body?.count, items: body?.items?.length, pending: body?.pending, partial: body?.partial,
  };
}

async function childCold() {
  const root = flag("--root");
  const kind = flag("--kind");
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-backlinks-scale-"));
  const data = path.join(temporary, "data");
  process.env.GALLERY_DATA_DIR = data;
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "home");
  await fs.mkdir(data, { recursive: true });
  const { newFolderId } = await import("../../src/core/ids.mjs");
  const id = `fp-${newFolderId()}`;
  const loop = watchLoop();
  const out = { kind };
  try {
    let run = await openRuntime({ root, id, data });
    await run.runtime.ready;
    out.readyMs = round(performance.now() - run.started);
    out.heapAtReadyMB = await heapMB();
    const module = run.runtime.linkModules().backlinks;
    const target = idAt(run, "p0/d0/n-5.md");
    loop.begin();
    const built = await untilSettled(run, `doc=${target}`);
    out.build = { firstAnswer: built.first, buildMs: built.settledMs, ...loop.end(), reads: module.reads, progress: module.progress() };
    out.heapAfterBuildMB = await heapMB();
    out.heapGrowthMB = round(out.heapAfterBuildMB - out.heapAtReadyMB);
    out.asks = {};
    out.asks.noBacklink = await timesOf(run, `doc=${idAt(run, "p0/d1/n-99.md")}`); // (links: the last of its leaf, which the next leaf's first does not name)
    out.asks.oneBacklink = await timesOf(run, `doc=${target}`);
    if (kind === "links") {
      out.asks.hubByName = await timesOf(run, `doc=${idAt(run, "hubs/hub-7.md")}`);
      await fs.writeFile(path.join(root, "pic-7.png"), "png");
      out.asks.pictureByName = await timesOf(run, "path=pic-7.png");
      await fs.rm(path.join(root, "pic-7.png"), { force: true });
    }
    // linksTo by itself (no HTTP): what another folder's runtime and the route ask.
    const direct = [];
    const asked = kind === "links" ? idAt(run, "hubs/hub-7.md") : target;
    for (let at = 0; at < 20; at++) {
      const started = performance.now();
      await module.linksTo({ fileId: asked });
      direct.push(performance.now() - started);
    }
    out.asks.linksToP50Ms = round(median(direct), 2);
    out.heapAfterAsksMB = await heapMB();
    await run.close();
    const cacheFile = path.join(data, "cache", "links", `${id.slice(3)}.json`);
    out.cacheBytes = (await fs.stat(cacheFile).catch(() => null))?.size ?? null;
    // Opened again on the same data: no file read again.
    run = await openRuntime({ root, id, data });
    await run.runtime.ready;
    out.restartReadyMs = round(performance.now() - run.started);
    out.heapAtRestartReadyMB = await heapMB();
    loop.begin();
    const again = await untilSettled(run, `doc=${target}`);
    out.restart = { firstAnswer: again.first, restartMs: again.settledMs, ...loop.end(), reads: run.runtime.linkModules().backlinks.reads, count: again.body?.count };
    out.heapAfterRestartMB = await heapMB();
    out.restartHeapGrowthMB = round(out.heapAfterRestartMB - out.heapAtRestartReadyMB);
    await run.close();
  } finally {
    loop.stop();
    if (!has("--keep")) await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
  return { ...out, rssPeakMB: round(process.resourceUsage().maxRSS / 1024, 0), cpu: os.cpus()[0]?.model, node: process.version };
}
async function childEarly() {
  const root = flag("--root");
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-backlinks-scale-"));
  const data = path.join(temporary, "data");
  process.env.GALLERY_DATA_DIR = data;
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "home");
  await fs.mkdir(data, { recursive: true });
  const { newFolderId } = await import("../../src/core/ids.mjs");
  const id = `fp-${newFolderId()}`;
  const out = { kind: flag("--kind") };
  try {
    const run = await openRuntime({ root, id, data });
    await run.runtime.opened;
    // asked the moment it is open: a file of no record (the registry is still being read) by its path.
    const early = await run.get("/__gallery/folder/backlinks?path=p0/d0/n-5.md");
    out.earlyAnswer = { ms: round(early.ms), status: early.status, pending: early.body?.pending, count: early.body?.count };
    await run.runtime.ready;
    out.readyMs = round(performance.now() - run.started);
    await run.close();
  } finally {
    if (!has("--keep")) await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
  return out;
}

// ---------- the parent ----------
// A child (--heap MB at most, one at a time) starts once --min-free GB are free, waited for --wait minutes (120) at most; none
// started past them (the case said skipped).
const WAIT_MINUTES = Number(flag("--wait", 120));
async function waitForMemory() {
  const started = Date.now();
  const free = () => os.freemem() / 1024 ** 3;
  while (free() < MIN_FREE && Date.now() - started < WAIT_MINUTES * 60 * 1000) await sleep(5000);
  return round(free(), 1);
}
function runChild(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${HEAP}`, "--expose-gc", SELF, "--role", "child", ...args.map(String)], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    let text = "";
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.on("close", (code, signal) => {
      const line = text.split(/\r?\n/).reverse().find((each) => each.startsWith("PROBE_RESULT "));
      resolve(line ? JSON.parse(line.slice("PROBE_RESULT ".length)) : { failed: true, code, signal, said: text.slice(-400) });
    });
  });
}

if (ROLE === "child") {
  const result = await (flag("--phase") === "early" ? childEarly() : childCold());
  process.stdout.write(`PROBE_RESULT ${JSON.stringify(result)}\n`, () => process.exit(0));
} else {
  for (const kind of list(flag("--case", "unrelated,links"))) {
    if (kind !== "unrelated" && kind !== "links") throw new Error(`no case ${kind}: unrelated or links`);
    const sample = kind === "links" ? await sampleLinks() : await sampleUnrelated();
    const result = { case: kind, docs: DOCS, sample: { root: sample.root, reused: sample.reused, files: sample.files } };
    result.freeGBBeforeCold = await waitForMemory();
    result.cold = result.freeGBBeforeCold < MIN_FREE ? { skipped: `less than ${MIN_FREE} GB free` } : await runChild(["--phase", "cold", "--kind", kind, "--root", sample.root]);
    result.freeGBBeforeEarly = await waitForMemory();
    result.early = result.freeGBBeforeEarly < MIN_FREE ? { skipped: `less than ${MIN_FREE} GB free` } : await runChild(["--phase", "early", "--kind", kind, "--root", sample.root]);
    if (result.cold.readyMs && result.early.readyMs) result.readyRatioEarlyToCold = round(result.early.readyMs / result.cold.readyMs, 2);
    console.log(JSON.stringify(result, null, 1));
  }
}
