import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { createFolderSource } from "../../src/server/folder-source.mjs";
import { markdownSourceEditor, unitsOnto } from "../../src/server/markdown-source-edit.mjs";
import { KINDS } from "../../src/editor/history.mjs";
import { boundedState } from "../../src/formats/markdown/bounded.mjs";
import { view as markdownView } from "../../src/formats/markdown/index.mjs";

// A Markdown's source edited (B3; docs/folders.md "A Markdown's source edited", docs/editor.md "A write of the Markdown's source"): the units of its
// source page put onto another text by its lines (unitsOnto: the review's baseline), the route's checks for every format
// (./folder-source.mjs edit: its body, its receipts, the writer's why, the base, the writer's refusals, the answer), and the
// Markdown's writer through the folder's runtime: the source page served editable (its version of the bytes it shows), an edit
// written by the edit engine (rewriteFile kind "source", its base checked), its blocks keeping their shadow ids, its versions kept
// (the one after the reader's, "source"), the Agent's changes under review not taking the reader's words for theirs (撤回 taking
// the Agent's alone), a base not the file's a conflict "changed" with nothing written, a request sent again answered from its
// receipt, a file held half written "busy", a hard link and one past 2 MB read only, a text past 2 MB refused, the document's
// pages told "report <version> source", a block cut its next one keeping its own id (a footnote's definition too, whatever order the
// view lists them in, and every shape where a block comes to stand where one of its type stood), a moment too slow to read not kept.

const hash16 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await sleep(100);
  }
}

// ---------- unitsOnto ----------
{
  const from = "# 标题\n\n第一段。\n\n第二段。\n\n第三段。\n";
  const at = (text, words) => text.indexOf(words);
  const units = [{ start: at(from, "第二段"), end: at(from, "第二段") + 3, text: "改过的第二段" }];
  assert.deepEqual(unitsOnto(from, from, units), units, "the same text: the same units");
  // The baseline with a paragraph more before, and the first one changed: the unit where its line is.
  const to = "# 标题\n\n前面多了一段。\n\n第一段，Agent 改过。\n\n第二段。\n\n第三段。\n";
  const onto = unitsOnto(from, to, units);
  assert.deepEqual(onto, [{ start: at(to, "第二段"), end: at(to, "第二段") + 3, text: "改过的第二段" }]);
  // A unit on a line the baseline does not hold alike: none.
  const changed = "# 标题\n\n第一段。\n\n第二段，Agent 也改了。\n\n第三段。\n";
  assert.equal(unitsOnto(from, changed, units), null, "its line another there: nothing put on");
  // A unit across lines (a paragraph joined to the next): only where those lines follow one another there too.
  const across = [{ start: at(from, "第一段。") + 4, end: at(from, "第二段"), text: " " }];
  assert.equal(unitsOnto(from, to, across), null, "its first line another there: none");
  const later = [{ start: at(from, "第二段。") + 4, end: at(from, "第三段"), text: " " }];
  assert.deepEqual(unitsOnto(from, to, later), [{ start: at(to, "第二段。") + 4, end: at(to, "第三段"), text: " " }], "lines alike in a row: put on");
  const split = "# 标题\n\n第一段。\n\n第二段。\n\n插在中间。\n\n第三段。\n";
  assert.equal(unitsOnto(from, split, later), null, "lines that do not follow one another there: none");
  // At the very end, CRLF lines, a unit that ends where a line starts.
  const crlf = "a\r\nb\r\nc\r\n";
  const end = [{ start: crlf.length, end: crlf.length, text: "d\r\n" }];
  assert.deepEqual(unitsOnto(crlf, `x\r\n${crlf}`, end), [{ start: crlf.length + 3, end: crlf.length + 3, text: "d\r\n" }], "the end: the end");
  const line = [{ start: 3, end: 6, text: "" }]; // "b\r\n" taken out
  assert.deepEqual(unitsOnto(crlf, `x\r\n${crlf}`, line), [{ start: 6, end: 9, text: "" }], "a whole line taken out");
  assert.equal(unitsOnto(crlf, "a\r\nB\r\nc\r\n", line), null, "its line another there");
  assert.equal(unitsOnto(crlf, "a\r\nb\r\nC\r\n", line), null, "the line after it (where it ends) another there: none");
  assert.equal(unitsOnto(crlf, "A\r\nb\r\nc\r\n", line), null, "the line before it (where it starts) another there: none");
  assert.equal(unitsOnto(from, to, [{ start: 0, end: 0, text: "x" }])?.[0].start, 0, "the very start");
}

