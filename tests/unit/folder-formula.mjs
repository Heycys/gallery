import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createDataDocs } from "../../src/server/folder-data.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { TABLE_BYTES, applySetting, applyTablePatch, carriedTable, createFolderTables, currentColumns, followHeader, mergeTables, normalizeTable, reconcileTable, restructureTable, shownTable, tablePatch } from "../../src/server/folder-table.mjs";
import { formulaPlan, formulaWords } from "../../src/shared/grid/file-formula.mjs";
import { compile } from "../../src/shared/grid/formula.mjs";
import { FORMULA_MOST, loopOf, ownId, ownKey, refsOf, withOwn } from "../../src/shared/grid/own-columns.mjs";
import { fileFilter, fileColumn, fileSortKey } from "../../src/shared/grid/query.mjs";
import { storeWriter } from "./fixtures/data-writes.mjs";

// A data file's formula columns, Gallery's own (U9 of the table plan; docs/folders.md "A formula column"): kept in table.json
// alone (src/server/folder-table.mjs: { create }, { column, set }, { remove }; virtual, formula, after), never in the file;
// each made, renamed, moved, its formula's length and loops refused, a formula's fields refused for a column of the file, its
// columns named by their ids (another program's write moving them, Gallery's header renamed, 转换为 › there and back, a
// record's tables merged: the ids kept, the formula right); a column it names gone from the file kept (it comes back with its
// id) and the formula's result an error meanwhile; worked out row by row as the core's formula language reads the row's
// cells (src/shared/grid/file-formula.mjs; binary fractions' leftovers off: 3 × 19.9 − 59.7 reads 0), each formula parsed
// once; and through a folder's data docs (src/server/folder-data.mjs, folder-calc.mjs) a sort, a filter and the calculation
// row by one, a formula changed counted anew, the file not a byte different, a column it reads taken out of the file: empty.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-formula-")));
const quiet = { warn() {}, info() {}, error() {} };
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CSV = { format: "csv", header: true };
const named = (names) => currentColumns({ format: "csv", header: true, names, width: names.length });
const KINDS = { 订单: "text", 数量: "number", 单价: "number", 金额: "number", 城市: "select" };
const guess = (now) => ({ type: KINDS[now.match.name ?? now.key] ?? "text", ...(KINDS[now.match.name ?? now.key] === "select" ? { options: [{ id: "o1", name: "上海", color: "gray" }] } : {}) });
const factsOf = (names) => ({ ...CSV, known: named(names) });
const made = (table, body, facts) => {
  const out = applySetting(table, body, facts);
  assert.ok(out.table, `${JSON.stringify(body)}: ${out.refused}`);
  return out.table;
};
const live = (table) => table.columns.filter((column) => !column.gone);

// ---------- the key, the ids named, loops, where each stands ----------
{
  assert.equal(ownId(ownKey("c7")), "c7");
  assert.equal(ownId(3), null, "a CSV's place is no formula's key");
  assert.equal(ownId("金额"), null, "nor a JSONL's key");
  assert.deepEqual(refsOf("{c2} * {c3} - {c2} + {  c4 }"), ["c2", "c3", "c4"], "each id once, in order");
  assert.equal(loopOf([{ id: "a", virtual: true, formula: "{b}" }, { id: "b", virtual: true, formula: "{c} + 1" }, { id: "c", virtual: true, formula: "{a}" }]), "a", "a round of three");
  assert.equal(loopOf([{ id: "a", virtual: true, formula: "{b}" }, { id: "b", virtual: true, formula: "{c1}" }]), null, "a chain is no loop");
  const keyOf = (column) => `c${column.key + 1}`;
  const placed = withOwn([{ key: 0 }, { key: 1 }, { key: 2 }], { columns: [
    { id: "a", virtual: true, name: "A", after: "c1" }, { id: "b", virtual: true, name: "B", after: "" }, { id: "d", virtual: true, name: "D" },
    { id: "e", virtual: true, name: "E", after: "a" }, { id: "g", virtual: true, name: "G", after: "c9" }, { id: "h", virtual: true, name: "H", gone: true },
  ] }, keyOf);
  assert.deepEqual(placed.map((column) => column.own ?? column.key), ["b", 0, "a", "e", 1, 2, "d", "g"], "after a column, the first, past the last, after another formula, after a column not there: past the last");
  assert.equal(placed.find((column) => column.own === "a").key, ownKey("a"));
  const plain = [{ key: 0 }];
  assert.equal(withOwn(plain, { columns: [] }, keyOf), plain, "none: the file's columns as they are");
}

