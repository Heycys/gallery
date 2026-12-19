import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newFolderId } from "../../src/core/ids.mjs";
import { reportUnits } from "../../src/editor/annotations.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { squash } from "../../src/shared/annotations.mjs";
import { shownText } from "../../src/shared/text-units.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// 批注 made on a Markdown file's source view (md-notes-source; docs/folders.md "Notes on a Markdown file"): a put of a selection of
// the text the source page shows (`put.source` { start, end, base }: offsets of the file's text with no byte order mark and "\n"
// line breaks, of the file whose bytes' hash is `base`) made a note's anchor on the blocks its document's pages see (their shadow
// ids: the check finds it, on the lines of the selection), by the route and by a command's ask, on a file with a byte order mark
// and CRLF, CR alone, mixed line endings, front matter and marks; the selection on marks alone a whole block's (D7), in the front
// matter or the blank lines between blocks refused ("none", nothing kept), the base of another version refused ("moved", the
// version now), a body that is no selection refused, a file shown as its text refused ("raw", why: D6). Not a byte of the .md:
// its sha256, size and mtime as they were, no write by the folder store, the DocumentService or the source view's writer, no disk
// write that lands on it. The source page's stream told "notes <version>" as the document's pages are; its config's `notes`
// ({ any }) for a Markdown file read as a document alone, `any` whether it has some (D14).

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-notes-source-")));
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "markdown");
const SAMPLES = ["crlf-bom.md", "cr-only.md", "mixed-eol.md", "front-matter.md", "emphasis.md", "containers.md"];
const TOKEN = "f".repeat(32);
const quiet = { warn() {}, info() {} };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hash16 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

// ---------- the probes: every way the .md could be written (as md-notes.mjs's) ----------
const guarded = new Set();
const isGuarded = (file) => typeof file === "string" && guarded.has(path.resolve(file).toLowerCase());
const writes = [];
const watch = (object, name, test, by) => {
  const was = object[name];
  if (typeof was !== "function") return;
  object[name] = function probed(...args) {
    if (test(...args)) writes.push(`${by}.${name} ${args[0]}`);
    return was.apply(this, args);
  };
};
for (const name of ["writeFile", "appendFile", "truncate", "rm", "unlink", "utimes"]) watch(fs, name, (file) => isGuarded(file), "fs");
for (const name of ["rename", "copyFile", "cp"]) watch(fs, name, (_, to) => isGuarded(to), "fs");
watch(fs, "open", (file, flags = "r") => isGuarded(file) && /[wa+]/.test(String(flags)), "fs");
for (const name of ["writeFileSync", "appendFileSync", "truncateSync", "rmSync", "unlinkSync", "utimesSync"]) watch(fsSync, name, (file) => isGuarded(file), "fs");
for (const name of ["renameSync", "copyFileSync"]) watch(fsSync, name, (_, to) => isGuarded(to), "fs");
watch(fsSync, "openSync", (file, flags = "r") => isGuarded(file) && /[wa+]/.test(String(flags)), "fs");
syncBuiltinESMExports();

// ---------- the folder ----------
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
for (const name of SAMPLES) await fs.copyFile(path.join(FIXTURES, name), path.join(root, name));
const LINES = [
  "---", "title: 源码里的批注", "tags: [a, b]", "---", "",
  "# 标题一", "",
  "第一段，**很重要**的话在这里。", "",
  "- 列表第一项", "- 列表第二项", "",
  "## 小节", "",
  "第二段的字，[一个链接](https://example.com) 在后面。", "",
  "```js", "const x = 1;", "```", "",
];
const plain = LINES.join("\n");
await fs.writeFile(path.join(root, "src.md"), plain);
await fs.writeFile(path.join(root, "src-bom.md"), `﻿${LINES.join("\r\n")}`);
await fs.writeFile(path.join(root, "src-cr.md"), LINES.join("\r"));
await fs.writeFile(path.join(root, "told.md"), plain);
await fs.writeFile(path.join(root, "none.md"), plain);
await fs.writeFile(path.join(root, "raw-large.md"), `${plain}\n${"一行很长的字。".repeat(100_000)}\n`);
await fs.writeFile(path.join(root, "plain.txt"), "一个普通的文本文件。\n");

