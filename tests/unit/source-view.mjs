import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { galleryBlocks } from "../../src/formats/gallery-html/blocks.mjs";
import { blockLines, countedText, lineRange, lineStarts, mergedLines } from "../../src/formats/markdown/lines.mjs";
import { SOURCE_FACES, createFolderSource, faceOfFormat } from "../../src/server/folder-source.mjs";
import { SOURCE_PLUGINS, createFolderText } from "../../src/server/folder-text.mjs";
import { lineOfBlock, unitAtLine } from "../../src/shared/block-lines.mjs";
import { FORMATS } from "../../src/shared/format-rows.mjs";
import { unwrittenIn, watchUnwritten } from "../../src/editor/page/text-view/unwritten.mjs";

// The source view (A5; docs/folders.md "Source view"): which formats have one and its face, the blocks of a text by their lines
// (a Markdown's units, a Gallery document's data-block-id elements; LF, CRLF and CR, a byte order mark not a character of a line),
// read both ways (the line a block starts on, the block a line lands on), and the runtime's part of it (./folder-source.mjs): its
// stream told only as the bytes change, its blocks by their lines, its raw bytes as they are, nothing ever written.

// ---------- the formats with a source view ----------
{
  assert.deepEqual([...SOURCE_FACES], ["source", "raw"]);
  for (const row of FORMATS) {
    const face = row.views?.includes("source") ? "source" : row.views?.includes("raw") ? "raw" : null;
    assert.equal(faceOfFormat(row.id), face, `${row.id}: its face the registry's`);
    if (face) assert.equal(SOURCE_PLUGINS[row.id].edit, false, `${row.id}: read only`);
  }
  assert.deepEqual(Object.keys(SOURCE_PLUGINS).sort(), ["csv", "gallery-html", "jsonl", "markdown", "web-html"]);
  assert.equal(SOURCE_PLUGINS.markdown.language, "lang-markdown");
  assert.equal(SOURCE_PLUGINS["gallery-html"].language, "lang-html");
  assert.equal(SOURCE_PLUGINS.csv.wrap, false, "a table's raw lines unwrapped, as its rows are");
  assert.equal(faceOfFormat("text"), null, "a text file is its own source: none");
  assert.equal(faceOfFormat(undefined), null);
}

// ---------- lines ----------
for (const [name, eol] of [["LF", "\n"], ["CRLF", "\r\n"], ["CR", "\r"]]) {
  const md = ["# 标题", "", "第一段", "第一段的第二行", "", "第二段", ""].join(eol);
  const starts = lineStarts(md);
  const first = md.indexOf("第一段");
  const end = md.indexOf("第二行") + 3;
  assert.deepEqual(lineRange(starts, first, end), { line: 3, endLine: 4 }, `${name}: a range's lines`);
  assert.deepEqual(lineRange(starts, first, first), { line: 3, endLine: 3 }, `${name}: an empty one its line`);
  assert.deepEqual(lineRange(starts, first, end + eol.length), { line: 3, endLine: 4 }, `${name}: its ending its own line's`);
  const units = [
    { id: "h", start: 0, end: md.indexOf(eol) },
    { id: "p1", start: first, end },
    { id: "p2", start: md.indexOf("第二段"), end: md.indexOf("第二段") + 3 },
    { id: "", start: 0, end: 1 },
    { id: "x", start: 1.5, end: 2 },
  ];
  const lines = blockLines(md, units);
  assert.deepEqual(lines, [{ id: "h", startLine: 1, endLine: 1 }, { id: "p1", startLine: 3, endLine: 4 }, { id: "p2", startLine: 6, endLine: 6 }], `${name}: a block a range, none of no id or offset`);
  assert.equal(lineOfBlock(lines, "p1"), 3);
  assert.equal(lineOfBlock(lines, "nope"), null);
  assert.equal(lineOfBlock(lines, undefined), null);
  assert.equal(unitAtLine(lines, 4).unit.id, "p1", `${name}: a block's second line its block`);
  assert.deepEqual([unitAtLine(lines, 5).unit.id, unitAtLine(lines, 5).exact], ["p2", false], `${name}: a blank line the block after it`);
  assert.equal(unitAtLine(lines, 99).unit.id, "p2", `${name}: past the last, the last`);
  assert.equal(unitAtLine([], 1), null);
}
{
  assert.deepEqual(mergedLines([{ line: 5, endLine: 6 }, { line: 1, endLine: 2 }, { line: 3, endLine: 3 }, { line: 9, endLine: 9 }]), [{ line: 1, endLine: 3 }, { line: 5, endLine: 6 }, { line: 9, endLine: 9 }], "touching ranges one (line 4 between keeps two apart), in order");
  const ranges = [{ line: 1, endLine: 2 }];
  mergedLines(ranges)[0].endLine = 7;
  assert.equal(ranges[0].endLine, 2, "copies: the given ones untouched");
  // A byte order mark: no character of line 1 (the text counted without it).
  const marked = `${String.fromCharCode(0xfeff)}a\nb\n`;
  const { md } = countedText(marked);
  assert.deepEqual(blockLines(md, [{ id: "b", start: md.indexOf("b"), end: md.indexOf("b") + 1 }]), [{ id: "b", startLine: 2, endLine: 2 }]);
}

