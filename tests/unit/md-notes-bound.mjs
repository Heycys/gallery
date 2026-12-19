import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { newFolderId } from "../../src/core/ids.mjs";
import { reportUnits } from "../../src/editor/annotations.mjs";
import { boundedState, headingsOf } from "../../src/formats/markdown/bounded.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { checkAnnotations, excerptOf } from "../../src/shared/annotations.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// A Markdown file's 批注 checked after a write away from the server's thread (md-notes-bound; docs/folders.md "Notes on a Markdown
// file"): its page's units, the check and their lines in the worker its view is read in (src/formats/markdown/bounded.mjs
// noteCheckIn), the server's thread going on meanwhile.
//   the thread: an Agent's writes of a file of some 400 KB with twenty notes (the words of three of them taken out), the check
//         after it (settle) and the page's GET then: the longest the thread stood still in each far less than the check took (it
//         stood still for all of it before: the units of its page parsed on it), the check's answer what this thread makes of
//         them (the lost said, the found ones on the lines of this version), the .md as the Agent wrote it;
//   the check not made (past its time: GALLERY_MARKDOWN_LIMIT of 1 ms once the views are made): the notes listed as they are kept,
//         none judged (no `states`, `unchecked` said), none said lost, their lines `stale` where they are of another version,
//         annotations.json and the .md not written; within its time again, checked.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-notes-bound-")));
const TOKEN = "e".repeat(32);
const quiet = { warn() {}, info() {} };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The file: sections of a mixed shape (a heading, bold, italics, a link, a list, a table, a quote, code) until some 400 KB.
const lines = ["# 大文件", ""];
let size = 0;
for (let n = 1; size < 400_000; n += 1) {
  const part = [
    `## 第 ${n} 节`, "",
    `第 ${n} 段：这里是一段普通的文字，有**加粗的 ${n}**和 *斜体*，还有一个[链接](https://example.com/${n})，写得长一点好像真的文档那样。`, "",
    `- 列表 ${n} 的第一项`, `- 列表 ${n} 的第二项，带 \`code${n}\``, "",
    `| 名称 | 数 ${n} |`, "| --- | --- |", `| 甲 ${n} | ${n * 3} |`, "",
    `> 引用 ${n} 的一句话。`, "",
    "```js", `const value${n} = ${n};`, "```", "",
  ];
  lines.push(...part);
  size += Buffer.byteLength(part.join("\n"));
}
const SECTIONS = lines.filter((line) => line.startsWith("## ")).length;
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
const file = path.join(root, "big.md");
await fs.writeFile(file, lines.join("\n"));

const states = createDocumentStates();
const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry(), states, logger: quiet });
const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: quiet, lifecycle });
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));

// The thread's stalls: the lateness of a 5 ms timer, the longest of a step.
let late = 0;
let last = performance.now();
const lag = setInterval(() => {
  const now = performance.now();
  late = Math.max(late, now - last - 5);
  last = now;
}, 5);
async function timed(job) {
  await sleep(30);
  late = 0;
  last = performance.now();
  const start = performance.now();
  const answer = await job();
  await sleep(30);
  return { answer, ms: performance.now() - start - 30, longest: late };
}

