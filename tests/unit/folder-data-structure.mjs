import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDataDocs, EDIT_REFUSALS } from "../../src/server/folder-data.mjs";
import { csvRow, jsonlRow, patchOf, reverseOf, structureOp } from "../../src/server/folder-data-structure.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { applyTablePatch, restructureTable, tablePatch } from "../../src/server/folder-table.mjs";
import { createRowIndex, rule } from "../../src/server/row-index.mjs";
import { refusedSaid } from "../../src/editor/page/data-view/model.mjs";
import { storeWriter } from "./fixtures/data-writes.mjs";

// A data file's structure changed by Gallery (docs/folders.md "Changing a data file's structure", T4 U7): rows put in above or
// below a row (several at once), a row's copy (创建副本), rows taken out at several places, rows moved; a CSV's column put in,
// moved, taken out; a JSONL's key renamed, taken out; an option renamed; a JSONL's block of values (a paste) as one step. Each
// written, undone and redone byte for byte (table.json too), its refusals, the row index after rows put in and taken out the
// same as one built anew, another program's write in the middle of a whole-file rewrite never lost, a row put in above rows
// being taken out or moved refused.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-structure-")));
const TOKEN = "d".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Table.json's content (its fields in any order, its rev left out: each write of it moves that on).
const canonical = (value) => (Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).filter((key) => key !== "rev").sort().map((key) => [key, canonical(value[key])])) : value);
const sameTable = (a, b, label) => assert.deepEqual(canonical(a), canonical(b), label);
let cases = 0;

// ---------- the pure rows ----------
{
  const d = { delimiter: ",", quote: '"' };
  assert.equal(csvRow({ kind: "column-insert", at: 1, name: "新" }, 'a,"b,c",d', { dialect: d }), 'a,,"b,c",d');
  assert.equal(csvRow({ kind: "column-insert", at: 1, name: "x,y" }, "a,b", { dialect: d, header: true }), 'a,"x,y",b', "a header's name quoted as the dialect must");
  assert.equal(csvRow({ kind: "column-insert", at: 3, name: "n" }, "a", { dialect: d, header: true }), "a,,,n", "a short header filled to the place");
  assert.equal(csvRow({ kind: "column-insert", at: 3, name: "" }, "a", { dialect: d }), null, "a short row never filled");
  assert.equal(csvRow({ kind: "column-insert", at: 0 }, "", { dialect: d }), null, "a blank line has no cell");
  assert.throws(() => csvRow({ kind: "column-delete", at: 1 }, 'a, "b" ,c', { dialect: d }), (error) => error.refusal === "quoted", "a quote inside an unquoted cell");
  assert.equal(csvRow({ kind: "column-delete", at: 2 }, "a,b,c", { dialect: d }), "a,b");
  assert.equal(csvRow({ kind: "column-delete", at: 0 }, "a", { dialect: d }), "");
  assert.equal(csvRow({ kind: "column-move", from: 0, to: 2 }, "c", { dialect: d }), ",,c", "moved past the row's end: filled the least");
  assert.equal(csvRow({ kind: "column-move", from: 2, to: 0 }, "a,b", { dialect: d }), ",a,b");
  assert.equal(csvRow({ kind: "column-move", from: 3, to: 4 }, "a,b", { dialect: d }), null);
  assert.throws(() => csvRow({ kind: "column-insert", at: 0 }, 'a"b,c', { dialect: d }), (error) => error.refusal === "quoted");
  assert.throws(() => csvRow({ kind: "column-insert", at: 0, name: "a,b" }, "x", { dialect: { delimiter: ",", quote: "" }, header: true }), (error) => error.refusal === "quote");
  assert.equal(csvRow({ kind: "option-rename", at: 1, from: "进行中", to: "处理中" }, '1, 进行中 ', { dialect: d }), "1,处理中");
  assert.equal(csvRow({ kind: "option-rename", at: 1, from: "进行中", to: "处理中" }, '1,"进行中"', { dialect: d }), '1,"处理中"', "a quoted cell stays quoted");
  assert.equal(csvRow({ kind: "option-rename", at: 1, from: "进行中", to: "处理中" }, "状态,进行中", { dialect: d, header: true }), null, "never a header's name");
  assert.equal(jsonlRow({ kind: "key-rename", from: "name", to: "title" }, '{"id":2,"n\\u0061me":"b"}'), '{"id":2,"title":"b"}');
  assert.throws(() => jsonlRow({ kind: "key-rename", from: "name", to: "id" }, '{"id":2,"name":"b"}'), (error) => error.refusal === "key-exists");
  assert.throws(() => jsonlRow({ kind: "key-delete", key: "a" }, '{"a":1,"a":2}'), (error) => error.refusal === "duplicate-key");
  assert.equal(jsonlRow({ kind: "key-delete", key: "a" }, '{"a":1, "b":[1,{"a":2}]}'), '{"b":[1,{"a":2}]}');
  assert.equal(jsonlRow({ kind: "key-delete", key: "b" }, '{"a":1, "b":2}'), '{"a":1}');
  assert.equal(jsonlRow({ kind: "key-delete", key: "a" }, '{ "a" : 1 }'), "{  }");
  assert.equal(jsonlRow({ kind: "option-rename", key: "st", from: "open", to: "开放" }, '{"st":"open","n":1}'), '{"st":"开放","n":1}');
  assert.equal(jsonlRow({ kind: "option-rename", key: "st", from: "open", to: "开放" }, '{"st":" open"}'), null, "a JSONL's value exactly the option alone");
  assert.equal(jsonlRow({ kind: "option-rename", key: "n", from: "1", to: "2" }, '{"n":1}'), null, "a number never");
  assert.equal(jsonlRow({ kind: "key-rename", from: "a", to: "b" }, "[1,2]"), null);
  assert.deepEqual(reverseOf({ kind: "column-insert", at: 2, name: "x" }), { kind: "column-delete", at: 2 });
  assert.equal(reverseOf({ kind: "column-delete", at: 2 }), null);
  assert.equal(structureOp({ kind: "column-insert", at: 1 }, "jsonl"), null, "a JSONL's columns are placed in Gallery alone");
  assert.equal(structureOp({ kind: "option-rename", at: 0, from: "a", to: "a " }, "csv"), null);
  const patch = patchOf(Buffer.from("a,bcd,e"), Buffer.from("a,e"));
  assert.deepEqual([patch.at, patch.cut, patch.bytes.toString()], [2, 0, "bcd,"]);
}