// ---------- a Gallery document's blocks ----------
const GALLERY = [
  "<!DOCTYPE html>",
  "<html><head><meta charset=\"utf-8\"><meta name=\"gallery:format\" content=\"1\"><title>t</title></head>",
  "<body><main class=\"doc-page\">",
  "<p data-block-id=\"a\">一</p>",
  "<div data-block-id=\"b\">",
  "  <p data-block-id=\"c\">二</p>",
  "</div>",
  "<img data-block-id=\"d\" src=\"x.png\">",
  "<p data-block-id=\"a\">同一个 id 的第二个</p>",
  "</main></body></html>",
  "",
].join("\r\n");
{
  const { md } = countedText(GALLERY);
  const blocks = galleryBlocks(md);
  assert.deepEqual(blocks.map((block) => block.id), ["a", "b", "c", "d"], "in the document's order, an id's first element alone");
  assert.equal(md.slice(blocks[0].start, blocks[0].end), "<p data-block-id=\"a\">一</p>", "its start tag to its end tag");
  assert.equal(md.slice(blocks[3].start, blocks[3].end), "<img data-block-id=\"d\" src=\"x.png\">", "a void one its start tag");
  const lines = blockLines(md, blocks);
  assert.deepEqual(lines.map((line) => [line.id, line.startLine, line.endLine]), [["a", 4, 4], ["b", 5, 7], ["c", 6, 6], ["d", 8, 8]]);
  assert.equal(unitAtLine(lines, 6).unit.id, "c", "the innermost holding the line");
  assert.equal(unitAtLine(lines, 7).unit.id, "b");
  assert.deepEqual(galleryBlocks(""), []);
}

