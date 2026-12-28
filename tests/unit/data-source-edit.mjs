import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { RAW_EDIT_MOST, rawEditBody, rawEdited, rawHash, rawSourceEditor } from "../../src/server/folder-data-source.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { heldAsked } from "../../src/server/folder-source.mjs";

// A data file's raw lines edited in its 原文 view (B4 of the workbench plan; docs/folders.md "Editing the raw lines";
// src/server/folder-data-source.mjs rawEdited and rawSourceEditor, folder-data.mjs rawEdit, through B3's source-edit route,
// folder-source.mjs edit, and folder-text.mjs state's sourceEdits). The batch put into the bytes it was made of
// (its base: their hash), the rest kept byte for byte (a byte order mark, CRLF), refused when the bytes are others (`changed`), when
// its units touch the mark or put U+0000 in, when the file is not UTF-8, when it would pass 2 MB. Then through a folder's runtime:
// the 原文 view of a small CSV edits (its version the DocumentService's), a batch written answers its version, sent again is
// answered as it was (never written twice), one of old bytes is refused; the table reads the file anew (its rows, its columns'
// settings: a header renamed in place keeps the kind the reader chose by its place); a line that does not read is written all the
// same and said (data-raw want "bad": its number, its line, how many); past 2 MB the 原文 view reads only and writes nothing; the
// table held read only by the address's ?hold=raw. The writer B3's route asks (rawSourceEditor): why not, by the read; its write
// handed no request id (the route's receipt the one kept: a receipt of the data file's under the same id, of another digest, would
// refuse the page's request sent again a moment later), a refusal of the data file's said by its reason (`held`: the page waits).

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-data-source-edit-")));
const TOKEN = "e".repeat(32);

// ---------- the batch put into the bytes ----------
{
  const bytes = Buffer.from("﻿a,b\r\n1,2\r\n");
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const base = rawHash(bytes);
  const at = text.indexOf("2");
  const made = rawEdited(bytes, { base, units: [{ start: at, end: at + 1, text: "3" }] });
  assert.equal(made.ok, true);
  assert.deepEqual(made.bytes, Buffer.from("﻿a,b\r\n1,3\r\n"), "its byte order mark and CRLF kept");
  assert.equal(made.hash, rawHash(made.bytes));
  assert.equal(made.same, false);
  assert.equal(rawEdited(bytes, { base, units: [{ start: at, end: at + 1, text: "2" }] }).same, true, "the same bytes: nothing to write");
  assert.equal(rawEdited(bytes, { base: "0".repeat(16), units: [{ start: at, end: at + 1, text: "3" }] }).reason, "changed", "other bytes than the batch's");
  assert.equal(rawEdited(bytes, { base, units: [{ start: 0, end: 1, text: "" }] }).reason, "units", "the byte order mark touched");
  assert.equal(rawEdited(bytes, { base, units: [{ start: at, end: at, text: "\u0000" }] }).reason, "units", "U+0000 put in");
  assert.equal(rawEdited(bytes, { base, units: [{ start: 4, end: 5, text: "x" }] }).reason, "units", "a unit's edge inside a CRLF");
  const latin = Buffer.from([0x61, 0xe9, 0x0a]);
  assert.equal(rawEdited(latin, { base: rawHash(latin), units: [{ start: 0, end: 1, text: "b" }] }).reason, "format", "not UTF-8");
  assert.equal(rawEdited(bytes, { base, units: [{ start: at, end: at + 1, text: "x".repeat(40) }] }, { most: 30 }).reason, "raw-large", "past the limit after");
  assert.equal(RAW_EDIT_MOST, 2_000_000);
  // A body: a request id (none: the route's writer's), a base of 16 hex, units.
  assert.ok(rawEditBody({ request: "tv-abcdefgh", base, units: [{}] }));
  assert.deepEqual(rawEditBody({ base, units: [{}] }), { request: null, base, units: [{}] }, "no request id: the source-edit route's writer");
  for (const body of [null, [], { request: "short", base, units: [{}] }, { request: "tv-abcdefgh", base: "XYZ", units: [{}] }, { request: "tv-abcdefgh", base, units: [] }]) assert.equal(rawEditBody(body), null);
  // The table held by ?hold=raw (its source view's face "raw"); a face it is not, none.
  assert.deepEqual(heldAsked(new URLSearchParams("hold=raw&why=stored"), "raw"), { from: "raw", why: "stored" });
  assert.deepEqual(heldAsked(new URLSearchParams("hold=raw&why=what"), "raw"), { from: "raw", why: "version" });
  assert.equal(heldAsked(new URLSearchParams("hold=raw&why=stored"), "source"), null);
  assert.equal(heldAsked(new URLSearchParams("hold=source&why=stored"), "raw"), null);
}

