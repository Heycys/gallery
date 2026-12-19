import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newFileId, newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { GONE_MOST, TABLE_BYTES, applySetting, carriedTable, currentColumns, followHeader, mergeTables, normalizeTable, reconcileTable, renamedInPlace, shownTable, tableText } from "../../src/server/folder-table.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";

// What Gallery keeps of a data file's columns (src/server/folder-table.mjs: documents/<file id>/table.json; docs/folders.md
// "Kinds of a column"). Without a server: columns matched again by a header's name (and which of that name), a place, a key;
// another program's column put in, renamed, moved; 第一行是表头 turned on and off; the reader's choices never guessed over;
// a header's column no longer named kept while it holds a choice (GONE_MOST of them); Gallery's own rename followed by place
// and back; every check of a page's change (fields dropped, values refused, a formula's fields refused, the whole past 1 MB);
// two records' tables merged; a CSV's settings carried into a JSONL and back. Through a folder's runtime: the kinds guessed as
// a file is opened (the demo CSV and JSONL), the route (token, 400, 404, the other pages told), another program's write
// matched (a column put in, renamed and back, moved), an append guessing nothing again, a write anew guessing again only
// what Gallery guessed, 第一行是表头 off and on, a header renamed by Gallery with 撤销 and 重做, and 转换为 › there and back.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-table-")));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const CSV = { format: "csv", header: true };
const named = (names, width) => currentColumns({ format: "csv", header: true, names, width: width ?? names.length });
const guessing = (kinds) => (now) => structuredClone(kinds[now.match.name ?? now.key ?? `@${now.at}`] ?? { type: "text" });
const live = (table) => table.columns.filter((column) => !column.gone);
const byName = (table) => Object.fromEntries(live(table).map((column) => [column.match.name ?? column.match.key ?? `@${column.match.at}`, column]));
const set = (table, column, change, facts) => {
  const made = applySetting(table, { column, set: change }, { ...CSV, known: named(live(table).map((each) => each.match.name)), ...facts });
  assert.ok(made.table, `${JSON.stringify(change)}: ${made.refused}`);
  return made.table;
};
const refusedBy = (table, body, facts = {}) => applySetting(table, body, { ...CSV, known: named(live(table).map((each) => each.match.name)), ...facts }).refused;