// ---------- table.json: made, changed, refused ----------
const NAMES = ["订单", "数量", "单价", "金额"];
const base = reconcileTable(null, { ...CSV, current: named(NAMES), guess });
const facts = factsOf(NAMES);
assert.deepEqual(base.columns.map((column) => [column.id, column.type]), [["c1", "text"], ["c2", "number"], ["c3", "number"], ["c4", "number"]]);
let table = made(base, { create: { id: "f1", name: "核对", formula: "{c2} * {c3} - {c4}", foo: 1, match: { at: 0 } } }, facts);
const own = table.columns.find((column) => column.id === "f1");
assert.deepEqual(own, { id: "f1", virtual: true, type: "formula", formula: "{c2} * {c3} - {c4}", name: "核对" }, "made: Gallery's own, nothing of the file's, fields of no meaning dropped");
assert.equal(table.rev, 1);
assert.deepEqual(shownTable(table).columns.at(-1), own, "shown as it is (no place, no key)");
assert.equal(made(table, { create: { id: "f1", name: "核对 2", formula: "" } }, facts).columns.at(-1).id, "c5", "an id taken: the server's");
table = made(table, { column: "f1", set: { name: " 核对 ", after: "c4", numberFormat: { format: "number", decimals: 2 }, align: "right", width: 120, hidden: false, options: [{ name: "x" }], dateForm: "YYYY/M/D" } }, facts);
assert.deepEqual(table.columns.find((column) => column.id === "f1"), { id: "f1", virtual: true, type: "formula", formula: "{c2} * {c3} - {c4}", name: "核对", after: "c4", numberFormat: { format: "number", decimals: 2 }, align: "right", width: 120 }, "renamed, placed, formatted; a status's options and a date's form dropped");
assert.equal(made(table, { column: "f1", set: { after: null } }, facts).columns.find((column) => column.id === "f1").after, undefined, "null: past the last");
assert.equal(made(table, { column: "f1", set: { after: "" } }, facts).columns.find((column) => column.id === "f1").after, "", "the first");
const refusals = [
  [{ create: { name: "x", formula: "1+".repeat(FORMULA_MOST / 2) + "1" } }, "formula", "past 2,000 characters"],
  [{ create: { name: "x", formula: "1".repeat(FORMULA_MOST) } }, null, "2,000 characters at most"],
  [{ column: "f1", set: { formula: "x".repeat(FORMULA_MOST + 1) } }, "formula", "a change past 2,000 characters"],
  [{ create: { id: "f2", name: "x", formula: "{f2} + 1" } }, "cycle", "a formula naming itself"],
  [{ column: "f1", set: { formula: "{f9}" } }, null, "a formula naming a column not there: kept (its result an error)"],
  [{ create: { name: "", formula: "" } }, "name", "no name"],
  [{ create: { name: "a\nb", formula: "" } }, "name", "a name of two lines"],
  [{ create: { name: "x".repeat(201), formula: "" } }, "name", "a name past 200"],
  [{ create: { name: "x" } }, "formula", "no formula"],
  [{ create: { name: "x", formula: "", after: "c9" } }, "after", "after a column not there"],
  [{ create: "x" }, "body", "a body that is no object"],
  [{ column: "f1", set: { after: "f1" } }, "after", "after itself"],
  [{ column: "f1", set: { type: "text" } }, "type", "a formula column made another kind"],
  [{ column: "f1", set: { type: "formula" } }, null, "its own kind: nothing"],
  [{ column: "f1", set: { width: 20 } }, "width", "its width checked as any column's"],
  [{ column: "f1", set: { numberFormat: { format: "eur" } } }, "numberFormat", "its format checked as any number's"],
  [{ column: "c2", set: { formula: "{c3}" } }, "formula", "a column of the file given a formula"],
  [{ column: "c2", set: { type: "formula" } }, "formula", "a column of the file made 公式"],
  [{ column: "c2", set: { virtual: true } }, "formula", "a column of the file made Gallery's own"],
  [{ remove: "c2" }, "column", "a column of the file taken away this way"],
  [{ remove: "f9" }, "column", "no such column"],
];
for (const [body, refused, what] of refusals) assert.equal(applySetting(table, body, facts).refused ?? null, refused, what);
// A loop of two: the second's formula closing it refused; a loop of where they stand too.
const two = made(table, { create: { id: "f2", name: "二", formula: "{f1} * 2", after: "f1" } }, facts);
assert.equal(applySetting(two, { column: "f1", set: { formula: "{f2} + 1" } }, facts).refused, "cycle", "公式互相引用成环");
assert.equal(applySetting(two, { column: "f1", set: { after: "f2" } }, facts).refused, "after", "standing after one another round");
assert.equal(applySetting(table, { create: { name: "x", formula: "x".repeat(TABLE_BYTES) } }, facts).refused, "formula");
// Taken away: those after it stand where it stood; its calculation with it.
const counted = made(two, { view: { calc: { f1: "sum", f2: "max" } } }, facts);
assert.equal(applySetting(two, { view: { calc: { f1: "earliest" } } }, facts).refused, "calc", "a formula's foot: the kinds of a number");
const removed = made(counted, { remove: "f1" }, facts);
assert.deepEqual([removed.columns.map((column) => column.id), removed.columns.find((column) => column.id === "f2").after, removed.view.calc], [["c1", "c2", "c3", "c4", "f2"], "c4", { f2: "max" }], "f2 after c4 now, f1's sum gone");
assert.deepEqual(normalizeTable(JSON.parse(JSON.stringify(two))).columns.slice(-2), two.columns.slice(-2), "read back as written");
assert.deepEqual(normalizeTable({ version: 1, columns: [{ id: "z", virtual: true, formula: 7, after: null, width: 100, match: { at: 0 } }] }).columns, [{ id: "z", virtual: true, type: "formula", formula: "", width: 100 }], "a table.json written by hand: what does not read dropped");