try {
  await runtime.ready;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const edits = runtime.edits();
  const slug = runtime.store().list().find((doc) => doc.path === "big.md").id;
  const get = async () => {
    const response = await fetch(`${origin}/__gallery/edit/annotations?slug=${slug}`, { headers: { "X-Gallery-Token": TOKEN } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const post = async (route, body) => {
    const response = await fetch(`${origin}/__gallery/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const notesFile = states.for(slug).annotations;

  // Twenty notes on bold words through the file.
  const first = await edits.read(slug);
  const units = reportUnits(first.text);
  const every = Math.floor(SECTIONS / 21);
  const items = Array.from({ length: 20 }, (_, n) => {
    const section = (n + 1) * every;
    const unit = units.find((each) => each.text.startsWith(`第 ${section} 段：`));
    const quote = `加粗的 ${section}`;
    const at = unit.text.indexOf(quote);
    const anchor = { kind: "text", blocks: [unit.id], ...excerptOf(unit.text, at, at + quote.length) };
    return { id: `bound${String(n).padStart(3, "0")}`, text: `批注 ${n}`, anchor };
  });
  await post("edit/annotations", { slug, restore: items });
  await get();
  await post("edit/settle", { slug }); // each found: none waited for any more

  // ---------- the thread goes on while the notes are checked after a write ----------
  const ratios = [];
  for (let round = 1; round <= 2; round += 1) {
    // A few words put in near the end; the first time, the bold words of the first three notes taken out too.
    let text = (await fs.readFile(file, "utf8")).replace(`第 ${SECTIONS - round} 段：`, `第 ${SECTIONS - round} 段：Agent 写的，`);
    if (round === 1) for (const n of [0, 1, 2]) text = text.replace(`**加粗的 ${(n + 1) * every}**`, "**改掉了**");
    await fs.writeFile(file, text);
    const read = await edits.read(slug); // the page's read of it (its view: the engine's own, before the check)
    const settle = await timed(() => post("edit/settle", { slug }));
    const listed = await timed(get);
    ratios.push({ round, check: Math.round(settle.ms), still: Math.round(settle.longest), get: Math.round(listed.ms), getStill: Math.round(listed.longest) });
    // What this thread makes of them (the check as it was made before: reportUnits, checkAnnotations).
    const kept = JSON.parse(await fs.readFile(notesFile, "utf8")).items;
    const here = checkAnnotations(kept, reportUnits(read.text), { searchAll: true });
    assert.deepEqual(settle.answer.notes.lost.map((each) => each.id).sort(), ["bound000", "bound001", "bound002"], `round ${round}: the three lost said by settle`);
    assert.deepEqual(listed.answer.states, Object.fromEntries(here.states), `round ${round}: the states as this thread finds them`);
    assert.deepEqual(listed.answer.items.map((item) => item.id), here.items.map((item) => item.id), `round ${round}: in page order as this thread puts them`);
    const found = listed.answer.items.find((item) => item.id === "bound010");
    assert.ok(found?.lines?.exact && found.stale === false, `round ${round}: a found one on the lines of this version, exact`);
    assert.equal(await fs.readFile(file, "utf8"), text, `round ${round}: the .md as the Agent wrote it`);
  }
  console.log(`md-notes-bound: the check after a write of ${Math.round(size / 1024)} KB with 20 notes, the server's thread: ${ratios.map((each) => `round ${each.round} check ${each.check} ms, still ${each.still} ms at most; GET ${each.get} ms, still ${each.getStill} ms`).join("; ")}`);
  // Before, the thread stood still for all of the check (its page's units parsed on it, then checkAnnotations): some nine tenths
  // of its time; now for a few ms of it. The best of two rounds, so that one collection that lands in it says nothing.
  assert.ok(ratios.some((each) => each.still < each.check / 2), `the thread went on while the check was made: ${JSON.stringify(ratios)}`);

  // ---------- the check not made: listed as kept, unchecked, nothing lost or written ----------
  {
    const text = (await fs.readFile(file, "utf8")).replace(`第 ${SECTIONS - 5} 段：`, `第 ${SECTIONS - 5} 段：又写了，`);
    await fs.writeFile(file, text);
    await edits.read(slug); // its views made within their time (this thread keeps them: read again, no job of the worker's)
    const before = await fs.readFile(notesFile, "utf8");
    // Each with a worker loaded first (a worker starting is given more than its job's time: bounded.mjs STARTUP), then 1 ms.
    const limited = async (job) => {
      assert.equal(headingsOf("# a\n", {}).length, 1, "the worker loaded");
      process.env.GALLERY_MARKDOWN_LIMIT = "1";
      try {
        return await job();
      } finally {
        delete process.env.GALLERY_MARKDOWN_LIMIT;
      }
    };
    const listed = await limited(get);
    const settled = await limited(() => post("edit/settle", { slug }));
    assert.deepEqual(settled.notes ?? { lost: [], ambiguous: [] }, { lost: [], ambiguous: [] }, "none said lost: none judged");
    assert.equal(listed.unchecked, "slow", "said unchecked");
    assert.equal(listed.states, undefined, "no states: the page keeps what it last heard");
    assert.deepEqual(listed.items.map((item) => item.id), JSON.parse(before).items.map((item) => item.id), "listed as they are kept");
    assert.ok(listed.items.filter((item) => item.lines).every((item) => item.stale === true), "their lines of the version before: stale");
    assert.equal(await fs.readFile(notesFile, "utf8"), before, "annotations.json not written");
    assert.equal(await fs.readFile(file, "utf8"), text, "the .md as it was");
    assert.ok(boundedState().ended >= 2, "the worker ended at the limit, each time");
    // Within its time again: checked, the three lost said, the found ones on the lines of this version.
    const again = await get();
    assert.equal(again.unchecked, undefined);
    assert.deepEqual(Object.keys(again.states).sort(), ["bound000", "bound001", "bound002"]);
    assert.ok(again.items.filter((item) => !item.id.match(/^bound00[0-2]$/)).every((item) => item.lines && item.stale === false), "found, on this version's lines");
  }
} finally {
  clearInterval(lag);
  server.closeAllConnections?.();
  server.close();
  await runtime.close?.();
}
console.log("md-notes-bound: the check of a Markdown file's notes after a write made in its worker, the server's thread going on; past its time listed as kept, unchecked");
process.exit(0);