// ---------- matching ----------
const STATUS = { type: "select", options: [{ id: "o1", name: "已付款", color: "gray" }, { id: "o2", name: "待发货", color: "orange" }] };
const kinds = { 名称: { type: "text" }, 数量: { type: "number" }, 状态: STATUS, 城市: { type: "select", options: [{ id: "o1", name: "上海", color: "gray" }, { id: "o2", name: "北京", color: "orange" }] }, 件数: { type: "number" } };
let table = reconcileTable(null, { ...CSV, current: named(["名称", "数量", "状态"]), guess: guessing(kinds) });
assert.deepEqual(table.columns.map((column) => [column.id, column.match, column.type, column.detected]), [
  ["c1", { name: "名称", nth: 0, at: 0 }, "text", true], ["c2", { name: "数量", nth: 0, at: 1 }, "number", true], ["c3", { name: "状态", nth: 0, at: 2 }, "select", true],
], "each column guessed, matched by its name and its place");
assert.equal(table.header, true);
table = set(table, "c2", { numberFormat: { format: "thousands", decimals: 0 } });
table = set(table, "c1", { width: 200 });
table = set(table, "c3", { options: [{ id: "o1", name: "已付款", color: "green" }, { id: "o2", name: "待发货", color: "red" }] });
assert.deepEqual([table.columns[0].detected, table.columns[1].detected, table.columns[2].detected], [true, false, false], "a width keeps a guess Gallery's, a format or options the reader's");
// Another program puts a column in the middle, the file written anew (again): the reader's kept by their names, the guessed guessed again, the new one guessed.
const moreKinds = { ...kinds, 名称: { type: "url" }, 数量: { type: "text" }, 状态: { type: "text" } };
table = reconcileTable(table, { ...CSV, current: named(["名称", "城市", "数量", "状态"]), guess: guessing(moreKinds), again: true });
let found = byName(table);
assert.deepEqual([found.名称.id, found.名称.type, found.名称.width, found.名称.match.at], ["c1", "url", 200, 0], "a guessed one guessed again, its width kept");
assert.deepEqual([found.数量.id, found.数量.type, found.数量.numberFormat, found.数量.match.at], ["c2", "number", { format: "thousands", decimals: 0 }, 2], "the reader's kept, by its name at its new place");
assert.deepEqual([found.状态.type, found.状态.options.map((option) => option.color)], ["select", ["green", "red"]], "the reader's options never guessed over");
assert.deepEqual([found.城市.id, found.城市.type, found.城市.detected], ["c4", "select", true], "the new one guessed");
// Opened again with no write (not again): nothing guessed.
const same = reconcileTable(table, { ...CSV, current: named(["名称", "城市", "数量", "状态"]), guess: guessing({}), again: false });
assert.deepEqual(same, table, "opened as it was: nothing changes");
// Renamed by another program: a new column; the old kept gone while it holds the reader's choice; named back, found again.
table = reconcileTable(table, { ...CSV, current: named(["名称", "城市", "件数", "状态"]), guess: guessing(kinds), again: true });
found = byName(table);
assert.deepEqual([found.件数.id, found.件数.type, found.件数.detected, found.件数.numberFormat], ["c5", "number", true, undefined], "renamed: a new column, guessed");
assert.deepEqual(table.columns.filter((column) => column.gone).map((column) => [column.id, column.match.name]), [["c2", "数量"]], "数量 kept, gone");
assert.equal(shownTable(table).columns.some((column) => column.id === "c2"), false, "a gone one is not shown");
table = reconcileTable(table, { ...CSV, current: named(["名称", "城市", "数量", "状态"]), guess: guessing(kinds), again: true });
found = byName(table);
assert.deepEqual([found.数量.id, found.数量.numberFormat, found.数量.gone, Boolean(found.件数)], ["c2", { format: "thousands", decimals: 0 }, undefined, false], "named back: its settings found again, the guessed 件数 dropped");
// Moved: the settings follow the names.
table = reconcileTable(table, { ...CSV, current: named(["状态", "数量", "城市", "名称"]), guess: guessing({}), again: false });
assert.deepEqual(live(table).map((column) => [column.id, column.match.at]).sort(), [["c1", 3], ["c2", 1], ["c3", 0], ["c4", 2]], "moved: each by its name");
assert.deepEqual(shownTable(table).columns.find((column) => column.at === 0).options.map((option) => option.color), ["green", "red"]);
// Two of a name: which of that name.
let twice = reconcileTable(null, { ...CSV, current: named(["a", "b", "a"]), guess: guessing({}) });
twice = set(twice, "c3", { type: "number" });
twice = reconcileTable(twice, { ...CSV, current: named(["a", "a", "b"]), guess: guessing({}), again: true });
assert.deepEqual(live(twice).map((column) => [column.id, column.match.nth, column.match.at, column.type]), [["c1", 0, 0, "text"], ["c2", 0, 2, "text"], ["c3", 1, 1, "number"]], "the second a stays the second a");
// A header's column gone with nothing of the reader's: dropped. GONE_MOST kept of those holding a choice, the last gone.
let many = reconcileTable(null, { ...CSV, current: named(Array.from({ length: 250 }, (_, at) => `g${at}`)), guess: guessing({}) });
for (let at = 0; at < 250; at++) many.columns[at].width = 100;
many.columns.push({ id: "c999", match: { name: "plain", nth: 0, at: 250 }, type: "text", detected: true });
many = reconcileTable(many, { ...CSV, current: named(["x"]), guess: guessing({}), again: true });
assert.equal(many.columns.filter((column) => column.gone).length, GONE_MOST, "200 gone kept");
assert.equal(many.columns.some((column) => column.id === "c999"), false, "nothing of the reader's: dropped");
assert.equal(many.columns.filter((column) => column.gone)[0].match.name, "g50", "the first gone dropped first");
// 第一行是表头 turned off and on: each column keeps its settings by its place; then by its name again.
let toggled = reconcileTable(table, { format: "csv", header: false, current: currentColumns({ format: "csv", header: false, width: 4 }), guess: guessing({}), again: true });
assert.equal(toggled.header, false);
assert.deepEqual(live(toggled).map((column) => [column.id, column.match]).sort(), [["c1", { at: 3 }], ["c2", { at: 1 }], ["c3", { at: 0 }], ["c4", { at: 2 }]], "off: by place");
assert.deepEqual([byName(toggled)["@1"].numberFormat, byName(toggled)["@0"].options.length], [{ format: "thousands", decimals: 0 }, 2], "their settings with them");
toggled = set(toggled, "c1", { name: "备注" }, { header: false, known: currentColumns({ format: "csv", header: false, width: 4 }) });
toggled = reconcileTable(toggled, { ...CSV, current: named(["状态", "数量", "城市", "名称"]), guess: guessing({}), again: true });
assert.deepEqual(live(toggled).map((column) => [column.id, column.match.name]).sort(), [["c1", "名称"], ["c2", "数量"], ["c3", "状态"], ["c4", "城市"]], "on again: by its name");
// A gone column through 第一行是表头 off and on: never a second column at a place; found again by its name.
let lost = reconcileTable(null, { ...CSV, current: named(["甲", "乙"]), guess: guessing({}) });
lost = set(lost, "c2", { width: 90 });
lost = reconcileTable(lost, { ...CSV, current: named(["甲", "丙"]), guess: guessing({}), again: true });
lost = reconcileTable(lost, { format: "csv", header: false, current: currentColumns({ format: "csv", header: false, width: 2 }), guess: guessing({}), again: true });
assert.deepEqual([shownTable(lost).columns.map((column) => column.at), lost.columns.filter((column) => column.gone).map((column) => column.match.name)], [[0, 1], ["乙"]], "off: a column a place, the gone one kept apart");
lost = reconcileTable(lost, { ...CSV, current: named(["甲", "丙"]), guess: guessing({}), again: true });
lost = reconcileTable(lost, { ...CSV, current: named(["甲", "乙"]), guess: guessing({}), again: true });
assert.deepEqual([byName(lost).乙.id, byName(lost).乙.width, lost.columns.length], ["c2", 90, 2], "on, then 乙 named again: found");
// No header: by place, a place past the rows read kept; a JSONL: by key, a key the first rows lack kept.
let plain = reconcileTable(null, { format: "csv", header: false, current: currentColumns({ format: "csv", header: false, width: 3 }), guess: guessing({ "@2": { type: "number" } }) });
plain = reconcileTable(plain, { format: "csv", header: false, current: currentColumns({ format: "csv", header: false, width: 2 }), guess: guessing({}), again: true });
assert.deepEqual(plain.columns.map((column) => [column.match.at, column.type]), [[0, "text"], [1, "text"], [2, "number"]], "a place no row reaches now: kept");
let keyed = reconcileTable(null, { format: "jsonl", current: currentColumns({ format: "jsonl", keys: ["ts", "level", "user"] }), guess: guessing({ level: STATUS }) });
keyed = reconcileTable(keyed, { format: "jsonl", current: currentColumns({ format: "jsonl", keys: ["level", "ts"] }), guess: guessing({}), again: true });
assert.deepEqual(keyed.columns.map((column) => [column.match.key, column.type, Boolean(column.gone)]), [["ts", "text", false], ["level", "text", false], ["user", "text", false]], "a JSONL's keys: none gone (the first rows need not hold every key); a guessed one guessed again");