// ---------- its columns named by their ids ----------
{
  const plan = (of) => formulaPlan(shownTable(of).columns, (column) => column.at);
  const rowOf = (cells) => (at) => cells[at];
  assert.equal(plan(table).value("f1", rowOf(["A1", "3", "19.9", "59.7"])) < 1e-9, true);
  assert.equal(formulaWords(plan(table).value("f1", rowOf(["A1", "3", "19.9", "59.7"]))), "0", "binary fractions' leftovers off: 0");
  // Another program puts a column in front: each column found by its name at its new place, the formula right.
  const moved = reconcileTable(table, { ...CSV, current: named(["城市", ...NAMES]), guess });
  assert.deepEqual(live(moved).filter((column) => !column.virtual).map((column) => [column.id, column.match.at]), [["c1", 1], ["c2", 2], ["c3", 3], ["c4", 4], ["c5", 0]]);
  assert.equal(formulaWords(plan(moved).value("f1", rowOf(["上海", "A1", "2", "5", "9"]))), "1", "{数量} × {单价} − {金额} at their new places");
  // Gallery renames 数量's header: its id stays, the formula with it.
  const renamed = followHeader(table, NAMES, ["订单", "件数", "单价", "金额"]);
  assert.deepEqual([renamed.columns[1].id, renamed.columns[1].match.name, renamed.columns.find((column) => column.id === "f1").formula], ["c2", "件数", "{c2} * {c3} - {c4}"]);
  assert.equal(formulaWords(plan(renamed).value("f1", rowOf(["A1", "4", "2.5", "10"]))), "0", "the formula right after the header's rename");
  // Another program takes 数量 out: kept (gone) while a formula names it, its result an error meanwhile; back with its id.
  const without = reconcileTable(table, { ...CSV, current: named(["订单", "单价", "金额"]), guess });
  assert.deepEqual(without.columns.filter((column) => column.gone).map((column) => [column.id, column.match.name]), [["c2", "数量"]], "kept while a formula names it");
  assert.ok(!shownTable(without).columns.some((column) => column.id === "c2"), "not shown");
  const broken = plan(without).value("f1", rowOf(["A1", "19.9", "59.7"]));
  assert.ok(broken?.error, "its result an error (the cell's #错误)");
  assert.equal(formulaWords(broken), "", "read by the server as empty");
  const back = reconcileTable(without, { ...CSV, current: named(NAMES), guess });
  assert.deepEqual([live(back).find((column) => column.match?.name === "数量").id, formulaWords(plan(back).value("f1", rowOf(["A1", "2", "3", "6"])))], ["c2", "0"], "back with its id: right again");
  const unnamed = reconcileTable(base, { ...CSV, current: named(["订单", "单价", "金额"]), guess });
  assert.ok(!unnamed.columns.some((column) => column.id === "c2"), "a column no formula names and holding no choice: dropped as before");
  // 转换为 › JSONL and back: the formula columns as they are, the ids kept.
  const jsonl = carriedTable(table, { from: "csv", to: "jsonl", keys: NAMES });
  assert.deepEqual(jsonl.columns.map((column) => [column.id, column.match?.key ?? column.formula]), [["c1", "订单"], ["c2", "数量"], ["c3", "单价"], ["c4", "金额"], ["f1", "{c2} * {c3} - {c4}"]]);
  const keyPlan = formulaPlan(shownTable(jsonl).columns, (column) => column.key);
  assert.equal(formulaWords(keyPlan.value("f1", (key) => ({ 订单: "A1", 数量: "3", 单价: "19.9", 金额: "59.7" })[key])), "0", "worked out by the JSONL's keys");
  const again = carriedTable(jsonl, { from: "jsonl", to: "csv", header: NAMES });
  assert.deepEqual(again.columns.find((column) => column.id === "f1"), table.columns.find((column) => column.id === "f1"), "and back");
  // A record's tables merged: a formula column of theirs where its id is free; none where it is taken.
  const theirs = made(base, { create: { id: "g1", name: "另一个", formula: "{c3} + 1" } }, facts);
  assert.deepEqual(mergeTables(table, theirs).columns.filter((column) => column.virtual).map((column) => column.id), ["f1", "g1"]);
  assert.deepEqual(mergeTables(table, made(base, { create: { id: "f1", name: "撞了", formula: "1" } }, facts)).columns.filter((column) => column.virtual).map((column) => column.name), ["核对"]);
  // Each formula parsed once as its plan is made: every row reads that parse (./formula.mjs compile's).
  const once = plan(two);
  assert.deepEqual([...once.parsed.keys()], ["f1", "f2"]);
  for (let at = 0; at < 2000; at++) once.value("f2", rowOf(["A", String(at), "2", "1"]));
  assert.equal(once.parsed.get("f1"), compile("{c2} * {c3} - {c4}"), "f1 parsed once, that parse used for every row");
  assert.equal(formulaWords(once.value("f2", rowOf(["A", "3", "2", "1"]))), "10", "a formula naming another: its result read");
  // A formula column's results read as a sort, a filter and the calculation row read them: numbers by value.
  const ready = fileColumn({ type: "formula" });
  assert.deepEqual(["10", "9", "-1.5", "", "是", "abc"].map((words) => fileSortKey(words, ready)), [10, 9, -1.5, null, "是", "abc"]);
  assert.equal(fileFilter("10", { op: "gt", value: "9" }, ready), true, "gt by value: 10 > 9");
  assert.equal(fileFilter("abc", { op: "gt", value: "9" }, ready), false, "words and a number: not compared");
  assert.equal(fileFilter("b", { op: "gt", value: "a" }, ready), true, "words by words");
  assert.equal(fileFilter("0", { op: "is", value: "0" }, ready), true);
  assert.equal(fileFilter("", { op: "empty", value: "" }, ready), true, "an error is empty");
}

