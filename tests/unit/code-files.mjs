import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { formatOf, formats } from "../../src/formats/registry.mjs";
import { createFolderIndex } from "../../src/server/folder-index.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { previewFolder, scanFolder } from "../../src/server/folder-scan.mjs";
import { textLayout, unitsOfChanges } from "../../src/shared/text-units.mjs";

// Code files (A2 `code-text`; docs/folders.md "Code files"): the registry's `code` row
// (src/shared/format-rows.mjs) shown on the text surface, edited as a plain text file is, found where the reader looks for it and never
// listed for them. The rows' own fields are tests/unit/format-describe.mjs's; which program opens one outside Gallery is
// tests/unit/external-editor.mjs's. Here, on a folder's runtime:
//   - the scan, the card's counts, the tree and the search never see one (no scan makes a record of it; a watcher's news of a new one
//     makes none; its words are no part of the search), whatever its folder holds;
//   - a file named by its path (locate: gallery open, a link) gets its record, of the format "code", and the news of it is taken in as
//     any file's (an edit outside, a rename: its record the same);
//   - its page: the text as it is, the surface's language of its extension or its whole name (a Dockerfile), editable, the path a
//     copied reference names it by (`config.ref`: tests/unit/ref-path.mjs has the rule);
//   - its edits through the DocumentService keep a byte-order mark and the line endings of the file, and its versions are kept.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-code-files-"));
const TOKEN = "c".repeat(32);
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const root = path.join(temporary, "project");
const state = path.join(temporary, "project-state");
const FILES = {
  "note.md": "# 笔记\n\n正文 apple\n",
  "src/app.ts": "export const answer: number = 42;\nexport function hello(name: string) {\n  return `hi ${name}`;\n}\n",
  "src/util.py": "def double(x):\n    return x * 2\n",
  "scripts/run.ps1": "﻿Write-Host 'one'\r\nWrite-Host 'two'\r\n",
  "Dockerfile": "FROM node:22\nRUN npm ci\n",
  ".gitignore": "dist/\n",
  "Makefile": "all:\n\techo done\n",
  // H2 `code-ext-more`: a C++ source by its .cc, a Ruby Gemfile by its whole name, a Java properties file.
  "src/engine.cc": "#include <cstdio>\nint main() { std::puts(\"hi\"); return 0; }\n",
  "Gemfile": "source \"https://rubygems.org\"\ngem \"rake\"\n",
  "config/app.properties": "# server\nserver.port=8080\nname = Gallery\n",
  "style.css": "body { color: #333; }\n",
  "tool.exe": "MZ\u0000\u0001binary",
};
for (const [name, text] of Object.entries(FILES)) await write(path.join(root, ...name.split("/")), text);

// ---------- the scan and the card's counts: no code file ----------
{
  const { docs } = await scanFolder(root, { settings: { exclude: [], gitignore: true } });
  assert.deepEqual([...docs.keys()], ["note.md"], "a scan lists the Markdown file alone: code files are no scan's, an .exe is none of any format");
  const preview = await previewFolder(root, { exclude: [], gitignore: true });
  assert.deepEqual([preview.documents, preview.text], [1, 0], "the card counts none of them");
}

// ---------- the search index: a code file's row says index "name": found by its name, its words never read ----------
{
  const docs = [{ id: "f-note", path: "note.md", format: "markdown" }, { id: "f-code", path: "src/widget.ts", format: "code" }];
  // (The code file's name in the list is not its file's: a word of the name alone.)
  const store = { list: () => docs, fileOf: (id) => path.join(root, ...(id === "f-code" ? "src/app.ts" : "note.md").split("/")), write: async () => {} };
  const index = createFolderIndex({ store, file: path.join(temporary, "index.json"), options: (doc) => ({ doc: doc.id }), logger: { warn() {} } });
  const found = async (words) => {
    for (let tries = 0; tries < 100; tries += 1) {
      const answer = await index.search(words, { wait: 200 });
      if (!answer.pending) return answer.results.map(({ doc }) => doc.id).sort();
    }
    throw new Error("the index never finished");
  };
  assert.deepEqual(await found("apple"), ["f-note"], "the note's words are found as ever");
  assert.deepEqual(await found("answer"), [], "a code file's words are never read (its row's index is name)");
  assert.deepEqual(await found("widget"), ["f-code"], "its name is found");
  index.close?.();
}