// ---------- the writer the source-edit route asks (B3's interface: { limit, why, write }) ----------
{
  const handed = [];
  let answer = null;
  const writer = rawSourceEditor({
    heldOf: (docId) => (docId === "git" ? "vcs" : null),
    dialectOf: async (docId) => (docId === "latin" ? "encoding" : docId === "gone" ? "missing" : null),
    edit: async (docId, batch) => (handed.push([docId, batch]), answer),
  });
  assert.equal(writer.limit, RAW_EDIT_MOST);
  const readOf = (text, { size = Buffer.byteLength(text), nlink = 1, problem = null } = {}) => ({ text, problem, bytes: problem === "large" ? null : Buffer.from(text), stat: { size, nlink } });
  const whys = await Promise.all([
    writer.why("a", readOf("a,b\n1,2\n")),
    writer.why("a", readOf("", { size: RAW_EDIT_MOST + 1, problem: "large" })),
    writer.why("a", readOf("a,b\n", { size: RAW_EDIT_MOST + 1 })),
    writer.why("a", readOf("", { problem: "encoding" })),
    writer.why("git", readOf("a,b\n")),
    writer.why("a", readOf("a\u0000b\n")),
    writer.why("a", readOf("a,b\n", { nlink: 2 })),
    writer.why("a", readOf(`a,${"x".repeat(1_100_000)}\n`)),
    writer.why("latin", readOf("a,b\n")),
    writer.why("gone", readOf("a,b\n")),
    writer.why("a", null),
  ]);
  assert.deepEqual(whys, [null, "raw-large", "raw-large", "encoding", "vcs", "binary", "link", "long-line", "raw-encoding", "read", "missing"], "why not, by the read");
  answer = [200, { ok: true, wrote: true, hash: "h", text: "a,b\n1,3\n", notes: [{ kind: "history" }], size: 9 }];
  assert.deepEqual(await writer.write("a", { base: "0123456789abcdef", units: [{ start: 6, end: 7, text: "3" }] }), { ok: true, wrote: true, text: "a,b\n1,3\n", notes: [{ kind: "history" }] });
  assert.deepEqual(handed.at(-1), ["a", { base: "0123456789abcdef", units: [{ start: 6, end: 7, text: "3" }] }], "the batch handed as the route gave it: no request id");
  answer = [200, { ok: true, same: true, wrote: false, text: "a,b\n" }];
  assert.deepEqual(await writer.write("a", { base: "0123456789abcdef", units: [] }), { ok: true, wrote: false }, "the same bytes: nothing written");
  answer = [409, { ok: false, reason: "held" }];
  assert.deepEqual(await writer.write("a", { base: "0123456789abcdef", units: [] }), { ok: false, reason: "held" }, "half written: said, the route a conflict the page waits out");
}