// ---------- through a folder's data docs: a sort, a filter, the calculation row ----------
let cases = 0;
async function folderOf(files) {
  const at = path.join(temporary, `case-${++cases}`);
  const root = path.join(at, "folder");
  await fs.mkdir(root, { recursive: true });
  for (const [name, data] of Object.entries(files)) await fs.writeFile(path.join(root, name), data);
  const runtime = createFolderRuntime({ id: `fp-fo${String(cases).padStart(4, "0")}`, root, state: path.join(at, "state"), watch: false, token: "f".repeat(32), logger: quiet });
  await runtime.ready;
  const store = runtime.store();
  await fs.mkdir(path.join(at, "tables"), { recursive: true });
  const tables = createFolderTables({ fileOf: (docId) => path.join(at, "tables", `${docId}.json`), write: (file, text) => fs.writeFile(file, text), logger: quiet });
  const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, tables, write: storeWriter(store), logger: quiet });
  const id = (name) => store.list().find((doc) => doc.path === name)?.id;
  // Rows as the page asks for them, until the query is done.
  const rows = async (docId, view) => {
    let answer = await docs.rows(docId, { from: 0, count: 500, view });
    for (const end = Date.now() + 30000; answer.pending && Date.now() < end;) {
      await later(20);
      answer = await docs.rows(docId, { from: 0, count: 500, view });
    }
    return answer;
  };
  const calc = async (docId, wanted, view = null) => {
    let answer = await docs.calc(docId, { view, calc: wanted, go: true });
    for (const end = Date.now() + 30000; answer.pending && !answer.needs && Date.now() < end;) {
      await later(20);
      answer = await docs.calc(docId, { view, calc: wanted, go: true });
    }
    return answer;
  };
  const close = async () => {
    docs.close();
    await runtime.close();
  };
  return { docs, id, rows, calc, file: (name) => path.join(root, name), tableFile: (docId) => path.join(at, "tables", `${docId}.json`), close };
}