// ---------- the runtime's part (./folder-source.mjs) ----------
const hash16 = (value) => createHash("sha256").update(value).digest("hex").slice(0, 16);
const response = () => {
  const out = { status: null, headers: null, chunks: [], ended: false, destroyed: false, json: null };
  return Object.assign(out, {
    writeHead(status, headers) { out.status = status; out.headers = headers; },
    write(chunk) { out.chunks.push(String(chunk)); },
    end(body) { if (body !== undefined) out.chunks.push(body); out.ended = true; },
    destroy() { out.destroyed = true; },
  });
};
const sendJson = (target, status, body) => { target.status = status; target.json = body; target.ended = true; };
{
  const MD = "# 标题\r\n\r\n第一段\r\n";
  const files = new Map([
    ["mdoc", { format: "markdown", name: "说明.md", text: MD }],
    ["gdoc", { format: "gallery-html", name: "实验.html", text: GALLERY }],
    ["tdoc", { format: "text", name: "日志.txt", text: "x" }],
    ["huge", { format: "csv", name: "大.csv", text: null, size: 30 * 1024 * 1024 }],
  ]);
  const reads = [];
  const textOf = async (docId, { limit } = {}) => {
    reads.push([docId, limit]);
    const file = files.get(docId);
    if (!file) return null;
    const stat = { size: file.size ?? Buffer.byteLength(file.text), mtimeMs: 1234 };
    if (file.text === null || stat.size > limit) return { text: "", problem: "large", bytes: null, stat };
    return { text: file.text, problem: null, bytes: Buffer.from(file.text), stat };
  };
  let viewed = 0;
  const source = createFolderSource({
    store: { recordOf: (docId) => files.get(docId) ?? null, fileOf: (docId) => (files.has(docId) ? `/nowhere/${docId}` : null) },
    textOf,
    viewOf: async (docId, read) => {
      viewed += 1;
      const md = read.text;
      return { md, units: [{ id: "t", start: 0, end: 4 }, { start: md.indexOf("第一段"), end: md.indexOf("第一段") + 3 }], ids: [null, "p"] };
    },
    logger: { warn() {} },
  });
  assert.equal(source.faceOf("mdoc"), "source");
  assert.equal(source.faceOf("huge"), "raw");
  assert.equal(source.faceOf("tdoc"), null);
  assert.equal(await source.version("mdoc"), hash16(Buffer.from(MD)), "its version the hash of its bytes (the text page's sse)");
  assert.equal(await source.version("huge"), hash16("31457280 1234"), "past 20 MB: of its size and time");
  assert.equal(await source.version("gone"), "");

  // Its blocks by their lines.
  const [status, answer] = await source.lines({ slug: "mdoc" });
  assert.equal(status, 200);
  assert.deepEqual(answer, { ok: true, sse: hash16(Buffer.from(MD)), lines: [{ id: "t", startLine: 1, endLine: 1 }, { id: "p", startLine: 3, endLine: 3 }] }, "a Markdown's units, an id of the view's table where the unit has none");
  const [, gallery] = await source.lines({ slug: "gdoc" });
  assert.deepEqual(gallery.lines.map((line) => line.id), ["a", "b", "c", "d"], "a Gallery document's by its data-block-id");
  assert.equal((await source.lines({ slug: "huge" }))[1].lines, null, "a large one: none");
  assert.deepEqual(await source.lines({ slug: "tdoc" }), [404, { ok: false, reason: "missing" }], "a format of no source view: none");
  assert.deepEqual(await source.lines({ slug: 5 }), [404, { ok: false, reason: "missing" }]);
  assert.equal(viewed, 1, "only the Markdown's view asked");

  // Its stream: told on connecting, then only as the bytes change.
  const request = new EventEmitter();
  const stream = response();
  await source.listen("mdoc", request, stream);
  assert.deepEqual(stream.chunks, [`data: source ${hash16(Buffer.from(MD))}\n\n`], "told its version on connecting");
  await source.tell("mdoc");
  assert.equal(stream.chunks.length, 1, "the same bytes: not told again");
  files.get("mdoc").text = `${MD}第二段\r\n`;
  await source.tell("mdoc");
  assert.equal(stream.chunks.at(-1), `data: source ${hash16(Buffer.from(files.get("mdoc").text))}\n\n`, "changed: told");
  const before = reads.length;
  await source.tell("gdoc");
  assert.equal(reads.length, before, "a document no source page listens to: not read");
  request.emit("close");
  files.get("mdoc").text = MD;
  await source.tell("mdoc");
  assert.equal(reads.length, before, "closed: no more");
  const none = response();
  await source.listen("tdoc", new EventEmitter(), none);
  assert.deepEqual(none.chunks, [], "a format of no source view: told nothing");

  // Its raw bytes.
  const get = async (query, headers = {}, method = "GET") => {
    const out = response();
    await source.raw({ method, headers }, out, new URL(`http://localhost/__gallery/folder/source-raw?${query}`), { sendJson });
    return out;
  };
  const raw = await get("slug=mdoc");
  assert.equal(raw.status, 200);
  assert.equal(Buffer.concat(raw.chunks.map((chunk) => Buffer.from(chunk))).toString(), MD, "its bytes as they are");
  assert.equal(raw.headers["Content-Type"], "application/octet-stream");
  assert.equal(raw.headers["X-Content-Type-Options"], "nosniff");
  assert.match(raw.headers["Content-Security-Policy"], /sandbox/);
  assert.equal(raw.headers["Cache-Control"], "no-store");
  assert.equal(raw.headers["Content-Length"], String(Buffer.byteLength(MD)));
  assert.equal(raw.headers["Content-Disposition"], undefined, "shown, not downloaded, unless asked");
  const download = await get("slug=mdoc&download=1");
  assert.equal(download.headers["Content-Disposition"], `attachment; filename*=UTF-8''${encodeURIComponent("说明.md")}`, "downloaded by its own name");
  assert.deepEqual((await get(`slug=mdoc&most=${Buffer.byteLength(MD)}`)).status, 200, "within `most`");
  const over = await get("slug=mdoc&most=3");
  assert.deepEqual([over.status, over.json], [413, { ok: false, reason: "large", size: Buffer.byteLength(MD) }], "past `most`: 413 and its size");
  assert.equal((await get("slug=mdoc", {}, "HEAD")).chunks.length, 0, "HEAD: no body");
  assert.equal((await get("slug=mdoc", { "sec-fetch-site": "cross-site" })).status, 403, "another site's request refused");
  assert.equal((await get("slug=mdoc", { "sec-fetch-site": "same-origin" })).status, 200);
  assert.equal((await get("slug=tdoc")).status, 404, "a format of no source view: none");
  assert.equal((await get("slug=gone")).status, 404);
  assert.equal((await get("")).status, 404);
}