// ---------- the route, for every format (./folder-source.mjs edit) ----------
{
  const texts = new Map([["mdoc", "# 标题\n\n一段。\n"]]);
  const formats = new Map([["mdoc", "markdown"], ["gdoc", "gallery-html"], ["tdoc", "text"]]);
  const textOf = async (docId) => {
    const text = texts.get(docId);
    if (text === undefined) return null;
    const bytes = Buffer.from(text);
    return { text, problem: null, bytes, stat: { size: bytes.length, nlink: 1, mtimeMs: 1 } };
  };
  const receipts = new Map();
  const writes = [];
  const afters = [];
  let refusing = null;
  let whyNot = null;
  const editor = {
    limit: 2_000_000,
    why: async () => whyNot,
    async write(docId, { base, units }) {
      writes.push({ docId, base, units });
      if (refusing) return { ok: false, reason: refusing };
      const text = texts.get(docId);
      let out = "";
      let at = 0;
      for (const unit of units) {
        out += text.slice(at, unit.start) + unit.text;
        at = unit.end;
      }
      out += text.slice(at);
      texts.set(docId, out);
      return { ok: true, wrote: out !== text, text: out };
    },
  };
  const source = createFolderSource({
    store: { recordOf: (docId) => (formats.has(docId) ? { format: formats.get(docId) } : null), fileOf: (docId) => `/nowhere/${docId}` },
    textOf,
    viewOf: async () => null,
    logger: { warn() {} },
    editors: { markdown: editor },
    queue: async (docId, run) => run(),
    receipts: {
      answered: async (docId, id, digest) => {
        const kept = receipts.get(`${docId} ${id}`);
        if (!kept) return null;
        return kept.digest === digest ? { again: { ...kept.answer, again: true } } : { refused: { ok: false, reason: "request" } };
      },
      keep: (docId, id, digest, answer) => receipts.set(`${docId} ${id}`, { digest, answer }),
    },
    versionOf: async (docId, bytes) => ({ source: `h:${hash16(bytes)}` }),
    after: (docId) => afters.push(docId),
  });
  const base = hash16(texts.get("mdoc"));
  const units = [{ start: 6, end: 9, text: "改过的一段" }];
  assert.deepEqual(await source.edit({ slug: "nope", request: "r0000001", base, units }), [404, { ok: false, reason: "missing" }]);
  assert.deepEqual(await source.edit({ slug: "tdoc", request: "r0000001", base, units }), [404, { ok: false, reason: "missing" }], "a format with no source view");
  assert.deepEqual(await source.edit({ slug: "gdoc", request: "r0000001", base, units }), [400, { ok: false, reason: "format" }], "a source no writer edits (an HTML's)");
  for (const body of [{ request: "r1", base, units }, { request: "r0000001", base: "x", units }, { request: "r0000001", base, units: [] }, { request: "r0000001", base, units: [{ start: 0, end: "1", text: "" }] }]) {
    assert.deepEqual(await source.edit({ slug: "mdoc", ...body }), [400, { ok: false, reason: "body" }], JSON.stringify(body));
  }
  whyNot = "link";
  assert.deepEqual(await source.edit({ slug: "mdoc", request: "r0000001", base, units }), [400, { ok: false, reason: "format", why: "link" }], "the writer's why: read only");
  whyNot = null;
  const other = await source.edit({ slug: "mdoc", request: "r0000002", base: "0".repeat(16), units });
  assert.deepEqual(other, [200, { ok: true, version: { source: `h:${base}` }, wrote: false, conflicts: [{ key: null, status: "conflict", reason: "changed" }] }], "a base not the file's: a conflict, the version now");
  assert.equal(writes.length, 0, "nothing written then");
  const [status, answer] = await source.edit({ slug: "mdoc", request: "r0000003", base, units });
  assert.equal(status, 200);
  assert.equal(texts.get("mdoc"), "# 标题\n\n改过的一段\n");
  assert.deepEqual(answer, { ok: true, version: { source: `h:${hash16(texts.get("mdoc"))}` }, wrote: true, conflicts: [], editable: true, why: null, size: Buffer.byteLength(texts.get("mdoc")), tier: "edit", view: false });
  assert.deepEqual(afters, ["mdoc"], "its pages told");
  assert.deepEqual(await source.edit({ slug: "mdoc", request: "r0000003", base, units }), [200, { ...answer, again: true }], "sent again: its receipt's answer, nothing written twice");
  assert.equal(writes.length, 1);
  assert.deepEqual(await source.edit({ slug: "mdoc", request: "r0000003", base, units: [{ start: 0, end: 0, text: "x" }] }), [409, { ok: false, reason: "request" }], "the same id with other contents refused");
  for (const [reason, said] of [["units", [200, "units"]], ["source-large", [200, "source-large"]], ["busy", [409, "busy"]], ["missing", [404, "missing"]]]) {
    refusing = reason;
    const now = hash16(texts.get("mdoc"));
    const [code, refused] = await source.edit({ slug: "mdoc", request: `q${reason.padEnd(8, "0")}`, base: now, units: [{ start: 0, end: 1, text: "#" }] });
    assert.equal(code, said[0], reason);
    if (code === 200) assert.deepEqual(refused.conflicts, [{ key: null, status: "conflict", reason }], `${reason}: a conflict of its reason, nothing written`);
    else assert.equal(refused.reason, said[1]);
  }
  refusing = null;
  // Written into a file that no longer edits (too costly to read as a document now, past 2 MB): read only from then, its reason in
  // the page's words of it (text-view/index.mjs whySaid: costly its own, large none of the page's: "source").
  for (const [reason, said] of [["costly", "costly"], ["large", "source"], ["link", "link"]]) {
    let asked = 0;
    editor.why = async () => (asked++ ? reason : null);
    const now = hash16(texts.get("mdoc"));
    const [code, written] = await source.edit({ slug: "mdoc", request: `w${reason.padEnd(8, "0")}`, base: now, units: [{ start: texts.get("mdoc").length, end: texts.get("mdoc").length, text: "x" }] });
    assert.ok(code === 200 && written.wrote === true && written.editable === false && written.why === said, `${reason}: ${JSON.stringify(written)}`);
  }
  editor.why = async () => whyNot;
  assert.deepEqual(await source.editsOf("mdoc", await textOf("mdoc")), { why: null }, "editsOf: the writer's why");
  assert.equal(await source.editsOf("gdoc", null), null, "none where no writer edits");
}