const files = sharedFileRegistry();
const states = createDocumentStates();
const lifecycle = createDocumentLifecycle({ files, states, logger: quiet });
const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: quiet, lifecycle });
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));
const streams = [];
try {
  await runtime.ready;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const edits = runtime.edits();
  const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  const fileOf = (relative) => path.join(root, ...relative.split("/"));

  const guardedIds = new Set();
  const store = runtime.store();
  watch(store, "write", (file) => isGuarded(file), "store");
  const mount = runtime.mount();
  for (const name of ["write", "writePlan"]) watch(mount, name, (slug) => guardedIds.has(slug), "mount");
  watch(mount, "writeText", (file) => isGuarded(file), "mount");
  watch(edits, "rewriteFile", (slug) => guardedIds.has(slug), "engine");
  const guard = (relative) => {
    guarded.add(path.resolve(fileOf(relative)).toLowerCase());
    guardedIds.add(idOf(relative));
  };
  const statOf = async (relative) => {
    const bytes = await fs.readFile(fileOf(relative));
    const stat = await fs.stat(fileOf(relative));
    return { sha: createHash("sha256").update(bytes).digest("hex"), size: stat.size, mtimeMs: stat.mtimeMs };
  };

  const get = async (slug, query = "") => {
    const response = await fetch(`${origin}/__gallery/edit/annotations?slug=${slug}${query}`, { headers: { "X-Gallery-Token": TOKEN } });
    return [response.status, await response.json()];
  };
  const post = async (body) => {
    const response = await fetch(`${origin}/__gallery/edit/annotations`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) });
    return [response.status, await response.json()];
  };
  const ask = (body) => runtime.ask("/__gallery/edit/annotations", body);
  const ok = ([status, answer], what) => {
    assert.equal(status, 200, `${what}: ${JSON.stringify(answer).slice(0, 400)}`);
    return answer;
  };
  const refused = ([status, answer], code, reason, what) => {
    assert.equal(status, code, `${what}: ${status} ${JSON.stringify(answer).slice(0, 300)}`);
    assert.equal(answer.ok, false, what);
    assert.equal(answer.reason, reason, `${what}: ${JSON.stringify(answer)}`);
    return answer;
  };
  const unitsOf = async (slug) => reportUnits((await edits.read(slug)).text);
  const itemOf = (answer, id) => answer.items.find((item) => item.id === id);
  // The source page's text of a file (what its editor holds: no byte order mark, "\n" line breaks) and the hash its page bases on.
  const shownOf = async (relative) => {
    const bytes = await fs.readFile(fileOf(relative));
    return { shown: shownText(bytes.toString("utf8")), base: hash16(bytes) };
  };
  // The line (from 1) of the shown text an offset is on.
  const lineAt = (shown, at) => shown.slice(0, at).split("\n").length;
  const range = (shown, words, from = 0) => {
    const start = shown.indexOf(words, from);
    assert.ok(start >= 0, `${JSON.stringify(words)} in the source`);
    return { start, end: start + words.length };
  };
  let serial = 0;
  const nextId = () => `ms${String(++serial).padStart(6, "0")}`;

  // ---------- a selection's words: a note on them, by the route and by a command's ask, every line ending ----------
  for (const relative of ["src.md", "src-bom.md", "src-cr.md"]) {
    const slug = idOf(relative);
    assert.ok(slug, `${relative} registered`);
    guard(relative);
    const before = await statOf(relative);
    const wrote = writes.length;
    const { shown, base } = await shownOf(relative);
    const units = await unitsOf(slug);
    const unitOf = (words) => units.find((unit) => unit.text.includes(words));
    for (const via of [{ name: "the route", change: post }, { name: "a command's ask", change: ask }]) {
      const label = `${relative}, ${via.name}`;
      // Words inside a paragraph, a bold's marks among them: the words alone, on the paragraph, exact on its line.
      {
        const id = nextId();
        const at = range(shown, "**很重要**的话");
        const answer = ok(await via.change({ slug, put: { id, text: "改得更清楚", source: { ...at, base } } }), `${label}: words`);
        const item = itemOf(answer, id);
        assert.equal(item.anchor.kind, "text", `${label}: a note on words`);
        assert.deepEqual(item.anchor.blocks, [unitOf("很重要").id], `${label}: on the paragraph's block, its shadow id`);
        assert.equal(squash(item.anchor.quote), squash("很重要的话"), `${label}: its words without the marks: ${JSON.stringify(item.anchor)}`);
        assert.equal(answer.states?.[id], undefined, `${label}: found`);
        assert.deepEqual(item.lines, { start: lineAt(shown, at.start), end: lineAt(shown, at.start), exact: true }, `${label}: on the selection's line`);
        assert.equal(item.status, "open", `${label}: open`);
      }
      // Across a list's two items: the words of both, on their blocks.
      {
        const id = nextId();
        const at = { start: shown.indexOf("第一项"), end: shown.indexOf("列表第二") + 4 };
        const item = itemOf(ok(await via.change({ slug, put: { id, text: "合成一项", source: { ...at, base } } }), `${label}: across`), id);
        assert.equal(item.anchor.kind, "text", `${label}: across two items, words`);
        assert.ok(item.anchor.blocks.length >= 2 && squash(item.anchor.quote).includes("第一项") && squash(item.anchor.quote).includes("列表第二"), `${label}: both items: ${JSON.stringify(item.anchor)}`);
      }
      // A link's words and its address: its words alone.
      {
        const id = nextId();
        const at = range(shown, "[一个链接](https://example.com)");
        const item = itemOf(ok(await via.change({ slug, put: { id, text: "换个链接", source: { ...at, base } } }), `${label}: link`), id);
        assert.equal(squash(item.anchor.quote), squash("一个链接"), `${label}: a link's words: ${JSON.stringify(item.anchor)}`);
      }
      // A heading's marks alone (D7): the heading whole. (Its first heading is no block where it is the page's title: a file of
      // CR alone, whose front matter's title is not read, src-cr.md; a title takes no note, as a Gallery document's.)
      {
        const id = nextId();
        const at = { start: shown.indexOf("## 小节"), end: shown.indexOf("## 小节") + 3 };
        const item = itemOf(ok(await via.change({ slug, put: { id, text: "标题再短点", source: { ...at, base } } }), `${label}: marks`), id);
        assert.equal(item.anchor.kind, "blocks", `${label}: on marks alone, the block whole: ${JSON.stringify(item.anchor)}`);
        assert.deepEqual(item.anchor.blocks, [unitOf("小节").id], `${label}: the heading's block`);
        assert.equal(item.lines?.exact, false, `${label}: its block's lines`);
      }
      // A code block's fence: the block whole.
      {
        const id = nextId();
        const at = range(shown, "```js");
        const item = itemOf(ok(await via.change({ slug, put: { id, text: "换种写法", source: { ...at, base } } }), `${label}: fence`), id);
        assert.equal(item.anchor.kind, "blocks", `${label}: a fence alone, the code block whole: ${JSON.stringify(item.anchor)}`);
      }
      // A caret in a paragraph: that block whole.
      {
        const id = nextId();
        const at = shown.indexOf("第二段的字");
        const item = itemOf(ok(await via.change({ slug, put: { id, text: "这一段", source: { start: at + 1, end: at + 1, base } } }), `${label}: caret`), id);
        assert.equal(item.anchor.kind, "blocks", `${label}: a caret, its block whole`);
      }
      // The front matter, the blank lines between blocks, past the last: no block's words, nothing kept.
      const count = ok(await get(slug), `${label}: listed`).items.length;
      for (const [what, at] of [
        ["the front matter", range(shown, "title: 源码里的批注")],
        ["the front matter's fences", { start: 0, end: 3 }],
        ["a blank line between blocks", { start: shown.indexOf("\n\n# 标题一") + 1, end: shown.indexOf("\n\n# 标题一") + 1 }],
      ]) refused(await via.change({ slug, put: { id: nextId(), text: "不该有", source: { ...at, base } } }), 409, "none", `${label}: ${what}`);
      assert.equal(ok(await get(slug), `${label}: listed again`).items.length, count, `${label}: none kept of a refused one`);
      // The base of another version: refused, the version now said.
      const moved = refused(await via.change({ slug, put: { id: nextId(), text: "旧的", source: { ...range(shown, "很重要"), base: "0".repeat(16) } } }), 409, "moved", `${label}: another base`);
      assert.equal(moved.version, base, `${label}: the version now`);
      // No selection: refused.
      for (const [what, source] of [
        ["no base", { start: 1, end: 2 }],
        ["start past end", { start: 9, end: 2, base }],
        ["negative", { start: -1, end: 2, base }],
        ["past the text", { start: 0, end: shown.length + 1, base }],
        ["not numbers", { start: "1", end: "2", base }],
        ["not an object", "x"],
      ]) refused(await via.change({ slug, put: { id: nextId(), text: "不对", source } }), 400, "body", `${label}: ${what}`);
      refused(await via.change({ slug, put: { id: nextId(), text: "两样", source: { ...range(shown, "很重要"), base }, anchor: { kind: "blocks", blocks: [unitOf("很重要").id], quote: "x" } } }), 400, "body", `${label}: a source and an anchor`);
      assert.equal(ok(await get(slug), `${label}: listed once more`).items.length, count, `${label}: none kept of a refused one`);
    }
    // The text written again by the reader (a put of its id with new words, its anchor as kept): as any note's.
    const first = ok(await get(slug), `${relative}: listed`).items[0];
    const rewritten = itemOf(ok(await post({ slug, put: { id: first.id, text: "改了批注的字", anchor: first.anchor } }), `${relative}: rewritten`), first.id);
    assert.equal(rewritten.text, "改了批注的字", `${relative}: its words rewritten`);
    // Settled and checked again: every note found, nothing of the file.
    const settled = ok(await get(slug), `${relative}: checked`);
    assert.deepEqual(settled.states ?? {}, {}, `${relative}: every note found: ${JSON.stringify(settled.states)}`);
    assert.deepEqual(await statOf(relative), before, `${relative}: its bytes, size and time as they were`);
    assert.deepEqual(writes.slice(wrote), [], `${relative}: nothing wrote it`);
  }

  // ---------- every fixture: a note on its first words, found where the source selection was ----------
  for (const relative of SAMPLES) {
    const slug = idOf(relative);
    guard(relative);
    const before = await statOf(relative);
    const wrote = writes.length;
    const { shown, base } = await shownOf(relative);
    // Each block's first run of letters that the file holds once (a word of its prose, no mark inside it): a note on it, on that block.
    const units = await unitsOf(slug);
    let made = 0;
    let words = 0;
    // (A block holding others, a list, a quote: its inner ones are what a selection of its words is on.)
    const holders = new Set(units.map((unit) => unit.parent).filter((parent) => parent !== null));
    for (const [at, unit] of units.entries()) {
      if (holders.has(at)) continue;
      const run = [...unit.text.matchAll(/[A-Za-z\u4e00-\u9fff]{3,}/g)].map((match) => match[0]).find((words) => shown.indexOf(words) === shown.lastIndexOf(words));
      if (!run) continue;
      const start = shown.indexOf(run);
      if (start < 0) continue;
      const id = nextId();
      const answer = ok(await post({ slug, put: { id, text: `批注 ${relative}`, source: { start, end: start + run.length, base } } }), `${relative}: made on ${run}`);
      const item = itemOf(answer, id);
      assert.ok(item.anchor.blocks.includes(unit.id), `${relative}: on ${run}'s block: ${JSON.stringify(item.anchor)}`);
      // Its words; an HTML block's, the block whole (its text is not the source's: D7).
      assert.ok(item.anchor.kind === "text" ? squash(item.anchor.quote).includes(squash(run)) : item.anchor.kind === "blocks" && item.anchor.blocks.length === 1, `${relative}: its words: ${JSON.stringify(item.anchor)}`);
      if (item.anchor.kind === "text") words++;
      assert.equal(answer.states?.[id], undefined, `${relative}: found`);
      assert.ok(item.lines && item.lines.start <= lineAt(shown, start) && item.lines.end >= lineAt(shown, start), `${relative}: on the selection's line: ${JSON.stringify(item.lines)} ${lineAt(shown, start)}`);
      made++;
    }
    assert.ok(made >= 1 && words >= 1, `${relative}: notes on its blocks (${made}, ${words} on words)`);
    assert.deepEqual(await statOf(relative), before, `${relative}: its bytes as they were`);
    assert.deepEqual(writes.slice(wrote), [], `${relative}: nothing wrote it`);
  }

  // ---------- a file shown as its text (past 2 MB): none made there (D6), its config with no notes ----------
  {
    const slug = idOf("raw-large.md");
    guard("raw-large.md");
    const before = await statOf("raw-large.md");
    const { base } = await shownOf("raw-large.md");
    const answer = refused(await post({ slug, put: { id: nextId(), text: "太大了", source: { start: 10, end: 14, base } } }), 409, "raw", "past 2 MB");
    assert.equal(answer.why, "large", "why: its size");
    assert.deepEqual(await statOf("raw-large.md"), before, "past 2 MB: its bytes as they were");
  }

  // ---------- the source page: its config's notes, its stream told ----------
  const configOf = (html) => JSON.parse(html.match(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? "{}");
  const sourceConfig = async (relative) => {
    const response = await fetch(`${origin}/generated/${idOf(relative)}.html?view=source`);
    assert.equal(response.status, 200, `${relative}'s source page`);
    return configOf(await response.text());
  };
  {
    assert.deepEqual((await sourceConfig("none.md")).notes, { any: false }, "a Markdown file with none: notes, none yet (D14)");
    assert.deepEqual((await sourceConfig("src.md")).notes, { any: true }, "one with some: any");
    // (One shown as its text: its notes there too, none made: md-notes-raw; its page knows it by its source's fallback.)
    const rawConfig = await sourceConfig("raw-large.md");
    assert.deepEqual([rawConfig.notes, rawConfig.source?.fallback], [{ any: false }, "large"], "one shown as its text: its notes there too");
    const txt = await fetch(`${origin}/generated/${idOf("plain.txt")}.html?view=source`);
    if (txt.status === 200) assert.equal(configOf(await txt.text()).notes, undefined, "a plain text file: none");
  }
  {
    const relative = "told.md";
    const slug = idOf(relative);
    guard(relative);
    const before = await statOf(relative);
    const heard = [];
    const stream = await new Promise((resolve, reject) => {
      const request = http.get(`${origin}/__gallery/events?slug=${slug}&view=source`, (response) => {
        response.setEncoding("utf8");
        response.on("data", (chunk) => heard.push(...chunk.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6))));
        resolve(request);
      });
      request.on("error", reject);
    });
    streams.push(stream);
    const end = Date.now() + 5000;
    while (!heard.some((line) => line.startsWith("source ")) && Date.now() < end) await sleep(50);
    assert.ok(heard.some((line) => line.startsWith("source ")), `the source page told its bytes first: ${JSON.stringify(heard)}`);
    const { shown, base } = await shownOf(relative);
    const answer = ok(await post({ slug, put: { id: nextId(), text: "告诉源码页", source: { ...range(shown, "很重要"), base } } }), "a note on the told file");
    const until = Date.now() + 5000;
    while (!heard.some((line) => line.startsWith("notes ")) && Date.now() < until) await sleep(50);
    const told = heard.filter((line) => line.startsWith("notes "));
    assert.ok(told.length >= 1, `the source page told its notes changed: ${JSON.stringify(heard)}`);
    assert.ok(answer.version, "the answer's version");
    assert.deepEqual(await statOf(relative), before, "told: its bytes as they were");
  }
  assert.deepEqual(writes, [], `nothing of any .md written: ${JSON.stringify(writes)}`);
  console.log(`md-notes-source: 批注 made on a Markdown file's source view: words, marks alone, a caret, a fence, a link, across two items, by the route and by a command's ask, with a byte order mark and CRLF, CR alone and ${SAMPLES.length} fixtures, each found on its selection's lines; the front matter and the blank lines refused (none), another base (moved), no selection (body), past 2 MB (raw); the source page's config and stream told; not a byte of any .md written.`);
} finally {
  for (const stream of streams) stream.destroy();
  server.closeAllConnections?.();
  server.close();
  await runtime.close?.();
}
