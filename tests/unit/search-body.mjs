import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { createFolderIndex } from "../../src/server/folder-index.mjs";
import { openSearchBase } from "../../src/server/search-base.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { QUERY_MOST, findIn, reportLines, tidyLine, tidyQuery } from "../../src/shared/search.mjs";

// 搜索文档 reads a document's lines whole (0.5.2; docs/folders.md "Search"): until then one rule (tidyQuery) cut a query and a line of
// a document's text alike at 100 UTF-16 units, so words past the 100th of a paragraph were never found, in a Gallery document and a
// Markdown file alike, and the index kept the cut lines. Here: the two rules apart (a line whole, a query at QUERY_MOST, never half a
// character), a hit's snippet the few words around it however long its line, a folder's search finding the words at the 101st and
// the 1001st character of a paragraph, a file's long name found whole by its name (quick open) and its title, and an index kept
// before (a JSON of the lines: cut in version 2) read again from the files, and taken away (0.5.4: the database is search-index.mjs's).

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-search-body-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/; // half a character

// ---------- the rules: a line whole, a query cut at QUERY_MOST ----------
{
  const long = `${"华".repeat(99)}壹贰`;
  assert.equal(tidyLine(`  ${long}\n\t 末尾  `), `${long} 末尾`, "a line: runs of spaces as one, the ends trimmed, the whole of it");
  assert.deepEqual(reportLines(`<main><p>${long}</p><p>${"均".repeat(5000)}</p></main>`).map((line) => line.length), [101, 5000], "a page's lines: each block's whole");
  const name = "名".repeat(255);
  assert.equal(tidyQuery(name), name, "a query as long as a file's longest name: whole");
  assert.equal(tidyQuery("x".repeat(QUERY_MOST + 500)).length, QUERY_MOST, "a query past QUERY_MOST: cut there");
  const emoji = tidyQuery(`${"a".repeat(QUERY_MOST - 1)}😀尾`);
  assert.equal(emoji, "a".repeat(QUERY_MOST - 1), "never half an emoji: the cut falls before it");
  assert.equal(tidyQuery(`${"a".repeat(QUERY_MOST - 1)} b`), "a".repeat(QUERY_MOST - 1), "a space it ends at is trimmed");
  assert.equal(tidyQuery("  两个   词 "), "两个 词");
}

// ---------- a hit's snippet: the words around it, however long its line ----------
{
  const line = `${"均".repeat(4000)}目标${"均".repeat(4000)}`;
  const { count, hits } = findIn([line], "目标");
  assert.equal(count, 1);
  const [hit] = hits;
  assert.ok(hit.text.length <= 16 + 90 + 2, `the snippet stays short (${hit.text.length}): ${hit.text}`);
  assert.equal(hit.text.slice(hit.start, hit.end), "目标", "start and end mark the words in it");
  assert.equal(hit.before, "均".repeat(16), "the text just before them");
  const words = "长".repeat(300);
  const far = findIn([`前${words}后${"均".repeat(500)}`], words).hits[0];
  assert.equal(far.text.slice(far.start, far.end), words, "a query longer than the snippet's length: the snippet holds it whole");
  // The snippet's ends never in the middle of an emoji (a character outside the BMP, two UTF-16 units).
  const before = findIn([`${"😀".repeat(20)}a目标`], "目标").hits[0];
  assert.ok(!LONE.test(before.text) && before.text.slice(before.start, before.end) === "目标", `its start: ${JSON.stringify(before)}`);
  const after = findIn([`目标a${"😀".repeat(100)}`], "目标").hits[0];
  assert.ok(!LONE.test(after.text) && after.text.endsWith("😀…"), `its end: ${JSON.stringify(after)}`);
}

// ---------- a folder's search: the words past the 100th character of a paragraph, a Gallery document and a Markdown file ----------
const root = path.join(temporary, "project");
const state = path.join(temporary, "project-state");
const PARAGRAPHS = [
  `${"华".repeat(99)}壹贰`, // 壹 the 100th character, 贰 the 101st
  `${"均".repeat(90)}abcdeEarLyfghijLatrx`, // fghijLatrx from the 101st
  "qwertOpNew", // a paragraph of its own
  `${"均".repeat(999)}伍陆`, // 伍 the 1000th, 陆 the 1001st
  `${"😀".repeat(60)}柒捌`, // past the 100th UTF-16 unit, emojis before
];
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>甲篇</title></head><body><main class="doc-page"><h1 class="doc-title">甲篇</h1>${PARAGRAPHS.map((text) => `<p>${text}</p>`).join("")}</main></body></html>`;
const markdown = `# 乙篇\n\n${PARAGRAPHS.join("\n\n")}\n`;
// Two long names alike in their first 114 characters (the cut of before was at 100): each found by its whole name.
const stem = `季度报告${"数据".repeat(55)}`;
const longA = `${stem}甲.md`;
const longB = `${stem}乙乙.md`;
await write(path.join(root, "甲篇.html"), html);
await write(path.join(root, "notes", "乙篇.md"), markdown);
await write(path.join(root, longA), "第一篇。\n");
await write(path.join(root, longB), "第二篇。\n");

