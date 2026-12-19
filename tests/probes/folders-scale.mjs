// Usage: node tests/probes/folders-scale.mjs [--docs 5000] [--folders 100] [--json 0] [--keep]
//
// The scale probe of local folders (stage P1b): a synthetic
// folder of --docs Markdown files in --folders folders (a level and a level below it), each a page or two of headings,
// paragraphs, lists, links, a table and now and then an HTML block, added through a real server, timing what the
// reader waits for: 添加文件夹…'s preview and its add, the column's first level (the folder read whole as its runtime
// starts; since C1 its first answer may be the registry's, `pending`: then also how long until it is whole, firstLevelWhole) and a folder opened, a document's page (its first and a second time), and 搜索文档: the first answer (the
// index starting), the whole folder read into the index, a search once it is, and after the server starts again (the
// index kept by each file's size and time: no file read). Writes nothing outside a temporary folder; not part of
// kit:check.
// --json N (MF-1 of the multi-format work): N small .json files besides, spread over the same folders (a
// plain text format, listed and searched as the notes are), and the FileRegistry's shard of the folder (files.json) measured;
// then JSON hidden (文件夹设置's 显示的格式) and the first level and a folder read again.
import "../unit/workspace-env.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { startProductionServer } from "../../src/server/production.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { folderStateDirectory } from "../../src/shared/folders.mjs";
import { bareFolderId } from "../../src/shared/project-id.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const DOCS = Number(flag("--docs", 5000));
const FOLDERS = Number(flag("--folders", 100));
const JSONS = Number(flag("--json", 0));
const keep = process.argv.includes("--keep");

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folders-scale-"));
process.env.GALLERY_DATA_DIR = path.join(temporary, "data");
process.env.GALLERY_DEFAULT_WORKSPACE = path.join(temporary, "home");
process.env.GALLERY_NO_BROWSER = "1";
const root = path.join(temporary, "notes");

// ---------- the folder ----------
let seed = 7;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const WORDS = "alpha beta gamma delta 文档 本地 文件夹 笔记 项目 计划 search index markdown gallery 周报 会议 总结 设计 测试 发布".split(" ");
const words = (count) => Array.from({ length: count }, () => WORDS[Math.floor(random() * WORDS.length)]).join(" ");
function note(index, folder) {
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
  await fs.writeFile(path.join(dir, `note-${index}.md`), note(index, folder));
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
const search = (words) => fetch(`${origin}/__gallery/workspace/search?q=${encodeURIComponent(words)}`).then((response) => response.json());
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
// The plain text files (MF-1): the registry's shard with them in it; JSON hidden, the column read again.
const shard = await fs.stat(path.join(folderStateDirectory(id), "files.json")).catch(() => null);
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
// The search index, in the data folder's cache (folder-runtime.mjs: cache/search/<folder id>.json).
const indexFile = await fs.stat(path.join(createDocumentStates().cache("search"), `${bareFolderId(id)}.json`)).catch(() => null);

console.log(JSON.stringify({
  docs: DOCS, json: JSONS, folders: FOLDERS, bytes, made: Math.round(made), topLevel: { folders: top.folders.length, documents: top.documents.length },
  ...(hiddenTop ? { topLevelJsonHidden: { folders: hiddenTop.folders.length, documents: hiddenTop.documents.length } } : {}),
  ms: numbers, indexBytes: indexFile?.size ?? null, registryBytes: shard?.size ?? null, cpu: os.cpus()[0]?.model, node: process.version,
}, null, 1));
if (!keep) await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
else console.log(`kept: ${temporary}`);