const quiet = { warn() {}, info() {} };
const runtime = createFolderRuntime({ id: "fp-ddd444", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const tree = async (dir = "") => (await (await fetch(`${origin}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json());
const configOf = async (id) => {
  const response = await fetch(`${origin}/generated/${id}.html`);
  const body = await response.text();
  return { status: response.status, body, config: JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(body)?.[1] ?? "null") };
};
// A file opened by its path has an "explicit" record (A3: store.list() leaves it out, store.list({ explicit: true }) has it).
const idOf = (relative) => runtime.store().list({ explicit: true }).find((doc) => doc.path === relative)?.id ?? null;
const searched = async (words) => (await runtime.search(words, { wait: 5000 })).results.map((result) => result.doc.path).sort();
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) if (await test()) return true;
  return false;
};

try {
  // ---------- the runtime: no record, nothing listed ----------
  assert.deepEqual(runtime.store().list().map((doc) => doc.path), ["note.md"], "the registry holds the Markdown file alone");
  assert.deepEqual([(await tree()).documents.map((doc) => doc.name), (await tree()).folders.map((folder) => folder.name)], [["note.md"], []], "the tree: the Markdown file, no folder of code");

  // ---------- a file named by its path: its record, the format code, still listed nowhere ----------
  const located = {};
  // (A3: a dot name such as .gitignore is opened by its path too, its record the explicit one of a file the list leaves out.)
  for (const relative of ["src/app.ts", "src/util.py", "scripts/run.ps1", "Dockerfile", "Makefile", "style.css", ".gitignore", "src/engine.cc", "Gemfile", "config/app.properties"]) {
    const answer = await post("/__gallery/folder/locate", { path: relative });
    assert.equal(answer.status, 200, `${relative}: opened by its name (${JSON.stringify(answer.body)})`);
    assert.equal(answer.body.doc.format, "code", `${relative}: the format code`);
    assert.equal(answer.body.doc.name, relative.split("/").pop());
    assert.equal(answer.body.doc.unlisted, relative === ".gitignore" ? "dot" : "open", `${relative}: the column does not list it, and says why`);
    located[relative] = answer.body.doc.id;
    assert.equal(idOf(relative), answer.body.doc.id, `${relative}: its record`);
  }
  // A second ask is the same file (the same id), never a second record.
  assert.equal((await post("/__gallery/folder/locate", { path: "src/app.ts" })).body.doc.id, located["src/app.ts"], "the same file, the same id");
  // A file of no format (an .exe) is not opened, as ever.
  assert.equal((await post("/__gallery/folder/locate", { path: "tool.exe" })).status, 415, "an .exe that is no text: no format, none sniffed (A3), not opened");
  assert.deepEqual([(await tree()).documents.map((doc) => doc.name), (await tree()).folders.map((folder) => folder.name)], [["note.md"], []], "opened, still listed nowhere: no row in the tree, no folder of theirs");
  assert.deepEqual((await tree("src")).documents ?? [], [], "nor in their folder");
  assert.deepEqual(await searched("export"), [], "the search never reads its words");
  assert.deepEqual(await searched("Dockerfile"), [], "nor lists it by its name: it is no column's (quick open, A8, finds files by name)");
  assert.deepEqual(await searched("apple"), ["note.md"], "the Markdown file's words are found as ever");

  // ---------- the page: its text, its language by its name, editable ----------
  const expected = { "src/app.ts": "lang-typescript", "src/util.py": "lang-python", "scripts/run.ps1": "lang-powershell", Dockerfile: "lang-dockerfile", Makefile: null, "style.css": "lang-css", ".gitignore": null, "src/engine.cc": "lang-cpp", Gemfile: "lang-ruby", "config/app.properties": "lang-ini" };
  for (const [relative, language] of Object.entries(expected)) {
    const { status, config, body } = await configOf(located[relative]);
    assert.equal(status, 200, `${relative}: its page`);
    assert.deepEqual([config.format, config.language, config.editable, config.why, config.history, config.tier], ["code", language, true, null, true, "edit"], `${relative}: the text surface's page (${JSON.stringify([config.format, config.language, config.editable, config.why])})`);
    assert.equal(config.text, FILES[relative], `${relative}: its text as it is`);
    assert.deepEqual(config.ref, { path: relative, full: false }, `${relative}: the path a copied reference names it by (./ref-path.mjs): its path in the folder, no other folder having one there`);
    assert.ok(body.includes("src/editor/page/text-view/index.mjs") && !body.includes("src/editor/page/editor.mjs"), `${relative}: the text page, no document editor`);
  }

  // ---------- the path a copied reference names it by: its whole path where another registered folder has a file at that path ----------
  {
    const another = path.join(temporary, "another");
    await write(path.join(another, "src", "app.ts"), "export const other = 1;\n");
    await write(path.join(another, "src", "util.py"), "other = 1\n");
    const second = createFolderRuntime({ id: "fp-eee555", root, state: path.join(temporary, "project-state-second"), watch: false, token: TOKEN, logger: quiet, library: { roots: async () => [root, another] } });
    await second.ready;
    const twice = http.createServer((request, response) => second.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => twice.listen(0, "127.0.0.1", resolve));
    try {
      const at = `http://127.0.0.1:${twice.address().port}`;
      const locate = async (relative) => (await (await fetch(`${at}/__gallery/folder/locate`, { method: "POST", headers: { Origin: at, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify({ path: relative }) })).json()).doc.id;
      const page = async (docId) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(await (await fetch(`${at}/generated/${docId}.html`)).text())?.[1] ?? "null");
      assert.deepEqual((await page(await locate("src/app.ts"))).ref, { path: path.join(root, "src", "app.ts"), full: true }, "another folder holding src/app.ts too: the page's reference path is the whole path");
      assert.deepEqual((await page(await locate("Dockerfile"))).ref, { path: "Dockerfile", full: false }, "a path only this folder has: its path in the folder");
    } finally {
      await new Promise((resolve) => twice.close(resolve));
      await second.close();
    }
  }

  // ---------- news of a file taken in as any file's; no record made for a file never opened ----------
  await write(path.join(root, "src", "later.ts"), "export const later = 1;\n");
  await write(path.join(root, "src", "app.ts"), "export const answer: number = 43;\n");
  await runtime.noticed(["src/later.ts", "src/app.ts"]);
  assert.equal(idOf("src/later.ts"), null, "a new code file the watcher tells of: no record (no scan, no news makes one)");
  assert.equal(idOf("src/app.ts"), located["src/app.ts"], "a file opened: the same record after news of it");
  assert.equal((await configOf(located["src/app.ts"])).config.text, "export const answer: number = 43;\n", "its page reads the file as it is now");
  assert.equal((await post("/__gallery/folder/locate", { path: "src/later.ts" })).body.doc.format, "code", "asked for by its name: opened then");
  assert.ok(idOf("src/later.ts"), "its record");
  assert.deepEqual(runtime.store().list({ explicit: true }).map((doc) => doc.path).filter((each) => each !== "note.md").sort(), [".gitignore", "Dockerfile", "Gemfile", "Makefile", "config/app.properties", "scripts/run.ps1", "src/app.ts", "src/engine.cc", "src/later.ts", "src/util.py", "style.css"], "the records: the Markdown file's and the code files opened");

  // ---------- an edit keeps what the file has: a byte-order mark, its line endings; its versions kept ----------
  {
    const relative = "scripts/run.ps1";
    const file = path.join(root, ...relative.split("/"));
    const { config } = await configOf(located[relative]);
    const layout = textLayout(config.text);
    // 'one' -> 'uno', typed over the editor's text (a line break one "\n": the file's own, "\r\n", written back).
    const at = layout.shown.indexOf("one");
    const made = unitsOfChanges(layout, [{ from: at, to: at + 3, text: "uno" }, { from: layout.shown.length, to: layout.shown.length, text: "Write-Host 'three'\n" }]);
    const answer = await post("/__gallery/folder/text-edit", { slug: located[relative], version: config.version, request: "req-code-0001", base: config.sse, units: made.units });
    assert.deepEqual([answer.status, answer.body?.ok, answer.body?.wrote], [200, true, true], `the edit is written (${JSON.stringify(answer.body)})`);
    const bytes = await fs.readFile(file);
    assert.equal(bytes.toString("utf8"), "﻿Write-Host 'uno'\r\nWrite-Host 'two'\r\nWrite-Host 'three'\r\n", "its byte-order mark and its CRLF kept, the line typed written with the file's own ending");
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "the mark's three bytes");
    // A refused edit (a stale base: the file written outside since) writes nothing.
    await write(file, "﻿Write-Host 'outside'\r\n");
    const stale = await post("/__gallery/folder/text-edit", { slug: located[relative], version: config.version, request: "req-code-0002", base: config.sse, units: made.units });
    assert.equal(stale.body?.wrote === true, false, "the page's version is old: nothing written");
    assert.equal((await fs.readFile(file, "utf8")), "﻿Write-Host 'outside'\r\n", "the file as the other program left it");
  }

  // ---------- no edit engine of a document: a code file is no document of blocks ----------
  {
    const adapter = formats.byId("code");
    assert.equal(adapter.row, formatOf("a.ts"));
    assert.deepEqual([adapter.row.family, adapter.row.view, adapter.row.planner, adapter.row.engine ?? null], ["text", "text", "text", null]);
    assert.equal(adapter.capabilities({ size: 10 }).edit, true, "edited as text");
    assert.equal(typeof adapter.capabilities({ size: 20_000_001 }).edit, "string", "past 20 MB read only");
    const refused = await post("/__gallery/edit/commit", { slug: located["src/app.ts"], opening: null, texts: [], units: [], touch: [] });
    assert.ok(refused.status >= 400, "the block editor's commit refuses it");
  }
  // ---------- a file taken away is gone (404), not a stale page ----------
  await fs.rm(path.join(root, "src", "util.py"));
  await runtime.noticed(["src/util.py"]);
  assert.equal(await until(async () => (await fetch(`${origin}/generated/${located["src/util.py"]}.html`)).status === 404, 4000), true, "a file deleted outside: no page of it any more");
} finally {
  await new Promise((resolve) => server.close(resolve));
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true });
}

console.log("Checked code files: no scan, no count, no tree, no search of their words and no record from a watcher's news; a file named by its path gets its record (the format code), listed nowhere; its page (text, language by extension or whole name, editable, the path a reference names it by), news of it taken in, an edit keeping its byte-order mark and CRLF, a stale edit written nowhere, a deleted file gone.");