// ---------- the text page's source tier (./folder-text.mjs state with `source`) ----------
// Its lines whole up to TEXT_LINE_LIMIT a line (textAbilities' edit tier: a minified page's one line shown as it is), past
// TEXT_LONG_LINE simplified (no colours, no wrapping), past TEXT_LINE_LIMIT cut as the limited tier's; nothing of it written.
{
  const files = new Map([
    ["min", { format: "web-html", name: "min.html", text: `<html>${"x".repeat(50_000)}</html>\n` }],
    ["wide", { format: "gallery-html", name: "wide.html", text: `<p>${"y".repeat(200_000)}</p>\n<p>二</p>\n` }],
    ["long", { format: "markdown", name: "one.md", text: `${"z".repeat(1_100_000)}\n第二行\n` }],
    ["plain", { format: "markdown", name: "说明.md", text: `${String.fromCharCode(0xfeff)}# 标题\r\n\r\n一段\r\n` }],
    ["heads", { format: "markdown", name: "目录.md", text: "---\ntitle: 目录\n---\n# 一\n\n```\n# 代码\n```\n\n二\n---\n\n### 三 ###\n" }],
    ["data", { format: "csv", name: "表.csv", text: "a,b\n" }],
  ]);
  // The runtime's word on a Markdown file shown as its raw text (A6: markdownRaw): "long" is, "heads" is not.
  const raws = [];
  const rawOf = (docId, options) => (raws.push([docId, Boolean(options.cheap)]), docId === "long" ? { reason: "large" } : docId === "heads" ? null : docId === "slowly" ? { reason: "slow", limit: 5 } : null);
  const folderText = createFolderText({
    service: { async commit() { throw new Error("never written"); } },
    // (A CSV's raw lines edit, B4: its version asked of the bytes read, nothing written; any other source asks none.)
    mount: { version: async (docId, { bytes } = {}) => { if (docId !== "data") throw new Error("no version asked"); return { source: `h:${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}` }; } },
    store: { recordOf: (docId) => files.get(docId) ?? null, fileOf: (docId) => (files.has(docId) ? `/nowhere/${docId}` : null) },
    states: null,
    textOf: async (docId) => {
      const file = files.get(docId);
      if (!file) return null;
      const bytes = Buffer.from(file.text);
      return { text: file.text, problem: null, bytes, stat: { size: bytes.length, mtimeMs: 1, nlink: 1 } };
    },
    tell: async () => { throw new Error("nothing told"); },
    told: () => { throw new Error("nothing told"); },
    token: "source-view-token",
    base: "",
    logger: { warn() {} },
    rawOf,
    // The runtime's word on whether a source page edits (B3's folder-source.mjs editsOf): a CSV's raw lines do (B4's writer), the
    // others here have no writer.
    sourceEdits: (docId) => (docId === "data" ? { why: null } : null),
  });
  const read = async (slug) => (await folderText.read({ slug, source: true }))[1];
  const min = await read("min");
  assert.deepEqual([min.text, min.why, min.tier, min.simple, min.cut, min.view, min.editable], [files.get("min").text, "source", "edit", false, 0, true, false], "a minified page's 50,000-character line shown whole, read only");
  const wide = await read("wide");
  assert.deepEqual([wide.text, wide.tier, wide.simple, wide.cut], [files.get("wide").text, "edit", true, 0], "a line past 100 KB: whole, simplified");
  const long = await read("long");
  assert.deepEqual([long.tier, long.cut, long.text.split("\n")[1]], ["limited", 1, "第二行"], "a line past 1 MB: cut as the limited tier's, the lines after it kept");
  const plain = await read("plain");
  assert.deepEqual([plain.text, plain.tier, plain.why], ["# 标题\r\n\r\n一段\r\n", "edit", "source"], "its byte order mark no character of the text, its CRLF kept");
  assert.equal((await folderText.read({ slug: "min" }))[0], 404, "not the text surface's own format: none without `source`");
  const page = (slug, name) => folderText.page(slug, { surface: "s.js", module: "m.js", lang: "zh-CN", name, path: name, source: true });
  const minPage = await page("min", "min.html");
  assert.ok(minPage.includes('"source":{"face":"source"}') && minPage.includes('"why":"source"') && minPage.includes('"editable":false'), "its page: the source view's, read only");
  assert.ok(minPage.includes('"language":"lang-html"'), "coloured as HTML");
  assert.ok((await page("wide", "wide.html")).includes('"language":null'), "a line past 100 KB: no syntax colours");

  // ---------- a Markdown file shown as its raw text (A6) ----------
  // Its page says why in its config (the reason, and for "slow" the seconds); a plain source page none.
  const fallbackPage = (slug, fallback) => folderText.page(slug, { surface: "s.js", module: "m.js", lang: "zh-CN", name: "x.md", path: "x.md", source: true, fallback });
  assert.ok((await fallbackPage("plain", { reason: "large" })).includes('"source":{"face":"source","fallback":"large"}'), "its page: the reason");
  assert.ok((await fallbackPage("plain", { reason: "slow", limit: 5 })).includes('"source":{"face":"source","fallback":"slow","limit":5}'), "and the seconds of a slow one");
  assert.ok(!minPage.includes('"fallback"'), "a plain source page: none");
  assert.ok((await fallbackPage("plain", { reason: "large" })).includes('"language":"lang-markdown"') && (await fallbackPage("plain", { reason: "heavy" })).includes('"language":"lang-markdown"'), "a file too large to read or edit: coloured as Markdown");
  assert.ok((await fallbackPage("plain", { reason: "slow", limit: 5 })).includes('"language":null'), "one too slow to read (nested thousands deep): no colours (the language's parser throws on it)");
  // Its read says it now (the page asks again as the file changes: the cheap check unless it asked for the full one).
  assert.equal((await read("long")).fallback, "large");
  assert.equal((await read("plain")).fallback, null);
  const data = await read("data");
  assert.equal(data.fallback, null, "a page of another format: the runtime says none");
  assert.deepEqual([data.editable, data.why, data.tier, data.view], [true, null, "edit", false], "a CSV of 2 MB at most: its raw lines edit (B4)");
  assert.ok(raws.some(([docId, cheap]) => docId === "long" && cheap), "the cheap check by default");
  await folderText.read({ slug: "long", source: true, fallback: true });
  assert.ok(raws.some(([docId, cheap]) => docId === "long" && !cheap), "the full one when the page asks for it");
  // Its headings by its lines, none inside a fence or a front matter, a setext one by the line its paragraph starts on.
  const heads = (await folderText.outline({ slug: "heads", source: true }))[1];
  assert.deepEqual(heads.headings, [{ line: 4, level: 1, text: "一" }, { line: 10, level: 2, text: "二" }, { line: 13, level: 3, text: "三" }], "its outline");
  assert.deepEqual([heads.ok, heads.truncated, heads.partial, typeof heads.sse], [true, false, false, "string"]);
  assert.equal((await folderText.outline({ slug: "heads", source: true }))[1], heads, "asked again for the same bytes: the answer kept");
  assert.deepEqual((await folderText.outline({ slug: "plain", source: true }))[1].headings, [{ line: 1, level: 1, text: "标题" }], "a byte order mark and CRLF no part of a title");
  assert.deepEqual((await folderText.outline({ slug: "data", source: true }))[0], 404, "another format's: no outline");
  assert.equal((await folderText.outline({ slug: "heads" }))[0], 404, "not the source view's: the text surface's own (a Markdown has none)");
  assert.equal((await folderText.outline({ slug: "gone", source: true }))[0], 404);
}