// ---------- Gallery's own header written: by place ----------
let renamed = followHeader(table, ["状态", "数量", "城市", "名称"], ["阶段", "数量", "城市", "名称"]);
assert.deepEqual([byName(renamed).阶段.id, byName(renamed).阶段.options.length, Boolean(byName(renamed).状态)], ["c3", 2, false], "renamed by Gallery: its settings under the new name");
renamed = reconcileTable(renamed, { ...CSV, current: named(["阶段", "数量", "城市", "名称"]), guess: guessing({}) });
assert.equal(renamed.columns.length, 4, "nothing new, nothing gone");
const undone = followHeader(renamed, ["阶段", "数量", "城市", "名称"], ["状态", "数量", "城市", "名称"]);
assert.deepEqual(undone.columns, table.columns.map((column) => (column.gone ? column : column)), "撤销: as it was");
const redone = followHeader(undone, ["状态", "数量", "城市", "名称"], ["阶段", "数量", "城市", "名称"]);
assert.equal(byName(redone).阶段.id, "c3", "重做: again");
const clash = followHeader(table, ["状态", "数量", "城市", "名称"], ["状态", "数量", "城市", "数量"]);
assert.deepEqual(live(clash).filter((column) => column.match.name === "数量").map((column) => [column.id, column.match.nth]).sort((a, b) => a[1] - b[1]), [["c2", 0], ["c1", 1]], "renamed onto another's name: the second of it");
assert.equal(followHeader(table, ["a", "b"], ["a", "b", "c"]), null, "another count: matched by names");
// The reader's raw lines (B4): a name renamed in place followed by its place, the rest by their names.
const placesOf = (before, after) => {
  const places = renamedInPlace(before, after);
  return places ? [...places].sort((a, b) => a - b) : null;
};
assert.deepEqual(placesOf(["名", "数"], ["名称", "数"]), [0, 1], "renamed in place: its place and the one not changed");
assert.equal(placesOf(["名", "数"], ["数", "名"]), null, "put in another order: by names");
assert.equal(placesOf(["名", "数", "备注"], ["名", "备注", "新"]), null, "one taken out, another put in: by names");
assert.deepEqual(placesOf(["p", "q", "r"], ["z", "r", "q"]), [0], "renamed besides two swapped: the renamed one alone");
assert.deepEqual(placesOf(["a", "a"], ["b", "a"]), [0, 1], "one of two of a name renamed: the other keeps its place");
assert.deepEqual(placesOf([" a", "b"], ["a ", "c"]), [0, 1], "names as the header reads them (trimmed)");
assert.equal(placesOf(["a", "b"], ["a", "b"]), null, "none renamed");
assert.equal(placesOf(["a", "b"], ["a", "b", "c"]), null, "another count");
const [four, swapped] = [["状态", "数量", "城市", "名称"], ["阶段", "名称", "城市", "数量"]];
const placed = followHeader(table, four, swapped, renamedInPlace(four, swapped));
assert.deepEqual([byName(placed).阶段.id, byName(placed).数量.id, byName(placed).名称.id], [byName(table).状态.id, byName(table).数量.id, byName(table).名称.id], "the place renamed alone moved; the two swapped found by their names");

