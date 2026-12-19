// What a server holds on to while a reader saves a large Markdown file again and again, and how long its one thread stands
// still for each save (docs/folders.md "Saving a large file again and again"; docs/testing.md names it). Not part of kit:check, run by hand.
//
//   node --max-old-space-size=4096 tests/probes/md-save-memory.mjs [--mb 1] [--kind mixed|table] [--saves 300] [--every 50]
//        [--gap 200] [--keys 2] [--paragraphs 8] [--server-heap 4096] [--snaps 50,300] [--cpu 20-40] [--check-page 0]
//        [--rest 0] [--close-page] [--beside read,text,save] [--beside-at 300] [--beside-every 1] [--agent-every 0] [--out <folder>] [--quiet] [--natural]
//
// A file of about --mb MiB (`mixed`: tests/fixtures/formats/generate.mjs markdownOfSize, headings, paragraphs, lists, a table,
// code and a quote again and again, cut at a section; `table`: denseTablesOfSize) in a temporary folder, served by a server of
// its own (`--serve`: this file again in a child process, the folder's runtime as the server makes it, started with
// --expose-gc and --max-old-space-size=--server-heap, the Markdown worker's heap the same as V8 gives a worker of that process),
// its page in this process (the commit src/editor/page/commit.mjs builds for words typed at the end of a paragraph that is a
// unit of its own, made of the page's map; --check-page N: the first N built by the editor's own code in jsdom as well, as
// tests/unit/folder-edit.mjs drives it, and compared), --saves saves of --keys characters typed at the end of one of
// --paragraphs paragraphs spread over the file, in turn, each sent as the page's autosave sends it (POST /__gallery/edit/commit,
// a request id of its own) and its answer taken in (its ids and hashes), then --gap ms with nothing sent. For each save: its time, and the longest the server's thread stood still from the request to
// the end of the gap (a 10 ms timer's lateness, the longest; those past 50 ms summed). Every --every saves the server's memory:
// as it is, then after a full collection of its thread and of its Markdown worker's (the worker's through the inspector's
// NodeWorker domain): RSS, the thread's heap used, its external memory, the worker's heap used. At --snaps saves, a heap snapshot
// of the server's thread after a collection (in --out: compare two with tests/probes/heap-diff.mjs). --cpu a-b: a CPU profile of
// the server's thread from save a to save b, and one of its Markdown worker (in --out). At the end every word typed is looked for in the file: each once.
// --natural: measure without forcing collection at each sample, to include memory kept during normal editing. Do not combine
// with --snaps, which forces collection. --rest still ends the worker after the idle sample.
// --close-page with --natural: keep the page's event stream open through the saves, then close it.
// Sample after 2, 6.5 and 10 s with no collection requested by the probe. Use the app's normal Node flags.
// --rest N: then N seconds with nothing sent and the server's memory again, and again once its Markdown worker is ended (as it
// ends after five minutes with nothing to do): what of its RSS the process gives back by itself, and what was the worker's.
// --beside kinds (md-async-put, 2026-12-16): during every --beside-every-th save, --beside-at ms after it is sent, a request of
// another document of the folder, the kinds in turn, and how long it took to come back: `read` the page of a small Markdown file
// (served once before the saves), `text` the page of a small plain text file, `save` a save of the small Markdown file (its
// Markdown worker's put waits for the big file's: one worker). What a thread that waits on the worker holds up beside it.
// --agent-every N (md-async-put): before every N-th save another program's write, a paragraph put at the end of the big file
// and the file read by the server (its review's look begun: `agentLook`, the longest the thread stood still in the 3 s after),
// so that from the first on every save is replayed on the baseline under review as well (changes.mjs `wrote`); the save right
// after one marked `agent` (its commit reads their text first). Their paragraphs are looked for in the file at the end as well.
// The machine's load is said before and after (other programs move every number here).
import "../unit/workspace-env.mjs";
import { fork } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import inspector from "node:inspector";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import v8 from "node:v8";
import { denseTablesOfSize, markdownOfSize } from "../fixtures/formats/generate.mjs";
import { removedAtExit } from "../sweep-temp.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const round = (value, digits = 0) => (value === null || value === undefined ? null : Math.round(value * 10 ** digits) / 10 ** digits);
const MB = 2 ** 20;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const natural = process.argv.includes("--natural");
if (natural && process.argv.includes("--snaps")) throw new Error("Choose --natural or --snaps, not both");
const TOKEN = "d".repeat(32);