// ---------- the row index after k rows put in or taken out: as one built anew ----------
{
  const file = path.join(temporary, "index.csv");
  const lines = Array.from({ length: 3000 }, (_, at) => `${at},${"x".repeat(at % 7)}`);
  await fs.writeFile(file, `${lines.join("\n")}\n`);
  const cut = rule({ quote: 34 });
  const index = createRowIndex({ file, cut, chunk: 4096 });
  await index.run();
  assert.ok(index.checkpoints > 5);
  // Rows 300 to 900 taken out (601 rows: checkpoints inside them gone, those after moved).
  const text = await fs.readFile(file, "utf8");
  const startOf = (row) => Buffer.byteLength(lines.slice(0, row).map((line) => `${line}\n`).join(""));
  const removed = startOf(901) - startOf(300);
  await fs.writeFile(file, text.slice(0, startOf(300)) + text.slice(startOf(901)));
  index.edited({ row: 300, delta: -removed, rows: -601 });
  const fresh = createRowIndex({ file, cut, chunk: 4096 });
  await fresh.run();
  assert.equal(index.count, fresh.count);
  for (const row of [0, 255, 256, 299, 300, 301, 512, 700, 1500, fresh.count - 1]) assert.deepEqual(await index.read(row, 2), await fresh.read(row, 2), `row ${row} after 601 rows taken out`);
  // 500 rows put in at row 1000.
  const now = await fs.readFile(file, "utf8");
  const nowLines = now.split("\n").slice(0, -1);
  const put = Array.from({ length: 500 }, (_, at) => `new${at}`);
  const at1000 = Buffer.byteLength(nowLines.slice(0, 1000).map((line) => `${line}\n`).join(""));
  const block = put.map((line) => `${line}\n`).join("");
  await fs.writeFile(file, now.slice(0, at1000) + block + now.slice(at1000));
  index.edited({ row: 1000, delta: Buffer.byteLength(block), rows: 500 });
  const fresh2 = createRowIndex({ file, cut, chunk: 4096 });
  await fresh2.run();
  assert.equal(index.count, fresh2.count);
  for (const row of [999, 1000, 1001, 1499, 1500, 1501, 2000, fresh2.count - 1]) assert.deepEqual(await index.read(row, 2), await fresh2.read(row, 2), `row ${row} after 500 rows put in`);
}

// ---------- through a folder's runtime ----------
async function folderOf(files) {
  const base = path.join(temporary, `case-${++cases}`);
  const root = path.join(base, "folder");
  for (const [name, data] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), data);
  }
  const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(base, "state"), watch: false, token: TOKEN, logger: quiet });
  await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.keepAliveTimeout = 60000;
  const origin = `http://127.0.0.1:${server.address().port}`;
  const idOf = (name) => runtime.store().list().find((doc) => doc.path === name)?.id;
  const get = (route) => fetch(`${origin}${route}`).then((response) => (response.headers.get("content-type")?.includes("json") ? response.json() : response.text()));
  const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then((response) => response.json());
  const page = async (name) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(await get(`/generated/${idOf(name)}.html`))[1]);
  const rows = (name, from = 0, count = 200) => get(`/__gallery/folder/rows?doc=${idOf(name)}&from=${from}&count=${count}`);
  const edit = (name, op) => post("/__gallery/folder/data-edit", { slug: idOf(name), op });
  const paste = (name, op) => post("/__gallery/folder/data-paste", { slug: idOf(name), op: { kind: "paste", ...op } });
  const step = (name, id) => post("/__gallery/folder/data-edit", { slug: idOf(name), step: id });
  const file = (name) => path.join(root, name);
  const bytes = (name) => fs.readFile(file(name));
  const states = createDocumentStates();
  // table.json as it settles (a page's opening writes it after its answer).
  const stored = async (name) => {
    let text = null;
    for (const end = Date.now() + 5000; Date.now() < end;) {
      await later(60);
      const now = await fs.readFile(states.for(idOf(name)).table, "utf8").catch(() => null);
      if (now !== null && now === text) return JSON.parse(now);
      text = now;
    }
    return null;
  };
  const shown = async (name) => {
    const read = await rows(name);
    const at = (n) => read.rows.find((row) => row.n === n);
    return { ...read, at, opened: (n) => ({ n, h: at(n).h, prev: at(n - 1)?.h ?? (n === 1 ? read.hh ?? "" : ""), next: at(n + 1)?.h ?? "", version: read.version }) };
  };
  const close = async () => {
    server.close();
    await runtime.close();
  };
  return { runtime, root, idOf, page, rows, edit, paste, step, file, bytes, stored, shown, close, post };
}
// A change written, undone, redone: the bytes after it `after` (a function of the file's text, or bytes), undone the file as it was.
async function roundTrip(f, name, op, after, label) {
  const before = await f.bytes(name);
  const done = await f.edit(name, op);
  assert.ok(done.ok, `${label}: ${JSON.stringify(done)}`);
  const written = await f.bytes(name);
  if (after !== undefined) assert.equal(written.toString("latin1"), Buffer.from(after).toString("latin1"), `${label}: written`);
  const undone = await f.step(name, done.back);
  assert.ok(undone.ok, `${label}, 撤销: ${JSON.stringify(undone)}`);
  assert.ok((await f.bytes(name)).equals(before), `${label}, 撤销: the file as it was`);
  const redone = await f.step(name, undone.back);
  assert.ok(redone.ok, `${label}, 重做: ${JSON.stringify(redone)}`);
  assert.ok((await f.bytes(name)).equals(written), `${label}, 重做: the file as the change left it`);
  const again = await f.step(name, redone.back);
  assert.ok(again.ok && (await f.bytes(name)).equals(before), `${label}, 撤销 again`);
  return { done, written };
}