// ---------- a page's change, checked ----------
const base = reconcileTable(null, { ...CSV, current: named(["a", "b"]), guess: guessing({ b: STATUS }) });
const dropped = applySetting(base, { column: "c1", set: { width: 120, foo: 1, id: "c9", match: { name: "x" }, detected: true } }, { ...CSV, known: named(["a", "b"]) }).table.columns[0];
assert.deepEqual([dropped.id, dropped.match.name, dropped.width, dropped.detected, "foo" in dropped], ["c1", "a", 120, true, false], "fields of no meaning dropped; id, match and detected the server's");
const refusals = [
  [{ column: "c1", set: { type: "money" } }, "type"],
  [{ column: "c1", set: { type: "formula" } }, "formula"],
  [{ column: "c1", set: { formula: "prop('a')" } }, "formula"],
  [{ column: "c1", set: { virtual: true } }, "formula"],
  [{ column: "c1", set: { after: "c2" } }, "formula"],
  [{ column: "c1", set: { align: "top" } }, "align"],
  [{ column: "c1", set: { width: 39 } }, "width"],
  [{ column: "c1", set: { width: 2001 } }, "width"],
  [{ column: "c1", set: { width: 120.5 } }, "width"],
  [{ column: "c1", set: { hidden: "yes" } }, "hidden"],
  [{ column: "c1", set: { dateForm: "DD/MM/YYYY" } }, "dateForm"],
  [{ column: "c1", set: { numberFormat: { format: "eur" } } }, "numberFormat"],
  [{ column: "c1", set: { numberFormat: { decimals: 7 } } }, "numberFormat"],
  [{ column: "c1", set: { numberFormat: { format: "number", style: "x" } } }, "numberFormat"],
  [{ column: "c1", set: { name: "x" } }, "name"],
  [{ column: "c2", set: { options: [{ name: "x", color: "teal" }] } }, "options"],
  [{ column: "c2", set: { options: [{ name: "x" }, { name: "x" }] } }, "options"],
  [{ column: "c2", set: { options: [{ name: "x".repeat(201) }] } }, "options"],
  [{ column: "c2", set: { options: [{ name: "a\nb" }] } }, "options"],
  [{ column: "c2", set: { options: Array.from({ length: 201 }, (_, at) => ({ name: `o${at}` })) } }, "options"],
  [{ column: "c2", set: { options: [{ id: "o1", name: "改名" }] } }, "option-rename"],
  [{ column: "c9", set: { width: 100 } }, "column"],
  [{ column: { name: "nope" }, set: { width: 100 } }, "column"],
  [{ column: "c1", set: "wide" }, "body"],
  [{ view: { frozen: 3 } }, "frozen"],
  [{ view: { frozen: -1 } }, "frozen"],
  [{ view: { showCalc: 1 } }, "showCalc"],
  [{ view: { clickEdit: "no" } }, "clickEdit"],
  [{ view: { calc: { c1: "median" } } }, "calc"],
  [{ view: { calc: { c9: "sum" } } }, "calc"],
  [{ order: ["c2", "c1"] }, "order"],
  [{}, "body"],
  [null, "body"],
];
for (const [body, detail] of refusals) assert.equal(refusedBy(base, body), detail, JSON.stringify(body));
assert.equal(refusedBy(keyed, { column: "c2", set: { type: "number" } }, { format: "jsonl", known: currentColumns({ format: "jsonl", keys: ["ts", "level", "user"] }) }), undefined, "a JSONL's column takes a kind");
const valued = reconcileTable(null, { format: "jsonl", current: currentColumns({ format: "jsonl", keys: ["order"] }), guess: guessing({ order: { type: "value" } }) });
assert.equal(refusedBy(valued, { column: "c1", set: { type: "text" } }, { format: "jsonl", known: [] }), "value", "a value's kind is fixed");
assert.equal(refusedBy(keyed, { order: ["c2", "c2"] }, { format: "jsonl", known: [] }), "order", "an id twice");
assert.deepEqual(applySetting(keyed, { order: ["c3", "c1", "c2"] }, { format: "jsonl", known: [] }).table.order, ["c3", "c1", "c2"], "a JSONL's order");
const viewed = applySetting(base, { view: { frozen: 1, showCalc: true, calc: { c1: "count", c2: "none" }, clickEdit: true, other: 1 } }, { ...CSV, known: named(["a", "b"]) }).table.view;
assert.deepEqual(viewed, { frozen: 1, showCalc: true, calc: { c1: "count" }, clickEdit: true }, "the view's fields alone; none taken off");
// A column named by its match (one the table has none of yet: a column past the header a page shows): made.
const past = applySetting(base, { column: { at: 2 }, set: { width: 90 } }, { ...CSV, known: named(["a", "b"], 3) }).table;
assert.deepEqual(past.columns.at(-1), { id: "c3", match: { at: 2 }, type: "text", detected: true, width: 90 });
// Options: new ones given ids, colors kept by id, a reader's choice.
const opted = applySetting(base, { column: "c2", set: { options: [{ id: "o2", name: "待发货" }, { name: "已取消", color: "red" }, { id: "o1", name: "已付款", color: "blue" }] } }, { ...CSV, known: named(["a", "b"]) }).table.columns[1];
assert.deepEqual([opted.options, opted.detected], [[{ id: "o2", name: "待发货", color: "orange" }, { id: "o3", name: "已取消", color: "red" }, { id: "o1", name: "已付款", color: "blue" }], false]);
// The whole past 1 MB: refused, nothing changed.
let big = reconcileTable(null, { ...CSV, current: named(Array.from({ length: 40 }, (_, at) => `col${at}`)), guess: guessing({}) });
let refusedAt = -1;
for (let at = 0; at < 40; at++) {
  const made = applySetting(big, { column: `c${at + 1}`, set: { type: "select", options: Array.from({ length: 200 }, (_, n) => ({ name: `${"长".repeat(190)}${n}` })) } }, { ...CSV, known: named(big.columns.map((column) => column.match.name)) });
  if (made.refused) {
    refusedAt = at;
    assert.equal(made.refused, "large");
    break;
  }
  big = made.table;
}
assert.ok(refusedAt > 0 && Buffer.byteLength(tableText(big)) <= TABLE_BYTES, `refused past 1 MB (at column ${refusedAt})`);
// What table.json holds read back: a column of no id or no match left out, a field of no meaning dropped.
const read = normalizeTable({ rev: 3, columns: [{ id: "c1", match: { name: "a" }, type: "number", junk: 1 }, { match: { at: 1 } }, { id: "c1", match: { at: 2 } }, { id: "bad id!", match: { at: 3 } }, { id: "c2", match: {} }] });
assert.deepEqual(read, { version: 1, rev: 3, columns: [{ id: "c1", match: { name: "a", nth: 0 }, type: "number", detected: true }] });

