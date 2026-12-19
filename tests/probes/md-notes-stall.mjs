// How long the server's one thread stands still for a Markdown file's 批注 after each write of it (md-notes-bound; docs/folders.md
// "Notes on a Markdown file"): a file of about --kb KiB (mixed: headings, bold, italics, links, lists, a table, a quote, code) with
// --notes notes (--lost of them whose words are no longer there), written by an Agent --rounds times; after each write the page's
// read of it (the view: the engine's own, which stands still as long as it ever did), then the check of its notes the write put
// off (the settle route: what the folder runtime's afterWrite runs 300 ms after the last write of a burst), then the page's GET of
// them. Each step's wall time and the longest time the thread stood still in it (a 10 ms timer's lateness, its longest; the
// stalls past 50 ms summed too); the process's memory after each round (the server and its Markdown worker are one process: its
// RSS, this thread's heap, the worker's; `--gc` with node's --expose-gc: this thread's collected first, what it holds then).
// Not part of kit:check, run by hand, in this process alone (no browser), its folders temporary ones:
//   node --max-old-space-size=2048 tests/probes/md-notes-stall.mjs [--kb 1000] [--notes 20] [--lost 0] [--rounds 3] [--no-page] [--json]
// `--no-page`: no page's read between a write and the check (an Agent writing a file no page has open: the check reads its view).
import "../unit/workspace-env.mjs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { newFolderId } from "../../src/core/ids.mjs";
import { reportUnits } from "../../src/editor/annotations.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import * as bounded from "../../src/formats/markdown/bounded.mjs";
import { excerptOf } from "../../src/shared/annotations.mjs";
import { removedAtExit } from "../sweep-temp.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const KB = Number(flag("--kb", 1000));
const NOTES = Number(flag("--notes", 20));
const LOST = Number(flag("--lost", 0));
const ROUNDS = Number(flag("--rounds", 3));
const PAGE = !process.argv.includes("--no-page");
const JSON_OUT = process.argv.includes("--json");
const GC = process.argv.includes("--gc") && typeof globalThis.gc === "function";
const TOKEN = "e".repeat(32);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value) => Math.round(value);

// The file: sections of the same mixed shape until it is --kb KiB of UTF-8.
const lines = ["# 大文件", ""];
let size = 0;
for (let n = 1; size < KB * 1024; n += 1) {
  const part = [
    `## 第 ${n} 节`, "",
    `第 ${n} 段：这里是一段普通的文字，有**加粗的 ${n}**和 *斜体*，还有一个[链接](https://example.com/${n})，写得长一点好像真的文档那样，接着再说几句别的话。`, "",
    `- 列表 ${n} 的第一项`, `- 列表 ${n} 的第二项，带 \`code${n}\``, "  - 子项", "",
    `| 名称 | 数 ${n} |`, "| --- | --- |", `| 甲 ${n} | ${n * 3} |`, "",
    `> 引用 ${n} 的一句话。`, "",
    "```js", `const value${n} = ${n};`, "```", "",
  ];
  lines.push(...part);
  size += Buffer.byteLength(part.join("\n"));
}
const SECTIONS = lines.filter((line) => line.startsWith("## ")).length;

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-notes-stall-")));
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
const file = path.join(root, "big.md");
await fs.writeFile(file, lines.join("\n"));
const quiet = { warn() {}, info() {} };
const states = createDocumentStates();
const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry(), states, logger: quiet });
const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: quiet, lifecycle });
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));

// The thread's stalls: a 10 ms timer's lateness each time it came (`late`: the longest), those past 50 ms kept (`stalls`).
let stalls = [];
let late = 0;
let last = performance.now();
const lag = setInterval(() => {
  const now = performance.now();
  const lateness = now - last - 10;
  late = Math.max(late, lateness);
  if (lateness > 50) stalls.push(lateness);
  last = now;
}, 10);
const steps = [];
async function step(what, job) {
  await sleep(60);
  stalls = [];
  late = 0;
  last = performance.now();
  const start = performance.now();
  const answer = await job();
  await sleep(60); // a stall at the very end seen
  const row = { what, ms: round(performance.now() - start - 60), longest: round(Math.max(late, ...stalls)), stalled: round(stalls.reduce((a, b) => a + b, 0)) };
  steps.push(row);
  if (!JSON_OUT) console.log(`${what}: ${row.ms} ms, the thread still ${row.longest} ms at most (${row.stalled} ms in all)`);
  return answer;
}
const memory = async () => {
  if (GC) globalThis.gc();
  const { rss, heapUsed } = process.memoryUsage();
  // (A tree made before this probe had it: no worker heap to read.)
  const worker = typeof bounded.workerHeap === "function" ? await bounded.workerHeap() : null;
  return { rss: round(rss / 2 ** 20), heap: round(heapUsed / 2 ** 20), worker };
};