if (process.argv.includes("--serve")) await serve();
else await drive();

// ---------- the server (the child) ----------
async function serve() {
  const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
  const { createDocumentLifecycle } = await import("../../src/server/document-lifecycle.mjs");
  const { createDocumentStates } = await import("../../src/server/document-states.mjs");
  const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
  const { newFolderId } = await import("../../src/core/ids.mjs");
  const [root, state] = process.argv.slice(process.argv.indexOf("--serve") + 1);
  const quiet = { warn() {}, info() {} };
  const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry(), states: createDocumentStates(), logger: quiet });
  const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state, watch: false, token: TOKEN, logger: quiet, lifecycle });
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => {
    response.statusCode = 500;
    response.end(String(error?.stack ?? error));
  }));
  await runtime.ready;
  process.on("disconnect", () => process.exit(0)); // its driver gone (ended, or stopped by a watchdog): this one too
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const idOf = (name) => runtime.store().list().find((doc) => doc.path === name)?.id ?? null;
  const slug = idOf("big.md");
  const beside = { small: idOf("small.md"), text: idOf("notes.txt") };

  // The thread's stalls: a 10 ms timer's lateness each time it came, the longest and those past 50 ms since the last ask.
  let late = 0;
  let stalls = [];
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const lateness = now - last - 10;
    if (lateness > late) late = lateness;
    if (lateness > 50) stalls.push(lateness);
    last = now;
  }, 10).unref();

  // The inspector: this thread's CPU profile, and the Markdown worker's collection and heap (its NodeWorker domain).
  const session = new inspector.Session();
  session.connect();
  const post = (method, params = {}) => new Promise((resolve, reject) => session.post(method, params, (error, result) => (error ? reject(error) : resolve(result))));
  const workers = new Map(); // sessionId -> url
  const waiting = new Map();
  let serial = 0;
  session.on("NodeWorker.attachedToWorker", ({ params }) => workers.set(params.sessionId, params.workerInfo?.url ?? ""));
  session.on("NodeWorker.detachedFromWorker", ({ params }) => workers.delete(params.sessionId));
  session.on("NodeWorker.receivedMessageFromWorker", ({ params }) => {
    const message = JSON.parse(params.message);
    if (message.id !== undefined && waiting.has(message.id)) {
      waiting.get(message.id)(message);
      waiting.delete(message.id);
    }
  });
  await post("NodeWorker.enable", { waitForDebuggerOnStart: false });
  const inWorker = (sessionId, method, params = {}) => new Promise((resolve) => {
    const id = ++serial;
    waiting.set(id, resolve);
    post("NodeWorker.sendMessageToWorker", { sessionId, message: JSON.stringify({ id, method, params }) }).catch(() => resolve(null));
    setTimeout(() => waiting.has(id) && (waiting.delete(id), resolve(null)), 60_000).unref();
  });
  let profiled = null; // the worker whose profile runs
  const markdownWorker = () => [...workers].find(([, url]) => /markdown-worker/.test(url))?.[0] ?? null;
  async function workerMemory(collect) {
    const id = markdownWorker();
    if (!id) return null;
    if (collect) {
      await inWorker(id, "HeapProfiler.enable");
      await inWorker(id, "HeapProfiler.collectGarbage");
      await inWorker(id, "HeapProfiler.collectGarbage");
    }
    const usage = await inWorker(id, "Runtime.getHeapUsage");
    return usage?.result ? { used: round(usage.result.usedSize / MB), total: round(usage.result.totalSize / MB) } : null;
  }
  const memory = async (collect) => {
    if (collect) {
      globalThis.gc();
      await sleep(50);
      globalThis.gc();
    }
    const usage = process.memoryUsage();
    const heap = v8.getHeapStatistics();
    return { rss: round(usage.rss / MB), heapUsed: round(usage.heapUsed / MB), heapTotal: round(usage.heapTotal / MB), external: round(usage.external / MB), arrayBuffers: round(usage.arrayBuffers / MB), heapLimit: round(heap.heap_size_limit / MB), worker: await workerMemory(collect) };
  };

  process.on("message", async ({ id, op, file, doc = slug }) => {
    let answer = null;
    try {
      if (op === "lag") {
        answer = { longest: round(late), stalled: round(stalls.reduce((sum, each) => sum + each, 0)), stalls: stalls.length };
        late = 0;
        stalls = [];
      } else if (op === "read") {
        const report = await runtime.edits().read(doc);
        answer = { text: report.text, version: report.version };
      } else if (op === "memory") {
        answer = { raw: await memory(false), collected: natural ? null : await memory(true) };
      } else if (op === "end-worker") {
        const { boundedState } = await import("../../src/formats/markdown/bounded.mjs");
        answer = boundedState({ reset: true });
      } else if (op === "snapshot") {
        globalThis.gc();
        answer = { file: v8.writeHeapSnapshot(file) };
      } else if (op === "cpu-start") {
        await post("Profiler.enable");
        await post("Profiler.setSamplingInterval", { interval: 500 });
        await post("Profiler.start");
        // The Markdown worker's too (its put, which the thread waits for), where one runs.
        const worker = markdownWorker();
        if (worker) for (const [method, params] of [["Profiler.enable", {}], ["Profiler.setSamplingInterval", { interval: 500 }], ["Profiler.start", {}]]) await inWorker(worker, method, params);
        profiled = worker;
        answer = true;
      } else if (op === "cpu-stop") {
        const { profile } = await post("Profiler.stop");
        await fs.writeFile(file, JSON.stringify(profile));
        const files = [file];
        const theirs = profiled && workers.has(profiled) ? await inWorker(profiled, "Profiler.stop") : null;
        if (theirs?.result?.profile) {
          const named = file.replace(/\.cpuprofile$/, "-worker.cpuprofile");
          await fs.writeFile(named, JSON.stringify(theirs.result.profile));
          files.push(named);
        }
        profiled = null;
        answer = { file, files };
      }
    } catch (error) {
      answer = { error: String(error?.stack ?? error) };
    }
    process.send({ id, answer });
  });
  process.send({ ready: true, port: server.address().port, slug, beside });
}