// ---------- two records' tables merged ----------
const into = { version: 1, rev: 2, columns: [{ id: "c1", match: { key: "a" }, type: "number", detected: false }], view: { frozen: 1 } };
const from = { version: 1, rev: 5, columns: [{ id: "c1", match: { key: "b" }, type: "date", dateForm: "YYYY-MM-DD", detected: false }, { id: "c2", match: { key: "a" }, type: "text", detected: false }], view: { frozen: 0, showCalc: true } };
const merged = mergeTables(into, from);
assert.deepEqual(merged.columns.map((column) => [column.id, column.match.key, column.type]), [["c1", "a", "number"], ["c2", "b", "date"]], "into's kept; from's b added under another id");
assert.deepEqual([merged.view, merged.rev], [{ frozen: 1, showCalc: true }, 6]);
assert.equal(mergeTables([], from), null);
{
  const data = path.join(temporary, "merge-data");
  const states = createDocumentStates({ data });
  const [a, b] = [newFileId(), newFileId()];
  await write(states.for(a).table, tableText(from));
  await write(states.for(b).table, tableText(into));
  const answer = await states.merge(a, b);
  assert.equal(answer.merged, 1, "table.json merged by its kind");
  assert.deepEqual(JSON.parse(await fs.readFile(states.for(b).table, "utf8")).columns.map((column) => column.match.key), ["a", "b"]);
}

// ---------- carried by 转换为 › ----------
const sourceCsv = reconcileTable(null, { ...CSV, current: named(["名称", "数量", "数量", ""]), guess: guessing({ 数量: { type: "number" } }) });
let carried = set(sourceCsv, "c3", { type: "select", options: [{ name: "x" }] });
carried = set(carried, "c1", { width: 150 });
carried = set(carried, "c4", { numberFormat: { format: "percent" } });
const intoJsonl = carriedTable(carried, { from: "csv", to: "jsonl", keys: ["名称", "数量", "数量 2", "列 4"] });
assert.deepEqual(intoJsonl.columns.map((column) => [column.id, column.match.key, column.type, column.detected, column.width]), [
  ["c1", "名称", undefined, true, 150], ["c2", "数量", undefined, true, undefined], ["c3", "数量 2", "select", false, undefined], ["c4", "列 4", "text", false, undefined],
], "by the keys the conversion gave: a second of a name, a column of no name; what Gallery guessed guessed again in the new file");
assert.deepEqual(intoJsonl.columns[3].numberFormat, { format: "percent" });
assert.equal(carriedTable(carried, { from: "csv", to: "jsonl", keys: ["别的", "数量"] }).columns.some((column) => column.match.key === "别的"), false, "a key that is not the header's name there: not carried");
const backCsv = carriedTable(intoJsonl, { from: "jsonl", to: "csv", header: ["名称", "数量", "数量 2", "列 4"] });
assert.deepEqual(backCsv.columns.map((column) => [column.id, column.match]), [["c1", { name: "名称", nth: 0, at: 0 }], ["c2", { name: "数量", nth: 0, at: 1 }], ["c3", { name: "数量 2", nth: 0, at: 2 }], ["c4", { name: "列 4", nth: 0, at: 3 }]]);
assert.equal(backCsv.header, true);