const ORDERS = [["A1", "3", "19.9", "59.7"], ["A2", "2", "5", "10"], ["A3", "10", "0.1", "1"], ["A4", "1", "99.99", "99.99"], ["A5", "7", "3", "20"], ["A6", "", "4", "1"]];
const ordersCsv = `订单,数量,单价,金额\r\n${ORDERS.map((row) => row.join(",")).join("\r\n")}\r\n`;
{
  const f = await folderOf({ "订单.csv": ordersCsv });
  const doc = f.id("订单.csv");
  const page = await f.docs.opened(doc);
  assert.deepEqual(page.table.columns.map((column) => [column.id, column.type]), [["c1", "text"], ["c2", "number"], ["c3", "number"], ["c4", "number"]]);
  const before = await fs.readFile(f.file("订单.csv"));
  const created = await f.docs.setTable(doc, { create: { id: "f1", name: "核对", formula: "{c2} * {c3} - {c4}" } });
  assert.equal(created.ok, true);
  assert.deepEqual(created.table.columns.at(-1), { id: "f1", virtual: true, type: "formula", formula: "{c2} * {c3} - {c4}", name: "核对" });
  const kept = JSON.parse(await fs.readFile(f.tableFile(doc), "utf8"));
  assert.equal(kept.columns.at(-1).formula, "{c2} * {c3} - {c4}", "kept in table.json");
  const key = ownKey("f1");
  // Sorted by it: 0 (A1, A2, A3, A4), 1 (A5), -1 (A6: 数量 empty is 0), the file's order among the alike.
  const up = await f.rows(doc, { sort: { col: key, desc: false }, filters: [], search: "" });
  assert.deepEqual(up.rows.map((row) => row.cells[0]), ["A6", "A1", "A2", "A3", "A4", "A5"], "升序 by the results");
  const down = await f.rows(doc, { sort: { col: key, desc: true }, filters: [], search: "" });
  assert.deepEqual(down.rows.map((row) => row.cells[0]), ["A5", "A1", "A2", "A3", "A4", "A6"], "降序");
  const zero = await f.rows(doc, { sort: null, filters: [{ col: key, op: "is", value: "0" }], search: "" });
  assert.deepEqual(zero.rows.map((row) => row.cells[0]), ["A1", "A2", "A3", "A4"], "筛选 is 0 (3 × 19.9 − 59.7 reads 0)");
  const above = await f.rows(doc, { sort: null, filters: [{ col: key, op: "gt", value: "0.5" }], search: "" });
  assert.deepEqual(above.rows.map((row) => row.cells[0]), ["A5"], "gt by value");
  // The calculation row: its sum, its count, its least and most.
  const sums = await f.calc(doc, { f1: "sum", c4: "sum" });
  assert.deepEqual([sums.results.f1.value, sums.results.f1.exact ?? String(sums.results.f1.value)], [0, "0"], "核对's sum: 0");
  assert.equal((await f.calc(doc, { f1: "min" })).results.f1.value, -1);
  assert.equal((await f.calc(doc, { f1: "filled" })).results.f1.value, 6);
  const filtered = await f.calc(doc, { f1: "count" }, { sort: null, filters: [{ col: key, op: "is", value: "0" }], search: "" });
  assert.equal(filtered.results.f1.value, 4, "counted over the rows its filter leaves");
  // Its formula changed: the sort, the filter and the sum by the new one.
  await f.docs.setTable(doc, { column: "f1", set: { formula: "{c2} * {c3}" } });
  assert.equal((await f.calc(doc, { f1: "sum" })).results.f1.exact ?? String((await f.calc(doc, { f1: "sum" })).results.f1.value), "191.69", "59.7 + 10 + 1 + 99.99 + 21 + 0, counted anew");
  const byAmount = await f.rows(doc, { sort: { col: key, desc: true }, filters: [], search: "" });
  assert.deepEqual(byAmount.rows.map((row) => row.cells[0]), ["A4", "A1", "A5", "A2", "A3", "A6"], "sorted by the new formula");
  // Two formula columns, one naming the other.
  await f.docs.setTable(doc, { create: { id: "f2", name: "差", formula: "{f1} - {c4}", after: "c4" } });
  assert.equal((await f.calc(doc, { f2: "sum" })).results.f2.value, 0);
  assert.ok((await fs.readFile(f.file("订单.csv"))).equals(before), "the file not a byte different");
  // Another program takes 数量 out of the file: the formula's results errors, read as empty.
  await fs.writeFile(f.file("订单.csv"), `订单,单价,金额\r\n${ORDERS.map((row) => [row[0], row[2], row[3]].join(",")).join("\r\n")}\r\n`);
  assert.equal(await f.docs.noticed(doc), "rewritten");
  const reread = await f.docs.opened(doc);
  assert.ok(!reread.table.columns.some((column) => column.id === "c2") && reread.table.columns.some((column) => column.id === "f1"), "数量 gone, 核对 kept");
  const empty = await f.rows(doc, { sort: null, filters: [{ col: key, op: "empty", value: "" }], search: "" });
  assert.equal(empty.rows.length, 6, "every result an error: empty");
  assert.equal((await f.calc(doc, { f1: "filled" })).results.f1.value, 0);
  // Back: its id, the formula right again.
  await fs.writeFile(f.file("订单.csv"), ordersCsv);
  await f.docs.noticed(doc);
  await f.docs.opened(doc);
  assert.equal((await f.calc(doc, { f2: "sum" })).results.f2.value, 0, "数量 back with its id");
  // Taken away: table.json alone.
  const gone = await f.docs.setTable(doc, { remove: "f2" });
  assert.deepEqual(gone.table.columns.filter((column) => column.virtual).map((column) => column.id), ["f1"]);
  assert.equal((await f.docs.setTable(doc, { create: { name: "x", formula: "{f1} + {f3}", id: "f3" } })).ok, false, "a loop refused through the route too");
  await f.close();
}
{
  // A JSONL's: its keys read as their kinds, a number as written, null none.
  const lines = [{ 名: "甲", 件: 2, 价: 3.5 }, { 名: "乙", 件: 10, 价: null }, { 名: "丙", 价: 1 }, { 名: "丁", 件: 4, 价: 2.5 }];
  const f = await folderOf({ "单.jsonl": `${lines.map((line) => JSON.stringify(line)).join("\n")}\n` });
  const doc = f.id("单.jsonl");
  const page = await f.docs.opened(doc);
  const idOf = (keyName) => page.table.columns.find((column) => column.key === keyName).id;
  await f.docs.setTable(doc, { create: { id: "t", name: "合计", formula: `{${idOf("件")}} * {${idOf("价")}}` } });
  const down = await f.rows(doc, { sort: { col: ownKey("t"), desc: true }, filters: [], search: "" });
  assert.deepEqual(down.rows.map((row) => row.n), [4, 1, 2, 3], "10 (丁), 7 (甲), 0 (乙: null), 0 (丙: no 件)");
  assert.equal((await f.calc(doc, { t: "sum" })).results.t.value, 17);
  await f.close();
}
{
  // A CSV's column taken out (the page's 删除, structure.mjs): the formula columns after it stand after the one left of it
  // ("" the first), not past the last; the others as they were; its patch's before puts them back after it.
  const stored = {
    version: 1, rev: 2, header: true,
    columns: [
      { id: "c1", match: { name: "订单", nth: 0, at: 0 }, type: "text", detected: true },
      { id: "c2", match: { name: "数量", nth: 0, at: 1 }, type: "number", detected: true },
      { id: "c3", match: { name: "单价", nth: 0, at: 2 }, type: "number", detected: true },
      { id: "f1", virtual: true, type: "formula", formula: "{c2} * {c3}", name: "小计", after: "c2" },
      { id: "f2", virtual: true, type: "formula", formula: "{c3}", name: "价", after: "c3" },
      { id: "f3", virtual: true, type: "formula", formula: "1", name: "一", after: "c1" },
      { id: "f4", virtual: true, type: "formula", formula: "2", name: "二" },
    ],
  };
  const after = restructureTable(stored, { kind: "column-delete", at: 1 }, { format: "csv", header: ["订单", "单价"] });
  const own = (table, id) => table.columns.find((column) => column.id === id);
  assert.equal(own(after, "f1").after, "c1", "after 数量 taken out: after 订单");
  assert.equal(own(after, "f2").after, "c3", "after 单价: as it was");
  assert.equal(own(after, "f3").after, "c1");
  assert.equal("after" in own(after, "f4"), false, "past the last: as it was");
  const first = restructureTable(stored, { kind: "column-delete", at: 0 }, { format: "csv", header: ["数量", "单价"] });
  assert.equal(own(first, "f3").after, "", "after the first taken out: the first");
  const patch = tablePatch(stored, after);
  const back = applyTablePatch(after, patch.before);
  assert.equal(own(back, "f1").after, "c2", "the patch's before: after 数量 again");
  assert.equal(own(back, "f3").after, "c1");
}
console.log("folder-formula: ok");