const CSV = '﻿name,"note, with comma",qty\r\na,"x ""q""",1\r\nb,,2\r\nc\r\n"d\r\ne",y,3\r\nf,z,4';
try {
  // ---------- rows: put in, a copy, taken out at several places, moved ----------
  {
    const f = await folderOf({ "t.csv": CSV, "plain.csv": "id,v\n1,a\n2,b\n3,c\n4,d\n5,e\n6,f\n7,g\n8,h\n", "log.jsonl": '{"a":1}\n{"a":2}\n{"a":3}\n', "blank.csv": "id,v\n1,a\n\n2,b" });
    await f.page("t.csv");
    let s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "insert", ...s.opened(2), gen: s.gen, count: 3 }, Buffer.concat([Buffer.from("﻿name,\"note, with comma\",qty\r\na,\"x \"\"q\"\"\",1\r\n,,\r\n,,\r\n,,\r\nb,,2\r\nc\r\n\"d\r\ne\",y,3\r\nf,z,4")]), "3 rows put in above row 2 (CRLF, a BOM)");
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "insert", ...s.opened(5), gen: s.gen, below: true, count: 2 }, "﻿name,\"note, with comma\",qty\r\na,\"x \"\"q\"\"\",1\r\nb,,2\r\nc\r\n\"d\r\ne\",y,3\r\nf,z,4\r\n,,\r\n,,", "2 rows put in below the last (no line ending after it)");
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "duplicate", ...s.opened(4), gen: s.gen }, "﻿name,\"note, with comma\",qty\r\na,\"x \"\"q\"\"\",1\r\nb,,2\r\nc\r\n\"d\r\ne\",y,3\r\n\"d\r\ne\",y,3\r\nf,z,4", "a record of two lines copied");
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "duplicate", ...s.opened(5), gen: s.gen }, "﻿name,\"note, with comma\",qty\r\na,\"x \"\"q\"\"\",1\r\nb,,2\r\nc\r\n\"d\r\ne\",y,3\r\nf,z,4\r\nf,z,4", "the last row copied");
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "delete", rows: [1, 3, 5].map((n) => s.opened(n)), gen: s.gen }, "﻿name,\"note, with comma\",qty\r\nb,,2\r\n\"d\r\ne\",y,3", "rows 1, 3, 5 taken out (the last one's line ending before it)");
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "delete", rows: [4, 5, 1].map((n) => s.opened(n)), gen: s.gen }, "﻿name,\"note, with comma\",qty\r\nb,,2\r\nc", "rows taken out given out of order, two next to one another at the end");
    // Five rows not next to one another, moved rows: a plain file.
    let p = await f.shown("plain.csv");
    await roundTrip(f, "plain.csv", { kind: "delete", rows: [1, 3, 5, 7, 8].map((n) => p.opened(n)), gen: p.gen }, "id,v\n2,b\n4,d\n6,f\n", "5 rows not next to one another");
    p = await f.shown("plain.csv");
    await roundTrip(f, "plain.csv", { kind: "move", rows: [2, 3, 4].map((n) => p.opened(n)), to: { n: 7, h: p.at(7).h }, gen: p.gen }, "id,v\n1,a\n5,e\n6,f\n2,b\n3,c\n4,d\n7,g\n8,h\n", "3 rows moved down");
    p = await f.shown("plain.csv");
    await roundTrip(f, "plain.csv", { kind: "move", rows: [6, 7].map((n) => p.opened(n)), to: { n: 1, h: p.at(1).h }, gen: p.gen }, "id,v\n6,f\n7,g\n1,a\n2,b\n3,c\n4,d\n5,e\n8,h\n", "2 rows moved up to the first");
    p = await f.shown("plain.csv");
    await roundTrip(f, "plain.csv", { kind: "move", rows: [1].map((n) => p.opened(n)), to: null, gen: p.gen }, "id,v\n2,b\n3,c\n4,d\n5,e\n6,f\n7,g\n8,h\n1,a\n", "a row moved after the last");
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "move", rows: [5].map((n) => s.opened(n)), to: { n: 1, h: s.at(1).h }, gen: s.gen }, "﻿name,\"note, with comma\",qty\r\nf,z,4\r\na,\"x \"\"q\"\"\",1\r\nb,,2\r\nc\r\n\"d\r\ne\",y,3", "the last row (no line ending) moved to the first");
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "move", rows: [1, 2].map((n) => s.opened(n)), to: null, gen: s.gen }, "﻿name,\"note, with comma\",qty\r\nc\r\n\"d\r\ne\",y,3\r\nf,z,4\r\na,\"x \"\"q\"\"\",1\r\nb,,2", "rows moved after a last row of no line ending");
    s = await f.shown("t.csv");
    assert.ok((await f.edit("t.csv", { kind: "move", rows: [s.opened(1)], to: { n: 2, h: s.at(2).h }, gen: s.gen })).same, "a row moved before the row after it: nothing");
    const l = await f.shown("log.jsonl");
    await roundTrip(f, "log.jsonl", { kind: "insert", ...l.opened(1), gen: l.gen, count: 2 }, '{}\n{}\n{"a":1}\n{"a":2}\n{"a":3}\n', "a JSONL's rows put in above the first");
    // The index after them as one built anew; the rows read as the file has them.
    const after = await f.shown("plain.csv");
    assert.deepEqual(after.rows.map((row) => row.cells.join(",")), ["1,a", "2,b", "3,c", "4,d", "5,e", "6,f", "7,g", "8,h"]);
    // An empty row left the last of a file of no line ending at its end: no row then, refused (taken out, moved).
    const b = await f.shown("blank.csv");
    assert.equal((await f.edit("blank.csv", { kind: "delete", rows: [b.opened(3)], gen: b.gen })).reason, "empty-last");
    assert.equal((await f.edit("blank.csv", { kind: "move", rows: [b.opened(3)], to: { n: 1, h: b.at(1).h }, gen: b.gen })).reason, "empty-last");
    assert.equal((await f.bytes("blank.csv")).toString(), "id,v\n1,a\n\n2,b");
    await roundTrip(f, "blank.csv", { kind: "move", rows: [b.opened(2), b.opened(3)], to: { n: 1, h: b.at(1).h }, gen: b.gen }, "id,v\n\n2,b\n1,a", "an empty row moved with the last");
    // Another program put a row in above them (the file read anew): taken out or moved, refused; nothing written.
    p = await f.shown("plain.csv");
    await fs.writeFile(f.file("plain.csv"), "id,v\n0,new\n1,a\n2,b\n3,c\n4,d\n5,e\n6,f\n7,g\n8,h\n");
    const held = await f.bytes("plain.csv");
    const refusedDelete = await f.edit("plain.csv", { kind: "delete", rows: [2, 4].map((n) => p.opened(n)), gen: p.gen });
    assert.equal(refusedDelete.reason, "changed", JSON.stringify(refusedDelete));
    const refusedMove = await f.edit("plain.csv", { kind: "move", rows: [2, 3].map((n) => p.opened(n)), to: { n: 6, h: p.at(6).h }, gen: p.gen });
    assert.equal(refusedMove.reason, "changed");
    assert.ok((await f.bytes("plain.csv")).equals(held), "a row put in above: nothing taken out or moved");
    // A journal's step on a file another program changed since: moved-on, nothing written.
    const fresh = await f.shown("plain.csv");
    const moved = await f.edit("plain.csv", { kind: "move", rows: [fresh.opened(1)], to: null, gen: fresh.gen });
    assert.ok(moved.ok);
    await fs.writeFile(f.file("plain.csv"), "id,v\n0,new\n1,a\nX,Y\n");
    assert.equal((await f.step("plain.csv", moved.back)).reason, "moved-on");
    await f.close();
  }
  {
    // Rows alike (the single delete's R5c): another program took out one of four records alike, the reader takes out the one
    // they saw (the file not as the page knew it, every neighbour still beside it): refused, never a second one taken out (one
    // given alone, or with another); the file as the page knew it: the one at its number; a row of its own bytes alone near,
    // the file changed elsewhere: taken out.
    const data = "item,amount\n午饭,30\n咖啡,25\n咖啡,25\n咖啡,25\n咖啡,25\n晚饭,40\n";
    const agent = "item,amount\n午饭,30\n咖啡,25\n咖啡,25\n咖啡,25\n晚饭,40\n";
    const f = await folderOf({ "alike.csv": data, "alike2.csv": data, "mine.csv": data, "far.csv": data });
    const coffee = async (name) => (await f.bytes(name)).toString().split("\n").filter((line) => line === "咖啡,25").length;
    for (const name of ["alike.csv", "alike2.csv", "mine.csv", "far.csv"]) await f.page(name);
    let s = await f.shown("alike.csv");
    await fs.writeFile(f.file("alike.csv"), agent);
    const one = await f.edit("alike.csv", { kind: "delete", rows: [s.opened(3)], gen: s.gen });
    assert.equal(one.reason, "changed", `one of rows alike, another program's taken out first: ${JSON.stringify(one)}`);
    assert.equal(await coffee("alike.csv"), 3, "never a second one taken out");
    s = await f.shown("alike2.csv");
    await fs.writeFile(f.file("alike2.csv"), agent);
    const two = await f.edit("alike2.csv", { kind: "delete", rows: [s.opened(1), s.opened(3)], gen: s.gen });
    assert.equal(two.reason, "changed", JSON.stringify(two));
    assert.equal((await f.bytes("alike2.csv")).toString(), agent, "nothing taken out");
    s = await f.shown("mine.csv");
    await roundTrip(f, "mine.csv", { kind: "delete", rows: [s.opened(3)], gen: s.gen }, agent, "one of rows alike, the file as the page knew it");
    s = await f.shown("far.csv");
    await fs.writeFile(f.file("far.csv"), data.replace("晚饭,40", "晚饭,45"));
    const far = await f.edit("far.csv", { kind: "delete", rows: [s.opened(1)], gen: s.gen });
    assert.ok(far.ok, `a row of its own bytes alone near, another row changed: ${JSON.stringify(far)}`);
    assert.equal((await f.bytes("far.csv")).toString(), "item,amount\n咖啡,25\n咖啡,25\n咖啡,25\n咖啡,25\n晚饭,45\n");
    await f.close();
  }

  // ---------- a CSV's columns: put in, moved, taken out; table.json with them ----------
  {
    const f = await folderOf({ "t.csv": CSV, "tsv.tsv": "a\tb\tc\n1\t2\t3\n4\t5\n", "gbk.csv": Buffer.concat([Buffer.from([0xc3, 0xfb, 0xb3, 0xc6]), Buffer.from(",qty\r\n"), Buffer.from([0xd5, 0xc5, 0xc8, 0xfd]), Buffer.from(",1\r\n")]), "u16.csv": Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("名,数\r\n甲,1\r\n", "utf16le")]), "nohead.csv": "1,2\n3,4\n" });
    let config = await f.page("t.csv");
    let s = await f.shown("t.csv");
    const qty = config.table.columns.find((column) => column.at === 2);
    const tableBefore = await f.stored("t.csv");
    const inserted = await roundTrip(f, "t.csv", { kind: "column-insert", at: 1, name: "新列", gen: s.gen, hh: s.hh }, '﻿name,新列,"note, with comma",qty\r\na,,"x ""q""",1\r\nb,,,2\r\nc\r\n"d\r\ne",,y,3\r\nf,,z,4', "a column put in before the second (quotes, a short row, a record of two lines)");
    void inserted;
    const tableAfter = await f.stored("t.csv");
    sameTable(tableAfter, tableBefore, "table.json as it was after 撤销");
    // Put in again and kept: the settings of the column after it moved with it.
    s = await f.shown("t.csv");
    const kept = await f.edit("t.csv", { kind: "column-insert", at: 1, name: "新列", gen: s.gen, hh: s.hh });
    assert.ok(kept.ok && kept.gen !== s.gen, "a new generation: the page reads it anew");
    const moved = await f.stored("t.csv");
    assert.equal(moved.columns.find((column) => column.id === qty.id).match.at, 3, "qty's settings at its new place");
    assert.ok(moved.columns.some((column) => column.match.name === "新列"), "the new column's own");
    assert.ok((await f.step("t.csv", kept.back)).ok);
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "column-delete", at: 1, gen: s.gen, hh: s.hh }, '﻿name,qty\r\na,1\r\nb,2\r\nc\r\n"d\r\ne",3\r\nf,4', "a column taken out");
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "column-delete", at: 2, gen: s.gen, hh: s.hh }, '﻿name,"note, with comma"\r\na,"x ""q"""\r\nb,\r\nc\r\n"d\r\ne",y\r\nf,z', "the last column taken out");
    s = await f.shown("t.csv");
    await roundTrip(f, "t.csv", { kind: "column-move", from: 0, to: 2, gen: s.gen, hh: s.hh }, '﻿"note, with comma",qty,name\r\n"x ""q""",1,a\r\n,2,b\r\n,,c\r\ny,3,"d\r\ne"\r\nz,4,f', "a column moved to the last place");
    s = await f.shown("t.csv");
    assert.equal((await f.edit("t.csv", { kind: "column-insert", at: 1, name: "x", gen: s.gen, hh: "0".repeat(16) })).reason, "changed", "a header the page did not read");
    let t = await f.shown("tsv.tsv");
    await roundTrip(f, "tsv.tsv", { kind: "column-move", from: 2, to: 0, gen: t.gen, hh: t.hh }, "c\ta\tb\n3\t1\t2\n\t4\t5\n", "a TSV's");
    t = await f.shown("gbk.csv");
    await roundTrip(f, "gbk.csv", { kind: "column-insert", at: 0, name: "序号", gen: t.gen, hh: t.hh }, Buffer.concat([Buffer.from([0xd0, 0xf2, 0xba, 0xc5]), Buffer.from(","), Buffer.from([0xc3, 0xfb, 0xb3, 0xc6]), Buffer.from(",qty\r\n,"), Buffer.from([0xd5, 0xc5, 0xc8, 0xfd]), Buffer.from(",1\r\n")]), "a GBK file's column, its name in GBK");
    assert.equal((await f.edit("gbk.csv", { kind: "column-insert", at: 0, name: "😀", gen: t.gen, hh: t.hh })).reason, "encoding");
    t = await f.shown("u16.csv");
    await roundTrip(f, "u16.csv", { kind: "column-insert", at: 2, name: "备注", gen: t.gen, hh: t.hh }, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("名,数,备注\r\n甲,1\r\n", "utf16le")]), "a UTF-16 file's column after the last");
    t = await f.shown("nohead.csv");
    await roundTrip(f, "nohead.csv", { kind: "column-insert", at: 1, gen: t.gen }, "1,,2\n3,,4\n", "no header");
    await f.close();
  }

  // ---------- an option renamed ----------
  {
    const f = await folderOf({ "s.csv": 'task,status\n1,进行中\n2, 进行中 \n3,"进行中"\n4,完成\n5,进行中\n6,完成\n7,进行中\n8,完成\n' });
    const config = await f.page("s.csv");
    const status = config.table.columns.find((column) => column.at === 1);
    assert.equal(status.type, "select", JSON.stringify(status));
    const before = await f.stored("s.csv");
    let s = await f.shown("s.csv");
    assert.equal((await f.edit("s.csv", { kind: "option-rename", at: 1, from: "进行中", to: "完成", gen: s.gen, hh: s.hh })).reason, "merge", "renamed to another option: asked first");
    await roundTrip(f, "s.csv", { kind: "option-rename", at: 1, from: "进行中", to: "处理中", gen: s.gen, hh: s.hh }, 'task,status\n1,处理中\n2,处理中\n3,"处理中"\n4,完成\n5,处理中\n6,完成\n7,处理中\n8,完成\n', "an option renamed (its cells' spaces, a quoted one)");
    const after = await f.stored("s.csv");
    sameTable(after, before, "table.json as it was");
    s = await f.shown("s.csv");
    const renamed = await f.edit("s.csv", { kind: "option-rename", at: 1, from: "进行中", to: "处理中", gen: s.gen, hh: s.hh });
    assert.ok(renamed.ok);
    assert.ok((await f.stored("s.csv")).columns.find((column) => column.id === status.id).options.some((option) => option.name === "处理中"), "table.json's option renamed in the same step");
    s = await f.shown("s.csv");
    const merged = await f.edit("s.csv", { kind: "option-rename", at: 1, from: "处理中", to: "完成", merge: true, gen: s.gen, hh: s.hh });
    assert.ok(merged.ok);
    assert.deepEqual((await f.stored("s.csv")).columns.find((column) => column.id === status.id).options.map((option) => option.name), ["完成"], "merged: one option");
    await f.step("s.csv", merged.back);
    await f.step("s.csv", renamed.back);
    assert.equal((await f.bytes("s.csv")).toString(), 'task,status\n1,进行中\n2, 进行中 \n3,"进行中"\n4,完成\n5,进行中\n6,完成\n7,进行中\n8,完成\n');
    await f.close();
  }

  // ---------- a CSV of no header: its columns known by their places alone, a page of another generation refused ----------
  {
    const f = await folderOf({ "n.csv": "1,2\n3,4\n", "o.csv": "1,2\n3,4\n", "s.csv": "1,进行中,进行中\n2,完成,x\n3,进行中,y\n4,完成,z\n" });
    for (const name of ["n.csv", "o.csv", "s.csv"]) await f.page(name);
    // Two tabs of one generation: tab A puts a column in at the first place, tab B (not read anew) takes out the second it saw.
    let s = await f.shown("n.csv");
    assert.ok((await f.edit("n.csv", { kind: "column-insert", at: 0, gen: s.gen })).ok);
    const b = await f.edit("n.csv", { kind: "column-delete", at: 1, gen: s.gen });
    assert.equal(b.reason, "changed", `tab B's column, another generation: ${JSON.stringify(b)}`);
    assert.equal((await f.edit("n.csv", { kind: "column-move", from: 0, to: 1, gen: s.gen })).reason, "changed");
    assert.equal((await f.edit("n.csv", { kind: "column-delete", at: 1 })).reason, "changed", "no generation said");
    assert.equal((await f.bytes("n.csv")).toString(), ",1,2\n,3,4\n", "tab A's alone");
    s = await f.shown("n.csv");
    await roundTrip(f, "n.csv", { kind: "column-delete", at: 0, gen: s.gen }, "1,2\n3,4\n", "read anew: its own generation");
    // Another program put a column in at the front: the page's column taken out at the place it saw refused.
    s = await f.shown("o.csv");
    await fs.writeFile(f.file("o.csv"), "0,1,2\n0,3,4\n");
    await fs.utimes(f.file("o.csv"), new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    const o = await f.edit("o.csv", { kind: "column-delete", at: 1, gen: s.gen });
    assert.equal(o.reason, "changed", `another program's column: ${JSON.stringify(o)}`);
    assert.equal((await f.bytes("o.csv")).toString(), "0,1,2\n0,3,4\n", "its file as it wrote it");
    // An option renamed at the place another tab moved another column to.
    s = await f.shown("s.csv");
    assert.equal(s.hh, null, "no header");
    assert.ok((await f.edit("s.csv", { kind: "column-move", from: 2, to: 1, gen: s.gen })).ok);
    assert.equal((await f.edit("s.csv", { kind: "option-rename", at: 1, from: "进行中", to: "处理中", gen: s.gen })).reason, "changed");
    assert.equal((await f.bytes("s.csv")).toString(), "1,进行中,进行中\n2,x,完成\n3,y,进行中\n4,z,完成\n");
    await f.close();
  }

  // ---------- a JSONL's keys, its block of values ----------
  {
    const lines = ['{"id":1,"name":"a","tags":["x"],"big":12345678901234567890,"st":"open"}', '{"id":2,"n\\u0061me":"b","st":"done"}', "not json", '{"id":4,"nested":{"name":"inner"},"st":"open"}', ""];
    const f = await folderOf({ "k.jsonl": `${lines.join("\n")}\n`, "dup.jsonl": '{"name":1,"name":2}\n{"name":3}\n', "many.jsonl": Array.from({ length: 50 }, (_, at) => JSON.stringify({ i: at, v: "x" })).join("\n") + "\n" });
    await f.page("k.jsonl");
    let s = await f.shown("k.jsonl");
    await roundTrip(f, "k.jsonl", { kind: "key-rename", from: "name", to: "title", gen: s.gen }, ['{"id":1,"title":"a","tags":["x"],"big":12345678901234567890,"st":"open"}', '{"id":2,"title":"b","st":"done"}', "not json", '{"id":4,"nested":{"name":"inner"},"st":"open"}', "", ""].join("\n"), "a key renamed (a \\u escaped one, a nested one of the name kept, a big integer)");
    s = await f.shown("k.jsonl");
    await roundTrip(f, "k.jsonl", { kind: "key-delete", key: "st", gen: s.gen }, ['{"id":1,"name":"a","tags":["x"],"big":12345678901234567890}', '{"id":2,"n\\u0061me":"b"}', "not json", '{"id":4,"nested":{"name":"inner"}}', "", ""].join("\n"), "a key taken out");
    s = await f.shown("k.jsonl");
    await roundTrip(f, "k.jsonl", { kind: "option-rename", key: "st", from: "open", to: "开放", gen: s.gen }, ['{"id":1,"name":"a","tags":["x"],"big":12345678901234567890,"st":"开放"}', '{"id":2,"n\\u0061me":"b","st":"done"}', "not json", '{"id":4,"nested":{"name":"inner"},"st":"开放"}', "", ""].join("\n"), "a JSONL's option renamed");
    assert.equal((await f.edit("k.jsonl", { kind: "key-rename", from: "name", to: "id", gen: s.gen })).reason, "key-exists");
    await f.page("dup.jsonl");
    const d = await f.shown("dup.jsonl");
    const dupBytes = await f.bytes("dup.jsonl");
    assert.equal((await f.edit("dup.jsonl", { kind: "key-rename", from: "name", to: "n", gen: d.gen })).reason, "duplicate-key");
    assert.equal((await f.edit("dup.jsonl", { kind: "key-delete", key: "name", gen: d.gen })).reason, "duplicate-key");
    assert.ok((await f.bytes("dup.jsonl")).equals(dupBytes), "refused: nothing written");
    // 100 values in one write, one step.
    await f.page("many.jsonl");
    const m = await f.shown("many.jsonl");
    const before = await f.bytes("many.jsonl");
    const rowsOf = Array.from({ length: 50 }, (_, at) => ({ ...m.opened(at + 1), cells: [{ key: "v", words: `y${at}`, seen: "x" }, { key: "w", words: `${at}` }] }));
    const pasted = await f.paste("many.jsonl", { gen: m.gen, rows: rowsOf });
    assert.ok(pasted.ok, JSON.stringify(pasted));
    assert.equal((await f.bytes("many.jsonl")).toString(), Array.from({ length: 50 }, (_, at) => `{"i":${at},"v":"y${at}","w":${at}}`).join("\n") + "\n", "100 values written (a key put in as one typed there: a number read as one)");
    const undone = await f.step("many.jsonl", pasted.back);
    assert.ok(undone.ok && (await f.bytes("many.jsonl")).equals(before), "撤销: one step");
    await f.close();
  }
  {
    // A JSONL's table.json through a key renamed, a key taken out (the first in the reader's order too): after 撤销 as it was,
    // after 重做 as the change left it (the reader's width, alignment and order kept; never a column of the new key left
    // behind, nor a second one of the key put back).
    const f = await folderOf({ "t.jsonl": '{"id":1,"name":"a","qty":2,"st":"open"}\n{"id":2,"name":"b","qty":3,"st":"done"}\n{"id":3,"name":"c","qty":4,"st":"open"}\n' });
    const config = await f.page("t.jsonl");
    const idOfKey = (key) => config.table.columns.find((column) => column.key === key).id;
    assert.ok((await f.post("/__gallery/folder/data-table", { slug: f.idOf("t.jsonl"), column: idOfKey("name"), set: { width: 180, align: "right" } })).ok);
    assert.ok((await f.post("/__gallery/folder/data-table", { slug: f.idOf("t.jsonl"), order: ["st", "id", "name", "qty"].map(idOfKey) })).ok);
    for (const op of [{ kind: "key-rename", from: "name", to: "title" }, { kind: "key-delete", key: "name" }, { kind: "key-delete", key: "st" }]) {
      const label = JSON.stringify(op);
      const s = await f.shown("t.jsonl");
      const before = await f.stored("t.jsonl");
      const bytes = await f.bytes("t.jsonl");
      const done = await f.edit("t.jsonl", { ...op, gen: s.gen });
      assert.ok(done.ok, `${label}: ${JSON.stringify(done)}`);
      const after = await f.stored("t.jsonl");
      if (op.kind === "key-rename") assert.deepEqual(after.columns.filter((column) => column.match.key === "title").map((column) => [column.id, column.width]), [[idOfKey("name"), 180]], "the key's column renamed, none new");
      const undone = await f.step("t.jsonl", done.back);
      assert.ok(undone.ok && (await f.bytes("t.jsonl")).equals(bytes), `${label}, 撤销`);
      sameTable(await f.stored("t.jsonl"), before, `${label}, 撤销: table.json as it was`);
      const redone = await f.step("t.jsonl", undone.back);
      assert.ok(redone.ok, `${label}, 重做`);
      sameTable(await f.stored("t.jsonl"), after, `${label}, 重做: table.json as the change left it`);
      const again = await f.step("t.jsonl", redone.back);
      assert.ok(again.ok, `${label}, 撤销 again`);
      sameTable(await f.stored("t.jsonl"), before, `${label}, 撤销 again: table.json as it was`);
    }
    const reopened = await f.page("t.jsonl");
    assert.deepEqual(reopened.table.columns.filter((column) => column.key === "name").map((column) => [column.id, column.width, column.align]), [[idOfKey("name"), 180, "right"]], "a page opened after: the key's one column, its settings");
    await f.close();
  }

  // ---------- refusals: a row of odd quotes, a file being appended to, the last column, a file too large, undo too large ----------
  {
    const f = await folderOf({ "odd.csv": 'a,b\n1,x"y\n2,z\n', "one.csv": "a\n1\n2\n", "log.csv": "a,b\n1,2\n" });
    await f.page("odd.csv");
    let s = await f.shown("odd.csv");
    assert.equal((await f.edit("odd.csv", { kind: "column-insert", at: 1, name: "n", gen: s.gen, hh: s.hh })).reason, "quoted");
    await f.page("one.csv");
    s = await f.shown("one.csv");
    assert.equal((await f.edit("one.csv", { kind: "column-delete", at: 0, gen: s.gen, hh: s.hh })).reason, "last-column");
    await f.page("log.csv");
    s = await f.shown("log.csv");
    await fs.appendFile(f.file("log.csv"), "3,4\n");
    const held = await f.edit("log.csv", { kind: "column-insert", at: 1, name: "n", gen: s.gen, hh: s.hh });
    assert.equal(held.reason, "held", JSON.stringify(held));
    assert.equal((await f.bytes("log.csv")).toString(), "a,b\n1,2\n3,4\n", "being appended to: nothing written");
    await f.close();
  }
  {
    // A data docs of its own: a cap of 1 KB, a journal of 32 MB.
    const f = await folderOf({ "big.csv": `a,b\n${"1,2\n".repeat(400)}` });
    const store = f.runtime.store();
    const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, write: storeWriter(store), logger: quiet, limits: { rewrite: 1024 } });
    const id = store.list().find((doc) => doc.path === "big.csv").id;
    const first = await docs.rows(id, { from: 0, count: 10 });
    assert.equal((await docs.edit(id, { op: { kind: "column-insert", at: 1, name: "n", gen: first.gen, hh: first.hh } })).reason, "file-large");
    docs.close();
    await f.close();
  }
  {
    // What 撤销 would keep past 32 MB: refused, the file as it was.
    const wide = "w".repeat(70);
    const f = await folderOf({ "wide.csv": `a,b\n${`1,${wide}\n`.repeat(500_000)}` });
    const store = f.runtime.store();
    const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, write: storeWriter(store), logger: quiet });
    const id = store.list().find((doc) => doc.path === "wide.csv").id;
    const first = await docs.rows(id, { from: 0, count: 10 });
    const size = (await fs.stat(f.file("wide.csv"))).size;
    assert.equal((await docs.edit(id, { op: { kind: "column-delete", at: 1, gen: first.gen, hh: first.hh } })).reason, "undo-large");
    assert.equal((await fs.stat(f.file("wide.csv"))).size, size);
    docs.close();
    await f.close();
  }

  // ---------- another program's write in the middle of a whole-file rewrite ----------
  // ("walk": the other program's write, its time put back, right after the rewrite read the rows it works its changes out
  // from, before it copies them: the changes of a row it replaced never written over its bytes.)
  for (const how of ["append", "rewrite", "touch", "walk"]) {
    const f = await folderOf({ "r.csv": `a,b\n${Array.from({ length: 30000 }, (_, at) => `${at},v${at}`).join("\n")}\n` });
    const target = f.file("r.csv");
    await fs.utimes(target, 1700000000, 1700000000); // whole seconds: put back exactly
    const store = f.runtime.store();
    const inner = storeWriter(store);
    let struck = false;
    const strike = async () => {
      if (struck) return;
      struck = true;
      if (how === "append") return fs.appendFile(target, "99999,late\n");
      const text = await fs.readFile(target, "utf8");
      await fs.writeFile(target, how === "walk" ? text.replace("100,v100\n", "100,X100\n") : text.replace("15000,v15000", "15000,X15000"));
      if (how !== "rewrite") await fs.utimes(target, 1700000000, 1700000000);
    };
    // The handle the rewrite's walk reads the rows through: struck after its first read ("walk").
    const watched = (handle) => new Proxy(handle, { get: (own, key) => (key === "read" ? async (...args) => {
      const read = await own.read(...args);
      if (how === "walk") await strike();
      return read;
    } : typeof own[key] === "function" ? own[key].bind(own) : own[key]) });
    const write = (docId, plan, options) => (plan.kind !== "rewrite" ? inner(docId, plan, options) : inner(docId, { ...plan, edit: async (io) => plan.edit({ ...io, handle: watched(io.handle), put: async (bytes) => {
      if (how !== "walk") await strike();
      return io.put(bytes);
    } }) }, options));
    const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, write, logger: quiet });
    const id = store.list().find((doc) => doc.path === "r.csv").id;
    const first = await docs.rows(id, { from: 0, count: 10 });
    const answer = await docs.edit(id, { op: { kind: "column-insert", at: 1, name: "n", gen: first.gen, hh: first.hh } });
    const now = await fs.readFile(target, "utf8");
    if (how === "append") {
      assert.equal(answer.reason, "held", `${how}: ${JSON.stringify(answer)}`);
      assert.ok(now.endsWith("99999,late\n") && now.startsWith("a,b\n0,v0\n"), "appended: its line kept, nothing written");
    } else {
      assert.ok(answer.ok, `${how}: ${JSON.stringify(answer)}`);
      assert.ok(now.includes(how === "walk" ? "\n100,,X100\n" : "15000,,X15000\n"), `${how}: the other program's cell kept, the column put in round it`);
      assert.ok(now.startsWith("a,n,b\n0,,v0\n"));
    }
    docs.close();
    await f.close();
  }

  // Every refusal has its words on the page.
  for (const reason of ["file-large", "undo-large", "duplicate-key", "key-exists", "merge", "last-column", "empty-last"]) {
    assert.ok(EDIT_REFUSALS.includes(reason));
    assert.notEqual(refusedSaid(reason), refusedSaid("no such reason"), `${reason} said`);
  }
  // Table.json's patch: put back the columns' fields it moved, never the reader's choice made since.
  {
    const stored = { version: 1, rev: 3, header: true, columns: [{ id: "c1", match: { name: "a", nth: 0, at: 0 }, type: "text", detected: true }, { id: "c2", match: { name: "b", nth: 0, at: 1 }, type: "number", detected: false, width: 120 }] };
    const after = restructureTable(stored, { kind: "column-delete", at: 0 }, { format: "csv", header: ["b"] });
    const patch = tablePatch(stored, after);
    const later = { ...after, columns: after.columns.map((column) => (column.id === "c2" ? { ...column, align: "right" } : column)) };
    const back = applyTablePatch(later, patch.before);
    assert.deepEqual(back.columns.map((column) => column.id), ["c1", "c2"], "the column taken out put back at its place");
    assert.equal(back.columns[1].align, "right", "a choice made since kept");
    assert.deepEqual(back.columns[1].match, { name: "b", nth: 0, at: 1 });
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  throw error;
}