// ---------- a folder: its runtime ----------
const root = path.join(temporary, "data");
const state = path.join(temporary, "data-state");
await fs.mkdir(root, { recursive: true });
const write = (name, bytes) => fs.writeFile(path.join(root, name), bytes);
await write("people.csv", "名字,年龄\r\n甲,30\r\n乙,40\r\n");
await write("log.jsonl", '{"a":1}\n{"a":2}\n{"a":3}\n');
await write("many-bad.jsonl", `${Array.from({ length: 14 }, (_, at) => (at % 2 ? `{"at": ${at + 1},` : `{"at": ${at + 1}}`)).join("\n")}\n`);
await write("big.csv", `id,words\n${Array.from({ length: 80_000 }, (_, at) => `${at},some words of row number ${at}`).join("\n")}\n`);
await write("notes.txt", "plain\n");
assert.ok((await fs.stat(path.join(root, "big.csv"))).size > RAW_EDIT_MOST, "big.csv past 2 MB");
// (The review's: a header whose columns were put in another order, or one taken out and another put in; one renamed besides others moved.)
await write("swap.csv", "名,数\nx,1\ny,2\n");
await write("swap-out.csv", "名字,数,备注\n甲,1,第一条\n乙,2,第二条\n");
await write("swap-some.csv", "p,q,r\n1,2,3\n");
// (A record past ROW_MOST in a file of 2 MB at most: a quote that never closes, one closed a MB on by a later quote, its record ending there; one that is fine.)
const rowsOf = (from, bytes) => {
  const lines = [];
  let size = 0;
  for (let at = from; size < bytes; at++) {
    const line = `${at},words of row ${at}`;
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join("\n");
};
await write("quote-big.csv", `id,words\n${rowsOf(0, 1_500_000)}\n`);
await write("quote-pair.csv", `id,words\n0,a\n1,b\n2,"c\n${rowsOf(3, 1_100_000)}\n9,"one"\n10,"two\n11,end\n`);
await write("quote-fine.csv", `id,words\n0,a\n1,"${"x".repeat(600_000)}\n${"y".repeat(600_000)}"\n2,b\n`);
await write("line-big.jsonl", `{"a":1}\n{"a":"${"x".repeat(1_200_000)}\n{"a":3}\n`);
await write("line-fine.jsonl", `{"a":1}\n{"a":"${"x".repeat(1_200_000)}"}\n{"a":3}\n`);

const quiet = { warn() {}, info() {} };
const runtime = createFolderRuntime({ id: "fp-dse001", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const read = async (slug) => (await post("/__gallery/folder/text-read", { slug, source: true })).body;
const configOf = (html) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
const page = async (slug, query = "") => configOf(await (await fetch(`${origin}/generated/${slug}.html${query}`)).text());
const rows = async (slug) => (await (await fetch(`${origin}/__gallery/folder/rows?doc=${slug}&from=0&count=50`)).json()).rows;
let requests = 0;
const RUN = Date.now().toString(36); // (the receipts of requests outlive a run: ids of its own)
// A batch as the text page sends it: the text it read, one place replaced.
async function edit(slug, from, to, { request = `tv-${RUN}-${++requests}`, base = null } = {}) {
  const now = await read(slug);
  const at = now.text.indexOf(from);
  assert.ok(at >= 0, `${from} in ${slug}`);
  const answer = await post("/__gallery/folder/source-edit", { slug, source: true, version: now.version, request, base: base ?? now.sse, units: [{ start: at, end: at + from.length, text: to }] });
  return { ...answer, request, was: now };
}
const bytesOf = (name) => fs.readFile(path.join(root, name));

try {
  // A small CSV's 原文 view edits: its version the DocumentService's, of the bytes read.
  const people = idOf("people.csv");
  {
    const now = await read(people);
    assert.deepEqual([now.editable, now.why, now.tier, now.view], [true, null, "edit", false]);
    assert.equal(now.version.source, `h:${now.sse}`);
    const served = await page(people, "?view=raw");
    assert.deepEqual([served.editable, served.source.face], [true, "raw"], "its page served editing");
    assert.equal((await rows(people))[0].cells[1], "30");
  }
  // A batch written: its answer the version of the bytes it left; the table reads the file anew.
  {
    const done = await edit(people, "30", "31");
    assert.equal(done.status, 200);
    assert.deepEqual([done.body.ok, done.body.wrote, done.body.editable, done.body.view], [true, true, true, false]);
    const bytes = await bytesOf("people.csv");
    assert.equal(bytes.toString("utf8"), "名字,年龄\r\n甲,31\r\n乙,40\r\n", "the rest byte for byte (CRLF)");
    assert.equal(done.body.version.source, `h:${rawHash(bytes)}`);
    assert.deepEqual((await rows(people)).map((row) => row.cells), [["甲", "31"], ["乙", "40"]], "the table shows the new rows, none of the old");
    // Sent again (its answer lost): answered as it was, never written twice.
    const again = await post("/__gallery/folder/source-edit", { slug: people, version: done.was.version, request: done.request, base: done.was.sse, units: [{ start: done.was.text.indexOf("30"), end: done.was.text.indexOf("30") + 2, text: "31" }] });
    assert.deepEqual([again.body.ok, again.body.version.source], [true, done.body.version.source]);
    assert.deepEqual(await bytesOf("people.csv"), bytes, "not written again");
    // Its receipt the route's (its digest of the base and units: what answered the request sent again).
    // (The receipts folder of the file's state, in the data folder: documents/<file id>/receipts; written a moment after the answer.)
    const receipts = path.join(process.env.GALLERY_DATA_DIR, "documents", people, "receipts");
    const receipt = path.join(receipts, `${done.request}.json`);
    for (let tries = 0; tries < 50 && !(await fs.stat(receipt).catch(() => null)); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.notEqual(JSON.parse(await fs.readFile(receipt, "utf8")).digest, done.request, "the route's receipt kept, by its base and units (the writer hands the data file no id: above)");
    // A batch of the old bytes: refused, nothing written.
    const stale = await edit(people, "40", "41", { base: done.was.sse });
    assert.deepEqual([stale.status, stale.body.ok, stale.body.wrote, stale.body.conflicts?.[0]?.reason, stale.body.version.source], [200, true, false, "changed", done.body.version.source], "the route's conflict, the version now with it");
    assert.deepEqual(await bytesOf("people.csv"), bytes);
  }
  // Another program's write since the page read the file (one that is no append: an append makes the file live a moment, `held`, the
  // page sending its batch again once it is quiet, put over the append): its batch refused (the page's conflict card), the write kept.
  {
    const now = await read(people);
    await write("people.csv", "名字,年龄\r\n甲,31\r\n乙,44\r\n");
    await runtime.noticed(["people.csv"]);
    const at = now.text.indexOf("31");
    const late = await post("/__gallery/folder/source-edit", { slug: people, version: now.version, request: `tv-${RUN}-late`, base: now.sse, units: [{ start: at, end: at + 2, text: "32" }] });
    assert.deepEqual([late.body.ok, late.body.wrote, late.body.conflicts?.[0]?.reason], [true, false, "changed"]);
    assert.equal((await bytesOf("people.csv")).toString("utf8"), "名字,年龄\r\n甲,31\r\n乙,44\r\n", "the other write kept");
  }
  // A header renamed in place: the kind the reader chose follows the column by its place; one Gallery guessed is guessed again.
  {
    const config = await page(people);
    const age = config.table.columns.find((column) => column.at === 1);
    assert.equal(age.type, "number", "年龄 guessed a number");
    assert.equal((await post("/__gallery/folder/data-table", { slug: people, column: age.id, set: { type: "text" } })).status, 200);
    const renamed = await edit(people, "年龄", "岁数");
    assert.equal(renamed.body.ok, true);
    const after = (await page(people)).table.columns.find((column) => column.at === 1);
    assert.deepEqual([after.id, after.type, after.detected], [age.id, "text", false], "岁数 keeps the kind chosen for 年龄");
  }
  // A header of as many cells whose columns are others now (put in another order, one taken out and another put in): matched by
  // their names (U3a's), never by their places; one renamed in place among them follows its place (the review's two cases).
  {
    const columnsOf = async (slug) => (await page(slug)).table.columns;
    const by = (columns, at) => columns.find((column) => column.at === at);
    const whole = async (slug, text) => {
      const now = await read(slug);
      return post("/__gallery/folder/source-edit", { slug, version: now.version, request: `tv-${RUN}-${++requests}`, base: now.sse, units: [{ start: 0, end: now.text.length, text }] });
    };
    const set = (slug, column, value) => post("/__gallery/folder/data-table", { slug, column, set: value });
    // Swapped: 名 hidden and 321 wide, 数 chosen text; 数,名 written.
    const swap = idOf("swap.csv");
    let columns = await columnsOf(swap);
    const name = by(columns, 0);
    const count = by(columns, 1);
    await set(swap, name.id, { hidden: true });
    await set(swap, name.id, { width: 321 });
    await set(swap, count.id, { type: "text" });
    assert.equal((await whole(swap, "数,名\n1,x\n2,y\n")).body.ok, true);
    columns = await columnsOf(swap);
    assert.deepEqual([by(columns, 0).id, by(columns, 0).type, by(columns, 0).detected, by(columns, 0).hidden ?? false], [count.id, "text", false, false], "数 at 0 now: the kind chosen for 数, not hidden");
    assert.deepEqual([by(columns, 1).id, by(columns, 1).hidden, by(columns, 1).width], [name.id, true, 321], "名 at 1 now: hidden, 321 wide");
    // One taken out, one put in: 名字,数,备注 to 名字,备注,新 (数 chosen text and 333 wide, 备注 hidden; a header still by the vote of
    // its columns: one-character names over one-character cells would be voted no header, its columns then by their places).
    const out = idOf("swap-out.csv");
    columns = await columnsOf(out);
    const number = by(columns, 1);
    const note = by(columns, 2);
    await set(out, number.id, { type: "text" });
    await set(out, number.id, { width: 333 });
    await set(out, note.id, { hidden: true });
    assert.equal((await whole(out, "名字,备注,新\n甲,第一条,5\n乙,第二条,6\n")).body.ok, true);
    columns = await columnsOf(out);
    assert.deepEqual([by(columns, 1).id, by(columns, 1).hidden, by(columns, 1).width ?? null, by(columns, 1).detected], [note.id, true, null, true], "备注 at 1: still hidden, none of 数's");
    assert.notEqual(by(columns, 2).id, number.id, "新 a new column");
    assert.deepEqual([by(columns, 2).hidden ?? false, by(columns, 2).width ?? null, by(columns, 2).detected], [false, null, true], "新: none of 数's or 备注's");
    assert.equal(columns.some((column) => column.id === number.id), false, "数 no longer shown");
    // Renamed in place besides two swapped: p,q,r to z,r,q (p chosen text, q hidden).
    const some = idOf("swap-some.csv");
    columns = await columnsOf(some);
    const [p, q, r] = [by(columns, 0), by(columns, 1), by(columns, 2)];
    await set(some, p.id, { type: "text" });
    await set(some, q.id, { hidden: true });
    assert.equal((await whole(some, "z,r,q\n1,3,2\n")).body.ok, true);
    columns = await columnsOf(some);
    assert.deepEqual([by(columns, 0).id, by(columns, 0).type, by(columns, 0).detected], [p.id, "text", false], "z renamed from p in place: p's kind");
    assert.deepEqual([by(columns, 1).id, by(columns, 1).hidden ?? false], [r.id, false], "r at 1 by its name");
    assert.deepEqual([by(columns, 2).id, by(columns, 2).hidden], [q.id, true], "q at 2 by its name, hidden");
  }
  // A record past ROW_MOST (1 MB) in a file of 2 MB at most that does not read: said all the same (the review's 1.5 MB CSV whose
  // quote was typed and never closed; one closed a MB on by a later quote; a JSONL's line); one past it that reads, never.
  {
    const quoted = await edit(idOf("quote-big.csv"), "\n3,", '\n3,"');
    assert.equal(quoted.body.ok, true);
    const big = (await post("/__gallery/folder/data-raw", { slug: idOf("quote-big.csv"), want: "bad" })).body;
    assert.deepEqual([big.checked, big.bad?.n, big.bad?.h ?? null, big.bad?.line, big.bad?.count], [true, 4, null, 5, 1], "its quote never closed: record 4 from line 5");
    assert.deepEqual([big.bad.rows.length, big.bad.rows[0].line, big.bad.rows[0].text.startsWith('3,"'), big.bad.rows[0].text.length], [1, 5, true, 121], "its words' start alone (120 characters and …)");
    const pair = (await post("/__gallery/folder/data-raw", { slug: idOf("quote-pair.csv"), want: "bad" })).body;
    assert.deepEqual([pair.bad?.n, pair.bad?.line, pair.bad?.count], [3, 4, 1], "its quote closed by 9's a MB on, 11 a record of its own: record 3 from line 4");
    assert.deepEqual((await post("/__gallery/folder/data-raw", { slug: idOf("quote-fine.csv"), want: "bad" })).body, { ok: true, checked: true, bad: null }, "a cell of 1.2 MB in its quotes reads");
    const line = (await post("/__gallery/folder/data-raw", { slug: idOf("line-big.jsonl"), want: "bad" })).body;
    assert.deepEqual([line.bad?.n, line.bad?.line, line.bad?.count], [2, 2, 1], "a JSONL's line of 1.2 MB that is no JSON");
    assert.deepEqual((await post("/__gallery/folder/data-raw", { slug: idOf("line-fine.jsonl"), want: "bad" })).body, { ok: true, checked: true, bad: null }, "one of 1.2 MB that is");
  }
  // A line that does not read: written as typed, the table told which (its number, its line, how many).
  const log = idOf("log.jsonl");
  {
    assert.deepEqual((await post("/__gallery/folder/data-raw", { slug: log, want: "bad" })).body, { ok: true, checked: true, bad: null });
    const broken = await edit(log, '{"a":2}', '{"a":');
    assert.equal(broken.body.ok, true, "written all the same");
    assert.equal((await bytesOf("log.jsonl")).toString("utf8"), '{"a":1}\n{"a":\n{"a":3}\n');
    const bad = (await post("/__gallery/folder/data-raw", { slug: log, want: "bad" })).body;
    assert.deepEqual([bad.checked, bad.bad.n, bad.bad.line, bad.bad.count], [true, 2, 2, 1]);
    assert.ok((await rows(log))[1].bad, "its row says it does not read");
    const csvBad = await edit(people, "乙,44", '乙,"44');
    assert.equal(csvBad.body.ok, true);
    const csv = (await post("/__gallery/folder/data-raw", { slug: people, want: "bad" })).body.bad;
    assert.deepEqual([csv.n, csv.line], [2, 3], "a CSV's quote never closed: its record from line 3");
    // More of them than are told one by one: the first five, each its line and what it holds.
    const many = idOf("many-bad.jsonl");
    const told = (await post("/__gallery/folder/data-raw", { slug: many, want: "bad" })).body.bad;
    assert.equal(told.count, 7);
    assert.deepEqual(told.rows.map(({ n, line, text }) => [n, line, text]), [2, 4, 6, 8, 10].map((n) => [n, n, `{"at": ${n},`]));
  }
  // Appended to a moment ago (the file live: "Half written"): the batch refused `held`, as a conflict of that reason the page waits out
  // (text-view/saving.mjs WAITED: no card), nothing written.
  {
    await write("grow.csv", "k,v\na,1\n");
    await runtime.noticed(["grow.csv"]);
    const grow = idOf("grow.csv");
    assert.equal((await rows(grow)).length, 1);
    await fs.appendFile(path.join(root, "grow.csv"), "b,2\n");
    await runtime.noticed(["grow.csv"]);
    assert.equal((await rows(grow)).length, 2, "the append read");
    const held = await edit(grow, "a,1", "a,9");
    assert.deepEqual([held.status, held.body.ok, held.body.wrote, held.body.conflicts?.[0]?.reason], [200, true, false, "held"]);
    assert.equal((await bytesOf("grow.csv")).toString("utf8"), "k,v\na,1\nb,2\n", "nothing written");
  }
  // A line past 1 MB: read only (long-line), and the route writes none whatever a page sends (B4's review: written before).
  {
    const long = idOf("line-fine.jsonl");
    const now = await read(long);
    assert.deepEqual([now.editable, now.why], [false, "long-line"]);
    const before = await bytesOf("line-fine.jsonl");
    const refused = await post("/__gallery/folder/source-edit", { slug: long, version: now.version, request: `tv-${RUN}-long`, base: now.sse, units: [{ start: 0, end: 1, text: "[" }] });
    assert.deepEqual([refused.status, refused.body.reason, refused.body.why], [400, "format", "long-line"]);
    assert.deepEqual(await bytesOf("line-fine.jsonl"), before);
  }
  // Past 2 MB: the 原文 view reads only (why raw-large), a batch refused; a text file has no source edit.
  {
    const big = idOf("big.csv");
    const now = await read(big);
    assert.deepEqual([now.editable, now.why], [false, "raw-large"]);
    const before = await bytesOf("big.csv");
    const refused = await post("/__gallery/folder/source-edit", { slug: big, version: now.version, request: `tv-${RUN}-big`, base: now.sse, units: [{ start: 0, end: 2, text: "ID" }] });
    assert.deepEqual([refused.status, refused.body.ok, refused.body.why], [400, false, "raw-large"]);
    assert.deepEqual(await bytesOf("big.csv"), before, "not one byte written");
    assert.equal((await post("/__gallery/folder/data-raw", { slug: big, want: "bad" })).body.checked, false, "past 2 MB: not read for it");
    assert.equal((await post("/__gallery/folder/source-edit", { slug: idOf("notes.txt"), version: null, request: `tv-${RUN}-txt`, base: "0".repeat(16), units: [{ start: 0, end: 1, text: "P" }] })).status, 404);
  }
  // The table held read only by ?hold=raw (B2's handover from the 原文 view); none otherwise.
  {
    assert.deepEqual((await page(people, "?hold=raw&why=stored")).held, { from: "raw", why: "stored" });
    assert.equal((await page(people, "?hold=source&why=stored")).held, undefined);
    assert.equal((await page(people)).held, undefined);
  }
  console.log("data-source-edit: ok");
} finally {
  server.close();
  await runtime.close();
}