// ---------- the page and the saves (the parent) ----------
async function drive() {
  const { JSDOM } = await import("jsdom");
  const { createCommits } = await import("../../src/editor/page/commit.mjs");
  const { captureLayout, prepareBlock } = await import("../../src/editor/page/core.mjs");
  const { instrument } = await import("../../src/editor/source.mjs");
  const { randomRequestId } = await import("../../src/shared/ids.mjs");

  const SIZE_MB = Number(flag("--mb", 1));
  const KIND = flag("--kind", "mixed");
  const SAVES = Number(flag("--saves", 300));
  const EVERY = Number(flag("--every", 50));
  const GAP = Number(flag("--gap", 200));
  const KEYS = Number(flag("--keys", 2));
  // A shorter run visits only one paragraph per save. An unvisited paragraph has no
  // typed text to count (splitting the file at "" would count every character).
  const PARAGRAPHS = Math.min(SAVES, Number(flag("--paragraphs", 8)));
  const SERVER_HEAP = Number(flag("--server-heap", 4096));
  const SNAPS = new Set(String(flag("--snaps", "")).split(",").filter(Boolean).map(Number));
  const [CPU_FROM, CPU_TO] = String(flag("--cpu", "")).split("-").map(Number);
  const QUIET = process.argv.includes("--quiet");
  const CHECK_PAGE = Number(flag("--check-page", 0));
  const REST = Number(flag("--rest", 0));
  const closePage = process.argv.includes("--close-page");
  if (closePage && !natural) throw new Error("--close-page requires --natural");
  const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-save-memory-")));
  const OUT = flag("--out", null) ?? temporary;
  await fs.mkdir(OUT, { recursive: true });
  const began = performance.now();
  const say = (line) => QUIET || console.log(`[${round((performance.now() - began) / 1000, 1)} s] ${line}`);

  const cpuTimes = () => os.cpus().reduce((sum, cpu) => ({ idle: sum.idle + cpu.times.idle, all: sum.all + Object.values(cpu.times).reduce((a, b) => a + b, 0) }), { idle: 0, all: 0 });
  const load = async (ms = 1500) => {
    const a = cpuTimes();
    await sleep(ms);
    const b = cpuTimes();
    return { cpuBusy: round((1 - (b.idle - a.idle) / Math.max(1, b.all - a.all)) * 100), freeMB: round(os.freemem() / MB), totalMB: round(os.totalmem() / MB) };
  };

  // The file: as the split view's probe makes its 1 MB (formats-baseline.mjs markdownOfBytes), cut at a section.
  const bytes = SIZE_MB * MB;
  const ofBytes = (make, scale) => {
    const text = make(Math.ceil(bytes / scale));
    if (Buffer.byteLength(text) <= bytes) return text;
    let low = 0;
    let high = text.length;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (Buffer.byteLength(text.slice(0, middle)) <= bytes) low = middle;
      else high = middle - 1;
    }
    const cut = text.lastIndexOf("\n## ", low);
    return `${text.slice(0, cut > 0 ? cut : low)}\n`;
  };
  const source = KIND === "table" ? denseTablesOfSize(bytes) : ofBytes(markdownOfSize, 1.4);
  const root = path.join(temporary, "folder");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "big.md");
  await fs.writeFile(file, source);
  // The documents beside it (--beside): a small Markdown file and a small plain text file.
  const BESIDE = String(flag("--beside", "")).split(",").filter(Boolean);
  const BESIDE_AT = Number(flag("--beside-at", 300));
  const BESIDE_EVERY = Number(flag("--beside-every", 1));
  const AGENT_EVERY = Number(flag("--agent-every", 0));
  const agentWords = [];
  const smallFile = path.join(root, "small.md");
  if (BESIDE.length) {
    await fs.writeFile(smallFile, `# 小文件\n\n${Array.from({ length: 12 }, (_, n) => `第 ${n + 1} 段，一些普通的字，写在一个小文件里。`).join("\n\n")}\n`);
    await fs.writeFile(path.join(root, "notes.txt"), `${Array.from({ length: 40 }, (_, n) => `第 ${n + 1} 行：一份普通的文本文件。`).join("\n")}\n`);
  }

  const machine = { cpu: os.cpus()[0]?.model, cores: os.cpus().length, node: process.version, before: await load() };
  say(`machine: ${machine.cores} cores, ${machine.before.cpuBusy}% busy, ${machine.before.freeMB} MB free`);

  const child = fork(fileURLToPath(import.meta.url), ["--serve", root, path.join(temporary, "state"), ...(natural ? ["--natural"] : [])], { execArgv: [...(closePage ? [] : ["--expose-gc"]), `--max-old-space-size=${SERVER_HEAP}`], stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const asked = new Map();
  let serial = 0;
  let ready;
  const started = new Promise((resolve) => (ready = resolve));
  child.on("message", (message) => {
    if (message.ready) return ready(message);
    asked.get(message.id)?.(message.answer);
    asked.delete(message.id);
  });
  const ask = (op, more = {}) => new Promise((resolve) => {
    const id = ++serial;
    if (!child.connected) return resolve({ error: "the server's process ended" });
    asked.set(id, resolve);
    child.send({ id, op, ...more });
  });
  // The server's process ended (stopped by a watchdog, out of memory): every ask still waiting answered so, not left hanging.
  child.on("exit", (code, signal) => {
    for (const [, resolve] of asked) resolve({ error: `the server's process ended (${code ?? signal})` });
    asked.clear();
  });
  const { port, slug, beside } = await started;
  const origin = `http://127.0.0.1:${port}`;
  const commitOf = (body) => fetch(`${origin}/__gallery/edit/commit`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": TOKEN }, body: JSON.stringify({ ...body, request: randomRequestId() }) });

  const result = { file: { kind: KIND, bytes: Buffer.byteLength(source), characters: source.length }, saves: SAVES, every: EVERY, gap: GAP, natural, keys: KEYS, serverHeap: SERVER_HEAP, machine, opened: null, memory: [], rows: [], files: [] };
  try {
    // The page served (the folder runtime's editor page), then its text read as the page's map has it.
    await ask("lag");
    let at = performance.now();
    const served = await fetch(`${origin}/generated/${slug}.html`);
    const html = await served.text();
    result.opened = { status: served.status, htmlBytes: Buffer.byteLength(html), ms: round(performance.now() - at), ...(await ask("lag")) };
    say(`the page served: ${result.opened.status}, ${round(result.opened.htmlBytes / MB, 1)} MB in ${result.opened.ms} ms, the thread still ${result.opened.longest} ms at most`);
    const report = await ask("read");
    const { html: instrumented, map } = instrument(report.text);
    map.profile = "markdown";
    let known = report.version;
    // The page as its commits name what it changed (src/editor/page/commit.mjs build: a text typed in a paragraph that is a unit
    // of its own, `self`): its opening version, each unit's id and hash as the page knows them (each answer's `ids` and `hashes`
    // taken in as apply takes them), the paragraph's words before and after, the ids the page knows its blocks by (pageIds). The
    // real page in jsdom builds each commit in some 25 s at 1 MB (its pass over every block), so it is made only with
    // --check-page N: the first N commits built both ways and compared, the real one sent.
    const modelOf = (map) => {
      const units = map.units.map((unit) => ({ blockId: unit.blockId ?? null, hash: unit.hash }));
      const opened = map.units.map((unit) => unit.hash);
      const paragraphs = map.blocks.filter((block) => block.tag === "p" && block.kind === "flow" && block.self && block.unit !== null && map.units[block.unit]?.kind === "paragraph" && map.units[block.unit].parent === null && block.inner.length > 20 && !block.inner.endsWith(">"));
      const refOf = (unit) => ({ key: unit, id: units[unit].blockId, hash: units[unit].hash, open: unit, openHash: opened[unit] });
      const requestOf = (host, words) => {
        const unit = host.block.unit;
        return { opening: map.version, texts: [{ key: `b${host.block.id}`, block: { unit: refOf(unit), self: true, before: host.before }, parts: [{ keep: true, html: host.before + words }] }], units: [], touch: [refOf(unit)], pageIds: units.map((each) => each.blockId).filter(Boolean) };
      };
      const takeIn = (receipt) => {
        for (const [key, id] of Object.entries(receipt.ids ?? {})) if (units[Number(key)]) units[Number(key)].blockId = id;
        for (const [key, hash] of Object.entries(receipt.hashes ?? {})) if (units[Number(key)]) units[Number(key)].hash = hash;
      };
      return { units, paragraphs, refOf, requestOf, takeIn };
    };
    const { units, paragraphs, requestOf, takeIn } = modelOf(map);
    const chosen = Array.from({ length: PARAGRAPHS }, (_, n) => paragraphs[Math.floor(((n + 0.5) * paragraphs.length) / PARAGRAPHS)]);
    const hosts = chosen.map((block) => ({ block, before: block.inner }));
    const typed = hosts.map(() => "");
    const letters = "abcdefghijklmnopqrstuvwxyz";
    say(`the page: ${map.blocks.length} text blocks, ${map.units.length} units, typing in ${hosts.length} of ${paragraphs.length} paragraphs`);
    // The documents beside it (--beside): their pages served once, as a reader's other pane has them open; the small Markdown
    // file's commits named as the big one's are, words typed at the end of its first paragraph.
    let small = null;
    if (BESIDE.length) {
      for (const doc of [beside.small, beside.text]) await (await fetch(`${origin}/generated/${doc}.html`)).text();
      const read = await ask("read", { doc: beside.small });
      const smallMap = instrument(read.text).map;
      smallMap.profile = "markdown";
      const model = modelOf(smallMap);
      small = { ...model, host: { block: model.paragraphs[0], before: model.paragraphs[0].inner }, known: read.version, typed: "", turn: 0 };
      result.beside = { kinds: BESIDE, at: BESIDE_AT, every: BESIDE_EVERY };
    }
    // One request of a document beside the big one, its kind's (the page of the small Markdown file, of the text file, a save of
    // the small file): how long it took to come back.
    const besideOnce = async (kind, save) => {
      const at = performance.now();
      if (kind === "read" || kind === "text") {
        const answer = await fetch(`${origin}/generated/${kind === "read" ? beside.small : beside.text}.html`);
        await answer.text();
        return { kind, ms: round(performance.now() - at), status: answer.status };
      }
      const words = `s${save}`;
      const response = await commitOf({ slug: beside.small, ...small.requestOf(small.host, words), known: small.known });
      const receipt = await response.json();
      if (response.status === 200 && receipt.ok) {
        small.known = receipt.version;
        small.host.before += words;
        small.typed += words;
        small.takeIn(receipt);
      }
      return { kind, ms: round(performance.now() - at), status: response.status, ok: receipt.ok === true };
    };
    // The real page (--check-page): its commits built by the editor's own code, compared with the ones above.
    let real = null;
    if (CHECK_PAGE > 0) {
      at = performance.now();
      const { document } = new JSDOM(instrumented).window;
      // (Each block's element found in one walk: a query of each in a page of tens of thousands is minutes in jsdom.)
      const elements = new Map([...document.querySelectorAll("[data-ge-block]")].map((node) => [node.getAttribute("data-ge-block"), node]));
      const baselines = new Map();
      for (const block of map.blocks) baselines.set(block.id, prepareBlock(elements.get(String(block.id)), block));
      let layout = captureLayout(document, map);
      const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
      real = { commits, elements };
      say(`the real page made in jsdom: ${round((performance.now() - at) / 1000, 1)} s`);
    }

    const memoryAt = async (save) => {
      const read = await ask("memory");
      result.memory.push({ save, ...read });
      say(`${typeof save === "number" ? `after ${save} saves` : save}: rss ${read.raw.rss} MB, heap ${read.raw.heapUsed} MB, worker ${read.raw.worker?.used ?? "-"} MB as they were` + (natural ? "" : `; collected: rss ${read.collected.rss} MB, heap ${read.collected.heapUsed} MB, external ${read.collected.external} MB, worker ${read.collected.worker?.used ?? "-"} MB`));
    };
    const stream = closePage ? new AbortController() : null;
    if (stream) {
      const events = await fetch(`${origin}/__gallery/events?slug=${slug}`, { signal: stream.signal });
      if (!events.ok) throw new Error(`page events: ${events.status}`);
    }
    await memoryAt(0);
    if (SNAPS.has(0)) result.files.push((await ask("snapshot", { file: path.join(OUT, "server-0.heapsnapshot") })).file);
    for (let save = 1; save <= SAVES; save++) {
      if (save === CPU_FROM) await ask("cpu-start");
      const which = (save - 1) % hosts.length;
      const host = hosts[which];
      // --keys characters typed at the paragraph's end: each save's its own, a letter and its number (so each is found once).
      const words = `${letters[Math.floor((save - 1) / hosts.length) % 26]}${save}`.padEnd(KEYS, "q");
      typed[which] += words;
      let request = requestOf(host, words);
      let built = null;
      if (real && save <= CHECK_PAGE) {
        real.elements.get(String(host.block.id)).innerHTML += words;
        built = real.commits.build();
        const shape = (asked) => JSON.stringify({ ...asked, pageIds: [...asked.pageIds].sort() });
        result.checked = [...(result.checked ?? []), { save, same: shape(built.request) === shape(request) }];
        if (shape(built.request) !== shape(request)) say(`save ${save}: the real page's commit is another:\n  ${JSON.stringify(built.request).slice(0, 600)}\n  ${JSON.stringify(request).slice(0, 600)}`);
        request = built.request;
      }
      // Another program's write before it (--agent-every): a paragraph at the file's end, the file read by the server.
      let agentLook = null;
      if (AGENT_EVERY > 0 && save % AGENT_EVERY === 0) {
        const words = `Agent 写的第 ${save} 段，在文件的最后。`;
        agentWords.push(words);
        await fs.writeFile(file, `${(await fs.readFile(file, "utf8")).replace(/\n*$/, "")}\n\n${words}\n`);
        await ask("lag");
        await ask("read");
        await sleep(3000);
        agentLook = (await ask("lag")).longest;
      }
      await ask("lag");
      at = performance.now();
      const sent = commitOf({ slug, ...request, known });
      // A request of a document beside it, --beside-at ms after the save was sent (while its put runs in the worker).
      const besideRun = small && save % BESIDE_EVERY === 0 ? sleep(BESIDE_AT).then(() => besideOnce(BESIDE[small.turn++ % BESIDE.length], save)) : null;
      const response = await sent;
      const receipt = await response.json();
      const ms = performance.now() - at;
      const besideRow = besideRun ? await besideRun : null;
      if (response.status !== 200 || !receipt.ok) throw new Error(`save ${save}: ${response.status} ${JSON.stringify(receipt).slice(0, 400)}`);
      known = receipt.version;
      host.before += words;
      takeIn(receipt);
      if (built) real.commits.apply(built.pending, receipt);
      await sleep(GAP);
      const stood = await ask("lag");
      const row = { save, ms: round(ms), wrote: receipt.wrote, conflicts: (receipt.texts ?? []).filter((entry) => entry.status !== "applied").length + (receipt.units ?? []).filter((entry) => entry.status !== "applied").length, ...stood, ...(besideRow ? { beside: besideRow } : {}), ...(agentLook !== null ? { agent: true, agentLook } : {}) };
      if (besideRow && (besideRow.status !== 200 || besideRow.ok === false)) say(`save ${save}: beside, ${besideRow.kind} answered ${besideRow.status}`);
      result.rows.push(row);
      if (row.conflicts || !row.wrote) say(`save ${save}: ${row.wrote ? "" : "nothing written; "}${row.conflicts} not applied: ${JSON.stringify(receipt.texts).slice(0, 300)}`);
      if (save === CPU_TO) result.files.push(...(await ask("cpu-stop", { file: path.join(OUT, `server-cpu-${CPU_FROM}-${CPU_TO}.cpuprofile`) })).files);
      if (save <= 3 || save % 10 === 0 || row.agent) say(`save ${save}: ${row.ms} ms, the thread still ${row.longest} ms at most (${row.stalled} ms in ${row.stalls} stalls)${besideRow ? `; beside, ${besideRow.kind} ${besideRow.ms} ms` : ""}${row.agent ? `; right after another program's write (its read: the thread still ${row.agentLook} ms at most)` : ""}`);
      if (save % EVERY === 0) await memoryAt(save);
      if (SNAPS.has(save)) result.files.push((await ask("snapshot", { file: path.join(OUT, `server-${save}.heapsnapshot`) })).file);
    }
    // Every word typed in the file, each once (none lost, none twice).
    const written = await fs.readFile(file, "utf8");
    const count = (text, words) => text.split(words).length - 1;
    result.words = { paragraphs: typed.length, each: typed.map((words) => count(written, words)), ok: typed.every((words) => count(written, words) === 1) };
    if (agentWords.length) {
      result.words.agent = agentWords.map((words) => count(written, words));
      result.words.ok = result.words.ok && result.words.agent.every((n) => n === 1);
    }
    // And the small file's (--beside save): its words typed, in the file once.
    if (small?.typed) {
      const smallText = await fs.readFile(smallFile, "utf8");
      result.words.small = count(smallText, small.typed);
      result.words.ok = result.words.ok && result.words.small === 1;
    }
    say(`the words typed in the file: ${result.words.ok ? "each once" : `NOT each once: ${result.words.each}`}`);
    if (stream) {
      await ask("lag");
      stream.abort();
      const closed = performance.now();
      for (const seconds of [2, 6.5, 10]) {
        await sleep(Math.max(0, seconds * 1000 - (performance.now() - closed)));
        await memoryAt(`closed ${seconds} s`);
      }
      result.afterClose = await ask("lag");
    }
    if (REST > 0) {
      await sleep(REST * 1000);
      await memoryAt(`after ${SAVES} saves and ${REST} s with nothing sent`);
      const ended = await ask("end-worker");
      await sleep(5000);
      await memoryAt(`then its Markdown worker ended (it ran: ${ended?.running === true}) and 5 s more`);
    }
  } finally {
    child.kill();
  }
  const spread = (list) => {
    const sorted = [...list].sort((a, b) => a - b);
    const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? null;
    return { p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] ?? null };
  };
  const besideOf = (kind) => spread(result.rows.filter((row) => row.beside?.kind === kind).map((row) => row.beside.ms));
  const reviewed = result.rows.filter((row) => AGENT_EVERY > 0 && row.save >= AGENT_EVERY);
  result.summary = { saveMs: spread(result.rows.map((row) => row.ms)), longest: spread(result.rows.map((row) => row.longest)), ...(AGENT_EVERY > 0 ? { reviewed: { saveMs: spread(reviewed.filter((row) => !row.agent).map((row) => row.ms)), longest: spread(reviewed.filter((row) => !row.agent).map((row) => row.longest)), agentSave: spread(reviewed.filter((row) => row.agent).map((row) => row.longest)), agentLook: spread(reviewed.filter((row) => row.agent).map((row) => row.agentLook)) } } : {}), ...(result.beside ? { beside: Object.fromEntries(result.beside.kinds.map((kind) => [kind, besideOf(kind)])) } : {}), memory: result.memory.map(({ save, raw, collected }) => ({ save, rss: raw.rss, heap: raw.heapUsed, worker: raw.worker?.used ?? null, collectedRss: collected?.rss ?? null, collectedHeap: collected?.heapUsed ?? null, collectedExternal: collected?.external ?? null, collectedWorker: collected?.worker?.used ?? null })) };
  result.machine.after = await load();
  await fs.mkdir(OUT, { recursive: true }); // (again: a folder of the system's temporary one may have been tidied away meanwhile)
  await fs.writeFile(path.join(OUT, "md-save-memory.json"), `${JSON.stringify(result, null, 1)}\n`);
  say(`a save: p50 ${result.summary.saveMs.p50} ms, p95 ${result.summary.saveMs.p95} ms; the thread still p50 ${result.summary.longest.p50} ms, p95 ${result.summary.longest.p95} ms, at most ${result.summary.longest.max} ms`);
  if (result.summary.reviewed) say(`under review (after the first write of another program's): a save p50 ${result.summary.reviewed.saveMs.p50} ms; the thread still p50 ${result.summary.reviewed.longest.p50} ms, p95 ${result.summary.reviewed.longest.p95} ms, at most ${result.summary.reviewed.longest.max} ms; the save right after their write, the thread still at most ${result.summary.reviewed.agentSave.max} ms; their write read, at most ${result.summary.reviewed.agentLook.max} ms`);
  for (const [kind, spreadOf] of Object.entries(result.summary.beside ?? {})) say(`beside, ${kind}: p50 ${spreadOf.p50} ms, p95 ${spreadOf.p95} ms, at most ${spreadOf.max} ms`);
  say(`machine after: ${result.machine.after.cpuBusy}% busy, ${result.machine.after.freeMB} MB free; ${path.join(OUT, "md-save-memory.json")}`);
  process.exit(result.words?.ok ? 0 : 1);
}