const runtime = createFolderRuntime({ id: "fp-5eb0d1", root, state, watch: false, token: "s".repeat(32), logger: { warn() {}, info() {} } });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const search = async (words) => {
  for (let tries = 0; tries < 100; tries += 1) {
    const answer = await runtime.search(tidyQuery(words), { wait: 500 });
    if (!answer.pending) return answer;
  }
  throw new Error("the index never finished");
};
const found = async (words) => (await search(words)).results.map((result) => result.doc.path).sort();
let open = true;
try {
  const both = ["notes/乙篇.md", "甲篇.html"];
  // The Gallery document opened (as one made in Gallery is): a Gallery document for sure, read as its page shows it.
  const galleryId = runtime.store().list().find((doc) => doc.path === "甲篇.html").id;
  assert.equal((await fetch(`${origin}/generated/${galleryId}.html`)).status, 200);
  assert.equal(runtime.formatOf(galleryId), "gallery-html");
  assert.deepEqual(runtime.store().list().map((doc) => doc.format).sort(), ["gallery-html", "markdown", "markdown", "markdown"], "a Gallery document and Markdown files");
  for (const words of ["壹", "贰", "壹贰", "abcdeEarLy", "fghijLatrx", "qwertOpNew", "early", "LATRX", "伍", "陆", "伍陆", "柒捌", "😀柒"]) {
    assert.deepEqual(await found(words), both, `${words}: found in both`);
  }
  // A hit at the 1001st character: its count, its snippet the words around it, its place for the page (before, index).
  const answer = await search("陆");
  for (const result of answer.results) {
    assert.equal(result.count, 1, `${result.doc.path}: once`);
    const [hit] = result.hits;
    assert.ok(hit.text.length <= 16 + 90 + 2, `${result.doc.path}: a short snippet (${hit.text.length})`);
    assert.equal(hit.text.slice(hit.start, hit.end), "陆");
    assert.deepEqual([hit.before, hit.index], [`${"均".repeat(15)}伍`, 0]);
  }
  const emoji = (await search("柒捌")).results[0].hits[0];
  assert.ok(!LONE.test(emoji.text), `no half an emoji in the snippet: ${JSON.stringify(emoji.text)}`);
  // A long name, found whole: by quick open's names (the workbench's GET names tidies its words as GET search does) and by the
  // search's titles. Cut at 100, both names began with the words and the shorter came first.
  const named = await runtime.names(tidyQuery(longB.slice(0, -3)), {});
  assert.deepEqual(named.results.map((result) => result.name), [longB], `quick open: the one named so (${JSON.stringify(named.results.map((result) => [result.name.length, result.score]))})`);
  assert.equal(named.results[0].score > 900, true, "as its whole stem");
  assert.deepEqual(await found(longB.slice(0, -3)), [longB], "搜索文档: the one titled so");
  assert.deepEqual(await found(longA.slice(0, -3)), [longA]);
  // What the index keeps (cache/search/<folder id>.db of the data folder): the lines whole.
  server.close();
  await runtime.close();
  open = false;
  const kept = openSearchBase(path.join(createDocumentStates().cache("search"), "5eb0d1.db"));
  assert.deepEqual(kept.lines([...kept.docs()].find((doc) => doc.id === galleryId).row).slice(-PARAGRAPHS.length), PARAGRAPHS, "its paragraphs' lines whole");
  kept.close();
} finally {
  if (open) {
    server.close();
    await runtime.close();
  }
}

// ---------- an index kept before (a JSON: version 2, its lines cut at 100): read again from the files, the JSON taken away ----------
{
  const file = path.join(temporary, "old", "note.md");
  await write(file, `${PARAGRAPHS[0]}\n`);
  const stat = await fs.stat(file);
  const cache = path.join(temporary, "old", "index.json");
  const cut = PARAGRAPHS[0].slice(0, 100);
  await write(cache, JSON.stringify({ version: 2, docs: { "f-old": { path: "note.md", size: stat.size, mtime: stat.mtimeMs, title: "note", lines: [cut], chips: false } } }));
  const store = { list: () => [{ id: "f-old", path: "note.md", format: "markdown" }], fileOf: () => file, write: (target, text) => fs.writeFile(target, text) };
  const base = cache.replace(/json$/, "db");
  const open = () => createFolderIndex({ store, file: base, options: (doc) => ({ doc: doc.id }), logger: { warn() {} } });
  const ask = async (index, words) => {
    for (let tries = 0; tries < 100; tries += 1) {
      const answer = await index.search(words, { wait: 200 });
      if (!answer.pending) return answer.results.map(({ doc }) => doc.id);
    }
    throw new Error("the index never finished");
  };
  const old = open();
  assert.deepEqual(await ask(old, "贰"), ["f-old"], "the words past the 100th character found");
  assert.equal(old.reads, 1, "the file read again, though its size and time are those kept");
  await old.close();
  assert.equal(await fs.stat(cache).catch(() => null), null, "the JSON gone");
  const rebuilt = openSearchBase(base);
  assert.deepEqual([...rebuilt.docs()].map((doc) => rebuilt.lines(doc.row)), [[PARAGRAPHS[0]]], "kept again, the line whole");
  rebuilt.close();
  const again = open();
  assert.deepEqual(await ask(again, "贰"), ["f-old"]);
  assert.equal(again.reads, 0, "kept as it is now: not read again");
  await again.close();
}

await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
console.log("Checked the search's lines whole: a line kept whole, a query cut at QUERY_MOST and never in half a character; a snippet the words around its hit however long its line; a Gallery document's and a Markdown file's words at the 100th, 101st and 1001st character of a paragraph and past emojis found, the index keeping its lines whole; two long names alike in their first 114 characters each found whole by quick open and the search; an index kept before (version 2) read again.");