// ---------- through a folder's runtime ----------
const TOKEN = "f".repeat(32);
const root = path.join(temporary, "folder");
const people = "姓名,城市,状态,金额\n张三,上海,已付款,12\n李四,北京,待发货,7\n王五,上海,已付款,30\n赵六,北京,已完成,5\n钱七,上海,待发货,8\n孙八,北京,已付款,9\n";
await write(path.join(root, "people.csv"), people);
await fs.copyFile(new URL("../fixtures/data-types/orders.csv", import.meta.url), path.join(root, "orders.csv"));
await fs.copyFile(new URL("../fixtures/data-types/service-log.jsonl", import.meta.url), path.join(root, "log.jsonl"));
const quiet = { warn() {}, info() {} };
const states = createDocumentStates();
const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry(), states, logger: quiet, convertRun: (type, payload) => convertInWorker(payload) });
const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "folder-state"), watch: false, token: TOKEN, logger: quiet, lifecycle });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.keepAliveTimeout = 60000;
const origin = `http://127.0.0.1:${server.address().port}`;
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const get = (route) => fetch(`${origin}${route}`).then(async (response) => ({ status: response.status, body: response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text() }));
const post = (route, body, headers = {}) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN, ...headers }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const versions = new Map();
const knew = (slug, answer) => {
  if (answer?.version) versions.set(slug, answer.version);
  return answer;
};
const configOf = async (slug) => {
  const html = (await get(`/generated/${slug}.html`)).body;
  const config = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
  versions.set(slug, config.version);
  return config;
};
const rows = (doc) => get(`/__gallery/folder/rows?doc=${doc}&from=0&count=50`).then((answer) => knew(doc, answer.body));
const edit = (slug, op) => post("/__gallery/folder/data-edit", { slug, op: { ...op, version: versions.get(slug) } }).then((answer) => knew(slug, answer.body));
const step = (slug, id) => post("/__gallery/folder/data-edit", { slug, step: id }).then((answer) => knew(slug, answer.body));
// table.json as it settles (a page's opening writes it after its answer): the same text read twice 60 ms apart.
const stored = async (slug) => {
  let text = null;
  for (const end = Date.now() + 5000; Date.now() < end;) {
    await new Promise((resolve) => setTimeout(resolve, 60));
    const now = await fs.readFile(states.for(slug).table, "utf8").catch(() => null);
    if (now !== null && now === text) return JSON.parse(now);
    text = now;
  }
  throw new Error(`table.json of ${slug} never settled`);
};
// A page's columns by name: a CSV's header names their places.
const kindsOf = (config, names = config.first.header) => Object.fromEntries(config.table.columns.map((column) => [config.format === "csv" ? names[column.at] ?? `@${column.at}` : column.key, column.type]));
const columnOf = (config, name) => config.table.columns.find((column) => (config.format === "csv" ? config.first.header[column.at] === name : column.key === name));
function stream(slug) {
  const heard = [];
  const controller = new AbortController();
  const done = fetch(`${origin}/__gallery/events?slug=${slug}`, { signal: controller.signal }).then(async (response) => {
    const decoder = new TextDecoder();
    for await (const chunk of response.body) for (const line of decoder.decode(chunk).split("\n")) if (line.startsWith("data: ")) heard.push(line.slice(6));
  }).catch(() => {});
  return { heard, close: () => { controller.abort(); return done; } };
}
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) if (await test()) return true;
  return false;
};

