// How long the server's one thread stands still for the 批注 of a Markdown file shown as its text (md-notes-raw; docs/folders.md
// "Notes on a Markdown file"): a file of about --mb MB (past 2 MB: shown as its text) with --notes notes (--lost of them on words the
// file has nowhere), each one's words looked for in its lines by the worker of its own (bounded.mjs rawPlacesIn: a window of 1 MB at
// a time). The notes put back (the route's restore: its check the first scan), the page's GET of them (the scan remembered), an
// Agent's line appended (the file another: scanned again by the next GET), 复制批注's GET (as=copy), and the page of the file itself
// (its raw text page: A6, what it costs without any of this, for comparison). Each step's wall time and the longest time the thread
// stood still in it (a 10 ms timer's lateness; the stalls past 50 ms summed too); the process's memory after; and, for comparison,
// the same scan made on this thread (createRawSearch over the whole text: what a GET would stand still for without the worker).
// Not part of kit:check, run by hand, in this process alone (no browser), its folders temporary ones:
//   node --max-old-space-size=2048 tests/probes/md-notes-raw-stall.mjs [--mb 3] [--notes 20] [--lost 2] [--no-page] [--json]
import "../unit/workspace-env.mjs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { newFolderId } from "../../src/core/ids.mjs";
import { createRawSearch } from "../../src/formats/markdown/note-places.mjs";
import * as bounded from "../../src/formats/markdown/bounded.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { removedAtExit } from "../sweep-temp.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const MB = Number(flag("--mb", 3));
const NOTES = Number(flag("--notes", 20));
const LOST = Number(flag("--lost", 2));
const PAGE = !process.argv.includes("--no-page");
const JSON_OUT = process.argv.includes("--json");
const TOKEN = "e".repeat(32);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value) => Math.round(value);

// The file: sections of a heading, a paragraph with bold, a link and code, a list, until it is --mb MB of UTF-8.
const parts = ["# 很大的笔记\n\n"];
let size = Buffer.byteLength(parts[0]);
let sections = 0;
while (size < MB * 1_000_000) {
  sections += 1;
  const part = `## 第 ${sections} 节\n\n第 ${sections} 段：这里是一段普通的文字，有**加粗的 ${sections} 号**和 *斜体*，还有一个[链接](https://example.com/${sections})和 \`code${sections}\`，写得长一点好像真的文档那样。\n\n- 列表 ${sections} 的第一项\n- 列表 ${sections} 的第二项\n\n`;
  parts.push(part);
  size += Buffer.byteLength(part);
}
const TEXT = parts.join("");
const every = Math.max(1, Math.floor(sections / (NOTES + 1)));
const at = new Date().toISOString();
const ITEMS = Array.from({ length: NOTES }, (_, n) => {
  const section = (n + 1) * every;
  const quote = n < LOST ? `没有的字 ${n}` : `加粗的 ${section} 号和斜体`;
  return { id: `rawq${String(n).padStart(4, "0")}`, created: at, updated: at, text: `批注 ${n}`, anchor: { kind: "text", blocks: [], quote, prefix: "", suffix: "" }, place: { startLine: 3, endLine: 3, exact: true, version: "0123456789abcdef" } };
});

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-notes-raw-stall-")));
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
const file = path.join(root, "big.md");
await fs.writeFile(file, TEXT);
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
const memory = () => {
  const { rss, heapUsed } = process.memoryUsage();
  return { rss: round(rss / 2 ** 20), heap: round(heapUsed / 2 ** 20) };
};

let summary = null;
try {
  await runtime.ready;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const slug = runtime.store().list().find((doc) => doc.path === "big.md").id;
  const get = async (query = "") => (await fetch(`${origin}/__gallery/edit/annotations?slug=${slug}${query}`, { headers: { "X-Gallery-Token": TOKEN } })).json();
  const post = async (route, body) => (await fetch(`${origin}/__gallery/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) })).json();
  const placedOf = (answer) => ({ why: answer.why ?? null, found: answer.items?.filter((item) => item.lines && !item.stale).length ?? 0, stale: answer.items?.filter((item) => item.stale).length ?? 0 });

  const restored = await step("the notes put back (their first scan)", () => post("edit/annotations", { slug, restore: ITEMS }));
  const said = { restore: placedOf(restored) };
  said.get = placedOf(await step("the page's GET of them (remembered)", () => get()));
  // An Agent's line appended: the file another, scanned again.
  await fs.appendFile(file, "Agent 加在最后的一行。\n");
  said.after = placedOf(await step("the page's GET after a write (scanned again)", () => get()));
  const copied = await step("复制批注's GET (as=copy)", () => get("&as=copy"));
  said.copy = { why: copied.why ?? null, items: copied.items?.length ?? 0 };
  if (PAGE) await step("the file's own page (its raw text: A6, none of this)", async () => (await fetch(`${origin}/generated/${slug}.html`)).text());
  const after = memory();
  // The same scan made on this thread, for comparison (what a GET would stand still for without the worker).
  const here = await step("the same scan on this thread (for comparison)", async () => {
    const search = createRawSearch(ITEMS);
    search.whole(await fs.readFile(file, "utf8"));
    return search.end("0123456789abcdef");
  });
  said.here = Object.values(here).filter((place) => place?.raw).length;
  summary = {
    file: { mb: Math.round(size / 100_000) / 10, sections, notes: NOTES, lost: LOST },
    said,
    worker: bounded.rawState(),
    memory: after,
    longest: Math.max(0, ...steps.filter((row) => !/this thread|own page/.test(row.what)).map((row) => row.longest)),
    steps,
  };
} finally {
  clearInterval(lag);
  server.closeAllConnections?.();
  server.close();
  await runtime.close?.();
}
if (JSON_OUT) console.log(JSON.stringify(summary, null, 2));
else console.log(`${summary.file.mb} MB, ${NOTES} notes (${LOST} not found): found ${summary.said.get.found}, stale ${summary.said.get.stale}; the thread still ${summary.longest} ms at most for the notes; rss ${summary.memory.rss} MB, heap ${summary.memory.heap} MB; worker ${JSON.stringify(summary.worker)}`);
process.exit(0);