// ---------- words of the document view not in the file (src/editor/page/text-view/unwritten.mjs) ----------
{
  const map = new Map();
  const storage = { get: (key) => (map.has(key) ? map.get(key) : null), set: (key, value) => (map.set(key, value), true), remove: (key) => map.delete(key), keys: () => [...map.keys()] };
  assert.equal(unwrittenIn(storage, "doc1"), false, "nothing kept: nothing said");
  map.set("gallery-edit:doc1:pending:tabA", "{}");
  assert.equal(unwrittenIn(storage, "doc1", new Set(["tabA"])), false, "an open tab's buffer: its own to send");
  assert.equal(unwrittenIn(storage, "doc1", new Set()), true, "its tab gone: left in this browser");
  assert.equal(unwrittenIn(storage, "doc2"), false, "another document's: not this one's");
  map.set("gallery-edit:doc2:lost", "[]");
  map.set("gallery-text-kept:doc2:p1:left", "{}");
  assert.equal(unwrittenIn(storage, "doc2"), false, "a lost list, a text page's kept words: not the document view's buffer");
  // Watched: the first answer, asked again every `every` ms while a tab of it is open (its going tells nothing), and on a storage
  // event of its buffers' keys (or the storage cleared), never of another's.
  const until = async (test) => {
    for (let round = 0; round < 200 && !test(); round += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    return test();
  };
  const target = new EventTarget();
  const storageEvent = (key) => Object.assign(new Event("storage"), { key });
  let open = new Set(["tabA"]);
  let asked = 0;
  const said = [];
  const watch = watchUnwritten({ slug: "doc1", storage, prefix: "p:", tabs: async () => (asked += 1, open), every: 20, target, onChange: (now) => said.push(now) });
  assert.ok(await until(() => said.length === 1) && said[0] === false, "its tab open: nothing said");
  open = new Set();
  assert.ok(await until(() => said.length === 2) && said[1] === true && watch.now(), "the tab gone: asked again, said", JSON.stringify(said));
  const settled = asked;
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(asked, settled, "no tab open: not asked again by itself");
  target.dispatchEvent(storageEvent("p:gallery-edit:doc2:pending:tabB"));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(asked, settled, "another document's buffer: not asked");
  map.delete("gallery-edit:doc1:pending:tabA");
  target.dispatchEvent(storageEvent("p:gallery-edit:doc1:pending:tabA"));
  assert.ok(await until(() => said.length === 3) && said[2] === false && !watch.now(), "its buffer taken away (written): no longer said", JSON.stringify(said));
  map.set("gallery-edit:doc1:pending:tabC", "{}");
  target.dispatchEvent(storageEvent(null));
  assert.ok(await until(() => said.length === 4) && said[3] === true, "the storage cleared or changed wholesale: asked again");
  watch.stop();
  map.delete("gallery-edit:doc1:pending:tabC");
  target.dispatchEvent(storageEvent(null));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(said.length, 4, "stopped: nothing more");
}

console.log("source-view: ok");