try {
  // The demo files as they open: their kinds guessed, kept in table.json by the file's id, the page told them.
  const orders = idOf("orders.csv");
  const ordersPage = await configOf(orders);
  assert.deepEqual(kindsOf(ordersPage), { 订单号: "text", 日期: "date", 客户: "text", 城市: "text", 商品: "text", 数量: "number", 单价: "number", 金额: "number", 备注: "text" }, "订单.csv");
  assert.equal((await stored(orders)).header, true, "kept in table.json");
  const log = idOf("log.jsonl");
  const logPage = await configOf(log);
  assert.deepEqual(kindsOf(logPage), { ts: "text", level: "select", msg: "text", order: "value", city: "text", trace_id: "text", ms: "number", request_id: "text", user: "text" }, "服务日志.jsonl");
  assert.deepEqual(columnOf(logPage, "level").options.map((option) => [option.name, option.color]), [["warn", "orange"], ["info", "blue"], ["error", "red"], ["debug", "gray"]], "level: four names in the order they come, colored as they read");
  const ordered = await post("/__gallery/folder/data-table", { slug: log, order: [columnOf(logPage, "level").id, columnOf(logPage, "ts").id] });
  assert.deepEqual([ordered.status, ordered.body.table.order.length], [200, 2], "a JSONL's order");

  // The route: the token's, 404 for no data file, 400 with what is not fine; a change written, its other pages told.
  const person = idOf("people.csv");
  let page = await configOf(person);
  assert.deepEqual(kindsOf(page), { 姓名: "text", 城市: "select", 状态: "select", 金额: "number" });
  const noToken = await fetch(`${origin}/__gallery/folder/data-table`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ slug: person, view: { frozen: 1 } }) });
  assert.equal(noToken.status, 403, "no token: refused");
  assert.equal((await post("/__gallery/folder/data-table", { slug: idOf("nothing.csv") ?? "f".repeat(26), view: { frozen: 1 } })).status, 404);
  const bad = await post("/__gallery/folder/data-table", { slug: person, column: columnOf(page, "金额").id, set: { width: 10 } });
  assert.deepEqual([bad.status, bad.body.ok, bad.body.reason, bad.body.detail], [400, false, "bad", "width"]);
  const heard = stream(person);
  await until(() => heard.heard.length > 0);
  const priced = await post("/__gallery/folder/data-table", { slug: person, column: { name: "金额" }, set: { numberFormat: { format: "cny", decimals: 2 } } });
  assert.equal(priced.status, 200, JSON.stringify(priced.body));
  const colored = await post("/__gallery/folder/data-table", { slug: person, column: columnOf(page, "状态").id, set: { options: columnOf(page, "状态").options.map((option) => ({ ...option, color: "blue" })) } });
  assert.equal(colored.status, 200);
  const widened = await post("/__gallery/folder/data-table", { slug: person, column: columnOf(page, "姓名").id, set: { width: 180, junk: true } });
  assert.equal(widened.status, 200);
  assert.ok(await until(() => heard.heard.some((line) => line.startsWith("table ") && JSON.parse(line.slice(6)).columns.some((column) => column.width === 180))), "the other pages told");
  await heard.close();
  const kept = await stored(person);
  assert.deepEqual(kept.columns.map((column) => [column.match.name, column.detected]), [["姓名", true], ["城市", true], ["状态", false], ["金额", false]]);
  assert.equal("junk" in kept.columns[0], false);
  const fingerprintBefore = await fs.readFile(path.join(root, "people.csv"), "utf8");
  assert.equal(fingerprintBefore, people, "the file never written by a setting");

  // Appended: nothing guessed again (its new names would make 城市 words).
  const keptText = JSON.stringify(await stored(person));
  await fs.appendFile(path.join(root, "people.csv"), "周九,广州,已付款,3\n吴十,深圳,已付款,4\n郑一,成都,待发货,2\n王二,重庆,已付款,6\n");
  assert.equal(await runtime.noticed(["people.csv"]).then(() => "ok"), "ok");
  await rows(person);
  assert.equal(JSON.stringify(await stored(person)), keptText, "appended: table.json as it was");
  assert.equal(kindsOf(await configOf(person)).城市, "select");

  // Written anew by another program: a column put in the middle, 城市 now of many names: the guessed guessed again, the reader's kept by their names, the new one guessed.
  await write(path.join(root, "people.csv"), "姓名,日期,城市,状态,金额\n张三,2026-01-02,上海,已付款,12\n李四,2026-01-03,广州,待发货,7\n王五,2026-01-04,深圳,x,30\n赵六,2026-01-05,成都,y,5\n钱七,2026-01-06,重庆,z,8\n孙八,2026-01-07,天津,w,9\n");
  await runtime.noticed(["people.csv"]);
  page = await configOf(person);
  assert.deepEqual(kindsOf(page), { 姓名: "text", 日期: "date", 城市: "text", 状态: "select", 金额: "number" }, "城市 guessed again, 日期 new");
  assert.deepEqual([columnOf(page, "金额").numberFormat, columnOf(page, "状态").options.every((option) => option.color === "blue"), columnOf(page, "姓名").width], [{ format: "cny", decimals: 2 }, true, 180], "the reader's kept, by their names");
  // Renamed by another program, then back.
  await write(path.join(root, "people.csv"), (await fs.readFile(path.join(root, "people.csv"), "utf8")).replace("金额", "价格"));
  await runtime.noticed(["people.csv"]);
  page = await configOf(person);
  assert.deepEqual([kindsOf(page).价格, columnOf(page, "价格").numberFormat, columnOf(page, "价格").detected], ["number", undefined, true], "renamed outside: a new column, guessed");
  await write(path.join(root, "people.csv"), (await fs.readFile(path.join(root, "people.csv"), "utf8")).replace("价格", "金额"));
  await runtime.noticed(["people.csv"]);
  page = await configOf(person);
  assert.deepEqual(columnOf(page, "金额").numberFormat, { format: "cny", decimals: 2 }, "named back: found again");
  // Moved: by name.
  await write(path.join(root, "people.csv"), "金额,姓名,日期,城市,状态\n12,张三,2026-01-02,上海,已付款\n7,李四,2026-01-03,广州,待发货\n");
  await runtime.noticed(["people.csv"]);
  page = await configOf(person);
  assert.deepEqual([columnOf(page, "金额").at, columnOf(page, "金额").numberFormat, columnOf(page, "姓名").width], [0, { format: "cny", decimals: 2 }, 180], "moved: by its name");

  // 第一行是表头 off: by place, the reader's with them; on again (detected): by name.
  const off = await post("/__gallery/folder/table-dialect", { slug: person, dialect: { header: false } });
  assert.equal(off.status, 200);
  assert.deepEqual([off.body.table.columns.find((column) => column.at === 0).numberFormat, off.body.table.header], [{ format: "cny", decimals: 2 }, false], "off: the answer says the table, by place");
  assert.equal((await stored(person)).columns.find((column) => column.match.at === 0 && column.numberFormat).match.name, undefined);
  const on = await post("/__gallery/folder/table-dialect", { slug: person, dialect: null });
  assert.equal(on.body.dialect.header, true);
  page = await configOf(person);
  assert.deepEqual([columnOf(page, "金额").numberFormat, columnOf(page, "姓名").width], [{ format: "cny", decimals: 2 }, 180], "on: by name again");

  // A header renamed by Gallery (n 0), 撤销, 重做: the settings follow it each time.
  let read = await rows(person);
  const statusAt = read.header.indexOf("状态");
  const statusId = columnOf(page, "状态").id;
  const renamedNow = await edit(person, { kind: "cell", n: 0, h: read.hh, col: statusAt, words: "阶段" });
  assert.ok(renamedNow.ok, JSON.stringify(renamedNow));
  const after = (await stored(person)).columns.find((column) => column.id === statusId);
  assert.deepEqual([after.match.name, after.type, after.options.every((option) => option.color === "blue")], ["阶段", "select", true], "renamed: its settings under 阶段");
  const back = await step(person, renamedNow.back);
  assert.ok(back.ok, JSON.stringify(back));
  assert.equal((await stored(person)).columns.find((column) => column.id === statusId).match.name, "状态", "撤销: under 状态 again");
  const forth = await step(person, back.back);
  assert.ok(forth.ok);
  assert.equal((await stored(person)).columns.find((column) => column.id === statusId).match.name, "阶段", "重做: 阶段");
  assert.equal(columnOf(await configOf(person), "阶段").options.length, 3, "its page shows 阶段 with the reader's three options");
  // A column named after the last (新建列 of a CSV with a header; a file not appended to, so written at once): a column of its own, the others as they were.
  const ordersRead = await rows(orders);
  const added = await edit(orders, { kind: "column", h: ordersRead.hh, words: "状态" });
  assert.ok(added.ok, JSON.stringify(added));
  const ordersKept = await stored(orders);
  assert.deepEqual([ordersKept.columns.find((column) => column.match.name === "状态")?.type, ordersKept.columns.find((column) => column.match.name === "日期")?.type], ["text", "date"], "a column named after the last: a column of its own");

  // 转换为 ›: a CSV into a JSONL and back, the reader's choices with it.
  const intoLines = await post("/__gallery/folder/convert", { slug: person, to: "jsonl" });
  assert.equal(intoLines.status, 200, JSON.stringify(intoLines.body));
  const lines = idOf("people.jsonl");
  const linesPage = await configOf(lines);
  assert.deepEqual([columnOf(linesPage, "金额").type, columnOf(linesPage, "金额").numberFormat, columnOf(linesPage, "金额").id], ["number", { format: "cny", decimals: 2 }, (await stored(lines)).columns.find((column) => column.match.key === "金额").id], "the JSONL's 金额 the reader's");
  assert.deepEqual([columnOf(linesPage, "阶段").type, columnOf(linesPage, "阶段").options.every((option) => option.color === "blue"), columnOf(linesPage, "姓名").width], ["select", true, 180]);
  const intoTable = await post("/__gallery/folder/convert", { slug: lines, to: "csv" });
  const confirmed = intoTable.body.ask ? await post("/__gallery/folder/convert", { slug: lines, to: "csv", confirm: intoTable.body.version }) : intoTable;
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  const again = idOf("people.csv");
  const againPage = await configOf(again);
  assert.deepEqual([columnOf(againPage, "金额").type, columnOf(againPage, "金额").numberFormat, columnOf(againPage, "阶段").type, columnOf(againPage, "姓名").width], ["number", { format: "cny", decimals: 2 }, "select", 180], "back into a CSV: still the reader's");
} finally {
  server.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked a data file's columns kept (table.json): matched by a header's name and which of it, a place, a key; another program's column put in, renamed and back, moved; 第一行是表头 off and on; the reader's choices never guessed over; gone ones kept while they hold a choice; Gallery's rename, 撤销 and 重做 followed; every check of a page's change; merged; carried by 转换为 › and back; through the runtime the demo files guessed, the route, an append guessing nothing, a write anew guessing again.");