// ---------- the page's side: what a change of a CSV's columns names, and when (U8's review, 2026-12-14) ----------
// structure.mjs and writer.mjs as they are, in a document of jsdom's, the rest of the page a stand-in. A change names the
// file as the reader saw it as it was made (its generation, its header's hash: carried on only through this page's own writes
// of the header), never as the page knows it once its turn comes (an undo's answer before it, another program's header read
// anew: the server refuses it then). The undoing or redoing of a change of the columns (a rewrite of the file) shows the bar
// and holds the next change of the columns as a change does; one waiting behind another write, not taken yet, holds it too.
{
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { pretendToBeVisual: true });
  const NAMES = ["window", "document", "Node", "Element", "HTMLElement", "fetch"];
  const saved = Object.fromEntries(NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, Node: dom.window.Node, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement });
  try {
    const { createStructure } = await import("../../src/editor/page/data-view/structure.mjs");
    const { createWriter } = await import("../../src/editor/page/data-view/writer.mjs");
    const cols = ["订单", "城市", "金额", "备注"].map((name, at) => ({ key: String(at), name }));
    const ownHashes = new Map();
    const carried = (n, h) => {
      let at = h;
      for (let step = 0; step < 64 && ownHashes.has(`${n}|${at}`); step++) at = ownHashes.get(`${n}|${at}`);
      return at;
    };
    const notices = [];
    const make = (writer, state) => {
      const root = document.body.appendChild(document.createElement("div"));
      const chipsRow = root.appendChild(document.createElement("div"));
      const structure = createStructure({
        format: "csv", state, writer, root, chipsRow,
        allColumns: () => cols, columns: () => cols, propOf: (column) => ({ id: `p${column.key}`, key: column.key, name: column.name }),
        rowAt: () => null, openedOn: (row) => row, readRows: async () => new Map(), active: () => false, prepare: (op) => op,
        notice: (text) => notices.push(text), grid: { host: { byId: {} }, layer: document.body, write() {} },
        layout() {}, finishEditing() {}, anchors: new Map(), headOf: () => null, select() {}, selectColumn() {}, selectRow() {},
        tableColumnOf: () => null, setOrder() {}, carry: (row) => ({ h: carried(row.n, row.h) }), count: () => 300,
        headerCtx: () => ({ n: 0, h: state.hh }), openMenu() {},
      });
      return { structure, root, bar: () => root.querySelector(".dv-rewrite-words")?.textContent ?? "" };
    };

    // Named as the reader saw it: the page learns another generation and header before its turn comes.
    {
      const state = { gen: 3, hh: "h3", dialect: { header: true }, keys: [], extraKeys: [] };
      const edits = [];
      const { structure } = make({ edit: (op, opts) => edits.push({ op, ...opts }), stepping: null }, state);
      structure.deleteColumn("p2");
      structure.moveColumn("p3", 0);
      assert.equal(edits.length, 1, "the move held while the delete is on its way");
      state.gen = 4;
      state.hh = "h4";
      const sent = edits[0].prepare(edits[0].op);
      assert.deepEqual([sent.kind, sent.at, sent.gen, sent.hh], ["column-delete", 2, 3, "h3"], "金额 taken out at the place, generation and header the reader saw");
      ownHashes.set("0|h3", "h3b");
      assert.equal(edits[0].prepare(edits[0].op).hh, "h3b", "the header's hash carried on through this page's own write of it");
      ownHashes.clear();
      edits[0].then({ ok: false, reason: "changed" });
      assert.equal(structure.busy(), false, "answered: nothing on its way");
      structure.renameOption("p1", "o1", "申城"); // (no such option: nothing)
      structure.moveColumn("p3", 0);
      assert.deepEqual((({ kind, from, to, gen, hh }) => ({ kind, from, to, gen, hh }))(edits[1].prepare(edits[1].op)), { kind: "column-move", from: 3, to: 0, gen: 4, hh: "h4" }, "the next one named as the file is now");
      // 再试一次 of a card: sent again as it was named (the place the reader saw, the file then).
      edits[1].then({ ok: false, reason: "held" });
      state.gen = 5;
      state.hh = "h5";
      assert.equal(structure.resend(edits[1].op), true);
      assert.deepEqual((({ gen, hh }) => ({ gen, hh }))(edits[2].prepare(edits[2].op)), { gen: 4, hh: "h4" }, "sent again: named as when it was made");
      edits[2].then({ ok: true });
    }

    // The undoing of a column put in (a rewrite) on its way: the bar, the next change of the columns held; an undo waiting
    // behind another write (not taken yet): held too.
    {
      const state = { gen: 5, hh: "h5", dialect: { header: true }, keys: [], extraKeys: [] };
      const sent = [];
      let stepGate = Promise.resolve();
      let cellGate = Promise.resolve();
      globalThis.fetch = async (address, init) => {
        const body = JSON.parse(init.body);
        if (body.step) {
          sent.push(`step ${body.step}`);
          await stepGate;
          return { json: async () => (body.step === "s1" ? { ok: true, type: "rewrite", what: "column-insert", gen: 7, back: "s1r" } : { ok: true, type: "replace", gen: 7, n: 4, rows: [{ n: 4, h: "r4" }], back: "c1r" }) };
        }
        sent.push(body.op.kind);
        if (body.op.kind === "column-insert") return { json: async () => ({ ok: true, type: "rewrite", what: "column-insert", gen: 6, back: "s1" }) };
        if (body.op.kind === "cell") {
          await cellGate;
          return { json: async () => ({ ok: true, type: "replace", gen: 7, n: 4, rows: [{ n: 4, h: "r4b" }], back: "c1" }) };
        }
        return { json: async () => ({ ok: false, reason: "changed" }) };
      };
      let page = null;
      const writer = createWriter({ base: "", slug: "d", token: "t", onAnswer() {}, onRefused() {}, onStep: (task, on) => page?.structure.stepped(task, on) });
      page = make(writer, state);
      const { structure, root, bar } = page;
      structure.insertColumn({ name: "新列", type: "text" }, { of: "p1", side: "right" });
      await writer.settled();
      assert.deepEqual(sent, ["column-insert"]);
      assert.equal(structure.busy(), false);
      let open = null;
      stepGate = new Promise((resolve) => (open = resolve));
      writer.undo();
      assert.equal(structure.busy(), true, "the insert's undoing on its way: a rewrite of this page's");
      assert.ok(root.classList.contains("dv-rewriting") && bar().startsWith("正在撤销，改写文件"), `the bar says so (${bar()})`);
      notices.length = 0;
      structure.deleteColumn("p3");
      assert.ok(notices.some((text) => text.startsWith("正在改写文件")), `held, said (${notices.join(" / ")})`);
      open();
      await writer.settled();
      assert.equal(structure.busy(), false, "undone: nothing on its way");
      assert.ok(!root.classList.contains("dv-rewriting"), "the bar gone");
      assert.deepEqual(sent, ["column-insert", "step s1"], "no column-delete sent");
      // An undo behind a cell's write: not taken yet, the next change of the columns held.
      let release = null;
      cellGate = new Promise((resolve) => (release = resolve));
      writer.edit({ kind: "cell", n: 4, h: "r4", col: 3, words: "x" });
      writer.undo();
      notices.length = 0;
      structure.deleteColumn("p3");
      assert.ok(notices.some((text) => text.startsWith("正在撤销")), `held while an undo waits, said (${notices.join(" / ")})`);
      assert.equal(structure.busy(), false, "a cell's undo: no bar");
      release();
      await writer.settled();
      assert.deepEqual(sent, ["column-insert", "step s1", "cell", "step c1"], "the cell written and undone, nothing else");
      cases += 2;
    }
  } finally {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
}