// ---------- history: the kind ----------
assert.ok(KINDS.includes("source"), "a version made by the source view is of its own kind");

// ---------- a Markdown's source through the runtime ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-source-edit-"));
const root = path.join(temporary, "notes");
const state = path.join(temporary, "state");
const TOKEN = "d".repeat(32);
const NOTE = "# 笔记\n\n第一段，原来的字。\n\n第二段，也是原来的。\n\n- 一项\n- 两项\n\n第三段。\n";
await fs.mkdir(root, { recursive: true });
await fs.writeFile(path.join(root, "note.md"), NOTE);
await fs.writeFile(path.join(root, "big.md"), `# 大\n\n${"一些字。".repeat(200_000)}\n`);
await fs.writeFile(path.join(root, "linked.md"), "# 链接\n\n一段。\n");
const BOMMED = "\ufeff# 带标记\r\n\r\n一段。\r\n";
await fs.writeFile(path.join(root, "bom.md"), BOMMED);
const CUT = "# 剪\n\nA 段。\n\nB 段。\n\nC 段。\n\n- 一\n- 二\n- 三\n";
await fs.writeFile(path.join(root, "cut.md"), CUT);
const MOMENT = `# 一时\n\n${Array.from({ length: 4000 }, (_, n) => `第 ${n} 段，一些字。`).join("\n\n")}\n`;
await fs.writeFile(path.join(root, "moment.md"), MOMENT);
// Blocks that come to stand where another of their type stood, a source edit of each (below: "Of one type at one place"):
// `cut` the words taken out ([words, what is put in their place] for a replacement, `before` [words, what is put in before them]
// for an insertion); `keep` the units whose start was taken out that still keep their id ([type, the words their start is at]:
// a list whose first item was cut, the footnotes' area whose first definition in the file was, a paragraph written over); `into`
// the units that words put in right where they start went into (typed at a block's start: the block starts where they were put).
const SHAPES = [
  { name: "fn-reverse.md", text: "# 注\n\n正文先引 B[^b]，再引 A[^a]。\n\n[^a]: A 注。\n\n[^b]: B 注。\n", cut: "[^a]: A 注。\n\n", keep: [["footnotes", "[^a]: "]] },
  { name: "fn-same.md", text: "# 注\n\n正文先引 A[^a]，再引 B[^b]。\n\n[^a]: A 注。\n\n[^b]: B 注。\n", cut: "[^a]: A 注。\n\n", keep: [["footnotes", "[^a]: "]] },
  { name: "fn-three.md", text: "# 注\n\n引 C[^c]、A[^a]、B[^b]。\n\n[^a]: A 注。\n\n[^b]: B 注。\n\n[^c]: C 注。\n", cut: "[^b]: B 注。\n\n" },
  { name: "quotes.md", text: "# 引\n\n> 一\n\n> > 二\n>\n> 三\n", cut: "> 一\n\n" },
  { name: "quote-list.md", text: "# 引\n\n> - 一\n> - 二\n", cut: "- 一\n> ", keep: [["list", "- 一"]] },
  { name: "nested-list.md", text: "# 列\n\n- 一\n  - 甲\n- 二\n  - 乙\n", cut: "- 一\n  - 甲\n", keep: [["list", "- 一"]] },
  { name: "ordered.md", text: "# 列\n\n1. 一\n2. 二\n\n- 三\n", cut: "1. 一\n2. 二\n\n" },
  { name: "callout.md", text: "# 提\n\n> [!NOTE]\n> 一\n\n> [!TIP]\n> 二\n", cut: "> [!NOTE]\n> 一\n\n" },
  { name: "tables.md", text: "# 表\n\n| a |\n| - |\n| 1 |\n\n| b |\n| - |\n| 2 |\n", cut: "| a |\n| - |\n| 1 |\n\n" },
  { name: "html.md", text: "# 块\n\n<div>甲</div>\n\n<div>乙</div>\n", cut: "<div>甲</div>\n\n" },
  { name: "replace.md", text: "# 换\n\nA 段。\n\nX 段。\n\nB 段。\n", cut: ["A 段。\n\nX 段。\n\n", "甲乙丙。\n\n"], keep: [["paragraph", "A 段。"]] },
  { name: "insert.md", text: "# 加\n\nA 段。\n\n- 一\n", before: ["A 段。", "新段。\n\n"] },
  { name: "prepend.md", text: "# 加\n\nA 段。\n\nB 段。\n", before: ["B 段。", "新"], into: [["paragraph", "B 段。"]] },
  { name: "fn-prepend.md", text: "# 注\n\n引 B[^b]、A[^a]。\n\n[^a]: A 注。\n\n[^b]: B 注。\n", before: ["B 注。", "新"], into: [["paragraph", "B 注。"]] },
  { name: "quote-prepend.md", text: "# 引\n\n> 一\n>\n> 二\n", before: ["二", "新"], into: [["paragraph", "二"]] },
];
for (const shape of SHAPES) await fs.writeFile(path.join(root, shape.name), shape.text);
let linked = true;
try {
  await fs.link(path.join(root, "linked.md"), path.join(temporary, "another-name.md"));
} catch {
  linked = false; // a file system with no hard links: that check skipped
}
const runtime = createFolderRuntime({ id: "fp-md5e17", root, state, watch: true, token: TOKEN, logger: { warn() {}, info() {} } });
await runtime.ready;
const edits = runtime.edits();
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const noteId = idOf("note.md");
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}/__gallery/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => [response.status, await response.json()]);
const file = path.join(root, "note.md");
const read = () => fs.readFile(file, "utf8");
const configOf = (html) => JSON.parse(html.match(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? "{}");
const idsOn = (html) => [...html.matchAll(/data-block-id="([^"]+)"/g)].map((match) => match[1]);
let request = 0;
const nextRequest = () => `src${String(++request).padStart(6, "0")}`;
// An edit of the source as its page sends it: the units of the text its page holds (`text`, whose hash is its base).
const edit = (text, units, id = nextRequest()) => post("folder/source-edit", { slug: noteId, source: true, version: { source: `h:${hash16(text)}` }, request: id, base: hash16(text), units });
const at = (text, words) => text.indexOf(words);

try {
  // The document's page first (its blocks' ids), then its source page: editable, of the bytes it shows.
  const pageBefore = await (await fetch(`${origin}/generated/${noteId}.html`)).text();
  await edits.stored();
  const idsBefore = idsOn(pageBefore);
  assert.ok(idsBefore.length >= 5, pageBefore.slice(0, 200));
  const served = await fetch(`${origin}/generated/${noteId}.html?view=source`);
  const config = configOf(await served.text());
  assert.equal(served.status, 200);
  assert.ok(config.editable === true && config.why === null && config.view === false && config.source?.face === "source", `the source page edits: ${JSON.stringify({ ...config, text: undefined })}`);
  assert.equal(config.version?.source, `h:${hash16(NOTE)}`, "its version of the bytes it shows");
  const [, fresh] = await post("folder/text-read", { slug: noteId, source: true });
  assert.ok(fresh.ok && fresh.editable === true && fresh.view === false && fresh.sse === hash16(NOTE), "its read says so too");

  // The document's stream: told the write of the source as such.
  const stream = new AbortController();
  const events = await fetch(`${origin}/__gallery/events?slug=${noteId}`, { signal: stream.signal });
  const reader = events.body.getReader();
  let said = "";
  let reading = null;
  const hear = async (want, ms = 8000) => {
    const end = Date.now() + ms;
    while (!want.test(said) && Date.now() < end) {
      reading ??= reader.read();
      const next = await Promise.race([reading, sleep(300).then(() => null)]);
      if (next === null) continue;
      reading = null;
      if (next.value) said += new TextDecoder().decode(next.value, { stream: true });
    }
    return want.test(said);
  };
  assert.ok(await hear(/data: report [0-9a-f]{16}\n/), "connected");
  said = "";

  // An edit: words of the second paragraph changed, an item added.
  const second = at(NOTE, "也是原来的");
  const item = at(NOTE, "- 两项\n") + "- 两项\n".length;
  const [status, written] = await edit(NOTE, [{ start: second, end: second + 5, text: "在源码里改的" }, { start: item, end: item, text: "- 三项\n" }]);
  const now = NOTE.replace("也是原来的", "在源码里改的").replace("- 两项\n", "- 两项\n- 三项\n");
  assert.equal(status, 200, JSON.stringify(written));
  assert.ok(written.ok && written.wrote && written.conflicts.length === 0 && written.editable === true, JSON.stringify(written));
  assert.equal(await read(), now, "the units written, byte for byte");
  assert.equal(written.version.source, `h:${hash16(now)}`, "its answer's version the bytes written");
  assert.ok(await hear(/data: report [0-9a-f]{16} source\n/), `the document's pages told it was the source's: ${said}`);
  stream.abort();
  // Its blocks keep their ids (each unit where one of its type stood); the item added a new one.
  const pageAfter = await (await fetch(`${origin}/generated/${noteId}.html`)).text();
  const idsAfter = idsOn(pageAfter);
  for (const id of idsBefore) assert.ok(idsAfter.includes(id), `block ${id} kept its id: ${idsBefore} / ${idsAfter}`);
  assert.equal(idsAfter.length, idsBefore.length + 1, "the item added: one new id");
  assert.ok(pageAfter.includes("在源码里改的") && pageAfter.includes("三项"));
  // Nothing under review: the reader's own write.
  const [, review] = await post("edit/changes", { slug: noteId, action: "read" });
  assert.equal(review.pending, false, `the reader's write is no change of someone else's: ${JSON.stringify(review).slice(0, 300)}`);
  // Its versions: before and after, the one after the reader's of kind "source".
  const [, listed] = await post("edit/history", { slug: noteId, action: "versions", all: true });
  assert.ok(listed.ok && listed.versions[0].by === "reader" && listed.versions[0].kind === "source", JSON.stringify(listed.versions?.slice(0, 2)));

  // A base not the file's (someone else wrote it since the page read it): a conflict, nothing written.
  const [, stale] = await edit(NOTE, [{ start: 0, end: 1, text: "#" }]);
  assert.deepEqual([stale.ok, stale.wrote, stale.conflicts?.[0]?.reason, stale.version?.source], [true, false, "changed", `h:${hash16(now)}`], JSON.stringify(stale));
  assert.equal(await read(), now, "nothing written");
  // Sent again: its receipt's answer; other contents under its id refused.
  const id = nextRequest();
  const third = at(now, "第三段");
  const [, once] = await edit(now, [{ start: third, end: third + 3, text: "第三段改了" }], id);
  const after = await read();
  assert.ok(once.wrote && after.includes("第三段改了。"), JSON.stringify(once));
  const [, twice] = await edit(now, [{ start: third, end: third + 3, text: "第三段改了" }], id);
  assert.deepEqual({ ...twice, again: undefined }, { ...once, again: undefined }, "the same answer");
  assert.equal(twice.again, true);
  assert.equal(await read(), after, "nothing written twice");
  assert.equal((await edit(now, [{ start: 0, end: 1, text: "#" }], id))[0], 409, "other contents under its id refused");
  // Units that are no edit of the text (inside a CRLF? none here: out of order) and a text past 2 MB: refused, nothing written.
  const [, unordered] = await edit(after, [{ start: 10, end: 12, text: "x" }, { start: 2, end: 3, text: "y" }]);
  assert.equal(unordered.conflicts?.[0]?.reason, "units", JSON.stringify(unordered));
  const [, huge] = await edit(after, [{ start: after.length, end: after.length, text: "字".repeat(700_000) }]);
  assert.equal(huge.conflicts?.[0]?.reason, "source-large", JSON.stringify(huge).slice(0, 200));
  assert.equal(await read(), after);

  // The Agent's change under review, then the reader's in the source: the review takes the reader's words for theirs, 撤回 takes the
  // Agent's alone.
  const agent = after.replace("第一段，原来的字。", "第一段，Agent 改过的字。");
  await fs.writeFile(file, agent);
  assert.ok(await until(async () => (await post("edit/changes", { slug: noteId, action: "read" }))[1].pending === true), "the Agent's write under review");
  // What the review says: its counts and the blocks it names (the Agent's paragraph alone).
  const named = (said) => JSON.stringify({ counts: said.counts, ids: [...new Set([...(said.added ?? []).map((each) => each.ref?.id), ...(said.changed ?? []).map((each) => each.ref?.id ?? each.before?.id), ...(said.removed ?? []).map((each) => each.before?.id)])].sort() });
  const [, theirs] = await post("edit/changes", { slug: noteId, action: "read" });
  const mine = at(agent, "第三段改了");
  const [, over] = await edit(agent, [{ start: mine, end: mine + 5, text: "第三段，读者在源码里又改了" }]);
  assert.ok(over.wrote, JSON.stringify(over));
  const [, reviewed] = await post("edit/changes", { slug: noteId, action: "read" });
  assert.ok(reviewed.pending && !reviewed.untaken, JSON.stringify(reviewed).slice(0, 300));
  assert.equal(named(reviewed), named(theirs), "the review as it was: the reader's words none of the Agent's");
  assert.ok(!JSON.stringify(reviewed).includes("第三段"), "the reader's paragraph nowhere in it");
  const [, reverted] = await post("edit/changes", { slug: noteId, action: "revert", stamp: reviewed.stamp });
  assert.ok(reverted.ok, JSON.stringify(reverted));
  const back = await read();
  assert.ok(back.includes("第一段，原来的字。") && back.includes("第三段，读者在源码里又改了"), `撤回: the Agent's words out, the reader's kept: ${back}`);

  // A unit on a line the Agent changed: the baseline takes nothing, 撤回 refused (never the reader's words taken out with the Agent's).
  const agent2 = back.replace("第三段，读者在源码里又改了", "第三段，Agent 又改了");
  await fs.writeFile(file, agent2);
  assert.ok(await until(async () => (await post("edit/changes", { slug: noteId, action: "read" }))[1].pending === true));
  const line = at(agent2, "Agent 又改了");
  const [, onTheirs] = await edit(agent2, [{ start: line, end: line + 5, text: "读者接着改" }]);
  assert.ok(onTheirs.wrote);
  const [, untaken] = await post("edit/changes", { slug: noteId, action: "read" });
  assert.ok(untaken.pending && untaken.untaken === true, JSON.stringify(untaken).slice(0, 300));
  const [, refusedRevert] = await post("edit/changes", { slug: noteId, action: "revert", stamp: untaken.stamp });
  assert.equal(refusedRevert.reason, "untaken", JSON.stringify(refusedRevert));
  await post("edit/changes", { slug: noteId, action: "accept", stamp: untaken.stamp });

  // A file held half written (a code fence left open by another program): "busy" after the engine's wait, nothing written.
  const open = `${await read()}\n\`\`\`js\nconst x = 1;\n`;
  await fs.writeFile(file, open);
  await sleep(300);
  const busyAt = Date.now();
  const [busyStatus, busy] = await edit(open, [{ start: 0, end: 1, text: "#" }]);
  assert.deepEqual([busyStatus, busy.reason], [409, "busy"], JSON.stringify(busy));
  assert.ok(Date.now() - busyAt >= 2500, "waited for it first");
  assert.equal(await read(), open, "nothing written");
  await fs.writeFile(file, `${open}\`\`\`\n`);

  // Read only: past 2 MB (its raw text: why "source"), a hard link ("link").
  const bigConfig = configOf(await (await fetch(`${origin}/generated/${idOf("big.md")}.html?view=source`)).text());
  assert.ok(bigConfig.editable === false && bigConfig.view === true, JSON.stringify({ ...bigConfig, text: undefined }));
  const [bigStatus, bigRefused] = await post("folder/source-edit", { slug: idOf("big.md"), source: true, request: nextRequest(), base: "0".repeat(16), units: [{ start: 0, end: 0, text: "x" }] });
  assert.deepEqual([bigStatus, bigRefused.reason, bigRefused.why], [400, "format", "large"]);
  if (linked) {
    const linkConfig = configOf(await (await fetch(`${origin}/generated/${idOf("linked.md")}.html?view=source`)).text());
    assert.ok(linkConfig.editable === false && linkConfig.why === "link", JSON.stringify({ ...linkConfig, text: undefined }));
  }
  // A byte-order mark and CRLF: the page given the text a write reads (its mark as U+FEFF), the units of that text written byte for byte.
  const bomId = idOf("bom.md");
  const bomConfig = configOf(await (await fetch(`${origin}/generated/${bomId}.html?view=source`)).text());
  assert.ok(bomConfig.editable === true && bomConfig.text === BOMMED, JSON.stringify({ ...bomConfig, text: bomConfig.text?.slice(0, 20) }));
  const after1 = BOMMED.indexOf("一段。") + 3;
  const [, bomWritten] = await post("folder/source-edit", { slug: bomId, source: true, request: nextRequest(), base: hash16(BOMMED), units: [{ start: after1, end: after1, text: "加的字" }] });
  assert.ok(bomWritten.wrote, JSON.stringify(bomWritten));
  assert.equal(await fs.readFile(path.join(root, "bom.md"), "utf8"), "\ufeff# 带标记\r\n\r\n一段。加的字\r\n", "the mark and CRLF kept, the words where the page put them");

  // A whole paragraph cut in the source (its blank line with it), then a list's first item: the blocks after it keep their own ids,
  // the cut one's gone with it (formats.mjs idsByPlace: the next block moved to where the cut one stood, of its type; the review of
  // B3: the cut one's id was given to it, its own lost, a page of the document open meanwhile its next commit there "missing").
  const cutId = idOf("cut.md");
  await (await fetch(`${origin}/generated/${cutId}.html`)).text();
  await edits.stored();
  // Each block's id by its first line's words, and whether it is one line or more (a list and its first item start on one line).
  const blocksOf = async (text) => {
    const [, answer] = await post("folder/source-lines", { slug: cutId });
    const lines = text.split("\n");
    return new Map((answer.lines ?? []).map((each) => [`${lines[each.startLine - 1]}${each.endLine > each.startLine ? " …" : ""}`, each.id]));
  };
  const cutBefore = await blocksOf(CUT);
  assert.ok(cutBefore.get("A 段。") && cutBefore.get("B 段。") && cutBefore.get("- 一 …") && cutBefore.get("- 一"), JSON.stringify([...cutBefore]));
  const paragraph = CUT.indexOf("A 段。\n\n");
  const [, cutA] = await post("folder/source-edit", { slug: cutId, source: true, request: nextRequest(), base: hash16(CUT), units: [{ start: paragraph, end: paragraph + "A 段。\n\n".length, text: "" }] });
  assert.ok(cutA.wrote, JSON.stringify(cutA));
  const withoutA = CUT.replace("A 段。\n\n", "");
  const cutMiddle = await blocksOf(withoutA);
  assert.equal(cutMiddle.get("B 段。"), cutBefore.get("B 段。"), `the paragraph after the cut one keeps its own id: ${JSON.stringify([...cutBefore])} / ${JSON.stringify([...cutMiddle])}`);
  assert.equal(cutMiddle.get("C 段。"), cutBefore.get("C 段。"));
  assert.ok(![...cutMiddle.values()].includes(cutBefore.get("A 段。")), "the cut paragraph's id gone with it");
  const firstItem = withoutA.indexOf("- 一\n");
  const [, cutItem] = await post("folder/source-edit", { slug: cutId, source: true, request: nextRequest(), base: hash16(withoutA), units: [{ start: firstItem, end: firstItem + "- 一\n".length, text: "" }] });
  assert.ok(cutItem.wrote, JSON.stringify(cutItem));
  const cutAfter = await blocksOf(withoutA.replace("- 一\n", ""));
  assert.equal(cutAfter.get("- 二 …"), cutBefore.get("- 一 …"), `the list keeps its id: ${JSON.stringify([...cutMiddle])} / ${JSON.stringify([...cutAfter])}`);
  assert.equal(cutAfter.get("- 二"), cutBefore.get("- 二"), "the item after the cut one keeps its own id");
  assert.equal(cutAfter.get("- 三"), cutBefore.get("- 三"));
  assert.ok(![...cutAfter.values()].includes(cutBefore.get("- 一")), "the cut item's id gone with it");

  // Of one type at one place (formats.mjs idsByPlace; the recheck of B3: "the last" of them taken, as the units are listed, gave a
  // footnote definition moved to where a cut one stood, and its paragraph, the cut one's ids, the units of the footnotes' area
  // listed in their numbers' order, not the file's): after each edit of SHAPES, every unit whose first character is still there keeps
  // its id where it stands now (one that words typed at its start went into, `into`: where they were put; the same recheck: a new
  // id, its own lost), a unit whose start was taken out keeps its own only where `keep` says (else it is gone), no id twice.
  for (const shape of SHAPES) {
    const slug = idOf(shape.name);
    await (await fetch(`${origin}/generated/${slug}.html`)).text();
    await edits.stored();
    const [from, end, put] = shape.before ? [shape.text.indexOf(shape.before[0]), shape.text.indexOf(shape.before[0]), shape.before[1]]
      : Array.isArray(shape.cut) ? [shape.text.indexOf(shape.cut[0]), shape.text.indexOf(shape.cut[0]) + shape.cut[0].length, shape.cut[1]]
      : [shape.text.indexOf(shape.cut), shape.text.indexOf(shape.cut) + shape.cut.length, ""];
    assert.ok(from > 0, shape.name);
    const after = shape.text.slice(0, from) + put + shape.text.slice(end);
    // Each unit of the text (the adapter's view: its type and where it starts) with the id the runtime gives it now (source-lines: one a unit, in the view's order).
    const unitsWithIds = async (text) => {
      const [, answer] = await post("folder/source-lines", { slug });
      const units = markdownView(text, { doc: slug, name: shape.name, lang: "zh-CN" }).units;
      assert.equal(answer.lines?.length, units.length, `${shape.name}: a line for each unit (${JSON.stringify(answer.lines)})`);
      return units.map((unit, ordinal) => ({ type: unit.type, start: unit.start, id: answer.lines[ordinal].id }));
    };
    const old = await unitsWithIds(shape.text);
    const [, answer] = await post("folder/source-edit", { slug, source: true, request: nextRequest(), base: hash16(shape.text), units: [{ start: from, end, text: put }] });
    assert.ok(answer.wrote, `${shape.name}: ${JSON.stringify(answer)}`);
    assert.equal(await fs.readFile(path.join(root, shape.name), "utf8"), after);
    const now = await unitsWithIds(after);
    const shown = `${shape.name}: ${JSON.stringify(old)} / ${JSON.stringify(now)}`;
    assert.equal(new Set(now.map((unit) => unit.id)).size, now.length, `no id twice: ${shown}`);
    const ids = new Set(now.map((unit) => unit.id));
    const taken = (start) => start >= from && start < end; // its first character taken out (an insertion takes none)
    const there = (start) => (start >= end ? start + put.length - (end - from) : start);
    for (const unit of old) {
      const kept = shape.keep?.some(([type, words]) => type === unit.type && shape.text.indexOf(words) === unit.start);
      const into = shape.into?.some(([type, words]) => type === unit.type && shape.text.indexOf(words) === unit.start);
      if (!taken(unit.start) || kept) {
        const place = into ? from : there(unit.start);
        const found = now.find((each) => each.type === unit.type && each.start === place);
        assert.equal(found?.id, unit.id, `the ${unit.type} at ${unit.start} keeps its id at ${place}: ${shown}`);
      } else {
        assert.ok(!ids.has(unit.id), `the ${unit.type} at ${unit.start} (taken out) leaves its id to none: ${shown}`);
      }
    }
    if (shape.before && !shape.into) assert.ok(now.some((unit) => !old.some((each) => each.id === unit.id)), `what was put in a new id: ${shown}`);
  }

  // A Markdown found too slow to read once (a busy moment: every job given 1 ms), then the machine quiet again and the bounded
  // reader's memory of it past (its COSTLY_FOR, 10 min: forgotten here): its page a document again, its source editable (the review of
  // B3: markdownRaw's answer kept by the text's hash kept "slow" for good, the file its raw text and read only until it changed).
  const momentId = idOf("moment.md");
  const momentPage = async () => {
    const html = await (await fetch(`${origin}/generated/${momentId}.html`)).text();
    return (html.match(/data-block-id="/g) ?? []).length;
  };
  process.env.GALLERY_MARKDOWN_LIMIT = "1";
  try {
    assert.equal(await momentPage(), 0, "a busy moment: its raw text");
  } finally {
    delete process.env.GALLERY_MARKDOWN_LIMIT;
  }
  boundedState({ reset: true });
  const quiet = await momentPage();
  assert.ok(quiet >= 4000, `quiet again: a document (${quiet} blocks)`);
  const momentConfig = configOf(await (await fetch(`${origin}/generated/${momentId}.html?view=source`)).text());
  assert.ok(momentConfig.editable === true && momentConfig.why === null, `its source editable again: ${JSON.stringify({ ...momentConfig, text: undefined })}`);
  console.log(`md-source-edit: units put onto the baseline, the route's checks, a Markdown's source written through its engine (ids kept, a cut block's next keeping its own, of every shape where one comes to stand where one of its type stood, versions of kind "source", the review the Agent's alone, conflicts, receipts, busy, read only past 2 MB${linked ? " and for a hard link" : ""}, a moment too slow to read forgotten)`);
} finally {
  server.close();
  await runtime.close?.();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