const rounds = [];
try {
  await runtime.ready;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const edits = runtime.edits();
  const slug = runtime.store().list().find((doc) => doc.path === "big.md").id;
  const get = async () => (await fetch(`${origin}/__gallery/edit/annotations?slug=${slug}`, { headers: { "X-Gallery-Token": TOKEN } })).json();
  const post = async (route, body) => (await fetch(`${origin}/__gallery/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) })).json();

  const first = await step("the page's first read", () => edits.read(slug));
  if (NOTES > 0) {
    // The notes: on the bold words of every so many sections; --lost of them on words the file has nowhere.
    const units = reportUnits(first.text);
    const every = Math.max(1, Math.floor(SECTIONS / (NOTES + 1)));
    const items = Array.from({ length: NOTES }, (_, n) => {
      const section = (n + 1) * every;
      const unit = units.find((each) => each.text.startsWith(`第 ${section} 段：`));
      const quote = `加粗的 ${section}`;
      const at = unit.text.indexOf(quote);
      const anchor = { kind: "text", blocks: [unit.id], ...excerptOf(unit.text, at, at + quote.length) };
      return { id: `seed${String(n).padStart(4, "0")}`, text: `批注 ${n}`, anchor: n < LOST ? { ...anchor, quote: `没有的字 ${n}` } : anchor };
    });
    await step("the notes put back", () => post("edit/annotations", { slug, restore: items }));
    await step("the page's GET of them", get);
  }
  for (let at = 1; at <= ROUNDS; at += 1) {
    // The Agent's write: a few words in a paragraph past the notes' (none of their words changed).
    const text = (await fs.readFile(file, "utf8")).replace(`第 ${SECTIONS - at} 段：`, `第 ${SECTIONS - at} 段：Agent 写的，`);
    await fs.writeFile(file, text);
    if (PAGE) await step(`round ${at}: the page's read after the write`, () => edits.read(slug));
    const settled = await step(`round ${at}: the check after it (settle)`, () => post("edit/settle", { slug }));
    const answer = await step(`round ${at}: the page's GET then`, get);
    const placed = answer.items?.filter((item) => item.lines && !item.stale).length ?? 0;
    const said = { round: at, lost: settled.notes?.lost?.length ?? 0, ambiguous: settled.notes?.ambiguous?.length ?? 0, states: Object.keys(answer.states ?? {}).length, placed, ...(await memory()) };
    rounds.push(said);
    if (!JSON_OUT) console.log(`round ${at}: lost ${said.lost}, ambiguous ${said.ambiguous}, ${placed} of ${answer.items?.length ?? 0} on lines of this version; rss ${said.rss} MB, heap ${said.heap} MB, the worker's heap ${said.worker ?? "?"} MB`);
  }
} finally {
  clearInterval(lag);
  server.closeAllConnections?.();
  server.close();
  await runtime.close?.();
}
const checks = steps.filter((row) => /settle/.test(row.what));
const gets = steps.filter((row) => /GET then/.test(row.what));
const summary = {
  file: { kb: round(size / 1024), sections: SECTIONS, notes: NOTES, lost: LOST, page: PAGE },
  check: { longest: Math.max(0, ...checks.map((row) => row.longest)), ms: checks.map((row) => row.ms) },
  get: { longest: Math.max(0, ...gets.map((row) => row.longest)), ms: gets.map((row) => row.ms) },
  steps,
  rounds,
};
if (JSON_OUT) console.log(JSON.stringify(summary, null, 2));
else console.log(`the check after a write: the thread still ${summary.check.longest} ms at most; the page's GET then: ${summary.get.longest} ms at most`);
process.exit(0);