console.log("Checked a data file's structure changed by Gallery: rows put in above and below (several, a JSONL's), a row's copy (a record of two lines, the last row), rows taken out at several places (the last row's line ending before it), rows moved up, down and after the last (a last row of no line ending), each 撤销 and 重做 byte for byte; a row put in above them refused, one of rows alike after another program took one out refused (taken out alone or with another), a journal's step on a file changed since; the row index after 601 rows taken out and 500 put in as one built anew; a CSV's column put in, taken out, moved (quotes, CRLF, a BOM, a record of two lines, short rows, a TSV, GBK, UTF-16, no header), table.json moved with it and put back; a CSV of no header's column change from another tab's generation, after another program's column, with none said, refused; an option renamed (spaces, quotes, merged after asking); a JSONL's key renamed (\\u escapes, nested, big integers), taken out, an option renamed, duplicate keys and a key taken refused, table.json through each (the reader's width, alignment, order) as it was after 撤销 and as the change left it after 重做; 100 values of a JSONL as one step; refusals: odd quotes, the last column, a file being appended to, past 256 MB, 撤销 past 32 MB; another program's append, rewrite, and rewrite with its time put back in the middle of a rewrite (as it copies, and right after it read the rows it works its changes out from) never lost; the page's side: a change of a CSV's columns named as the reader saw the file (sent again too), its header's hash carried through the page's own writes, the undoing of one shown and holding the next, an undo waiting holding it too.");
