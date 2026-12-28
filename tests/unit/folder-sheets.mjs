import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";
import { STYLES, book, inl, num, row, sst, stringTable, ws } from "../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { limitsOf } from "../../src/formats/xlsx/index.mjs";
import { COLLECT_AFTER, COLLECT_WAIT, RETRIES, RETRY_AFTER, THREAD_BUDGET, createFolderSheets, createSheetBudget, rowOfShown, shownRowsOf } from "../../src/server/folder-sheets.mjs";
import { runSheet, stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// The workbooks of a folder as its pages see them (src/server/folder-sheets.mjs; docs/folders.md "Excel workbooks"), through the real
// worker pool: a workbook's catalog and a sheet's windows (its hidden rows mapped from the rows shown, its hidden columns and sheets
// never sent, its merged areas of the window's rows once read); its version (the same while its bytes are); a file changed read
// again, its pages told; a new version that does not read (written half way) leaving the old one shown, the new one taken once it
// reads; the budget (a second large sheet read in part while one is shown, the sheets no page shows let go first, a sheet shown never);
// a workbook no page has open let go; two pages of one workbook sharing its sheets; a workbook that does not open said why; one
// another program holds as it is first read (tried on while its page is open, its page told a version it was not served with); the
// budget the thread's (two folders' workbooks within one HELD_BYTES), the shared strings read within it.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-sheets-")));
const files = new Map();
const fileOf = (docId) => files.get(docId) ?? null;
const said = [];
const say = (docId, line) => said.push([docId, JSON.parse(line.replace(/^sheet /, ""))]);
const base = limitsOf({});
const MiB = 1024 * 1024;
// The time a new version is tried again after (RETRY_AFTER) made short: the rest of the clock as it is.
const timers = { set: (fn, ms) => setTimeout(fn, ms === RETRY_AFTER ? 40 : ms), clear: (timer) => clearTimeout(timer) };
const until = async (test, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (await test()) return true;
  return false;
};
const write = async (name, list) => {
  const file = path.join(temporary, name);
  await fs.writeFile(file, zipBuffer(list));
  return file;
};
// A window asked again until its sheet is read to its end.
const settled = async (sheets, docId, query) => {
  let answer;
  await until(async () => {
    answer = await sheets.rows(docId, query);
    return answer[1].sheet?.done === true;
  });
  return answer[1];
};

// ---------- the rows shown and the sheet's own ----------
{
  const hidden = new Uint32Array([2, 3, 7]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((shown) => rowOfShown(hidden, shown)), [0, 1, 4, 5, 6, 8], "the hidden rows stepped over");
  assert.equal(shownRowsOf(hidden, 10), 7);
  assert.equal(shownRowsOf(hidden, 3), 2, "a hidden row past the extent's end not counted");
  assert.equal(rowOfShown(new Uint32Array(), 5), 5);
}

// ---------- an array's cells: each with the array's formula, and none a blank where the file keeps no result ----------
{
  files.set("array", await write("array.xlsx", book({ sheets: [{ name: "一", xml: ws('<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f t="array" ref="B1:B3">A1:A3*10</f><v>20</v></c></row><row r="2"><c r="A2"><v>3</v></c><c r="B2"><v>30</v></c></row><row r="3"><c r="B3"/></row>') }] })));
  const sheets = createFolderSheets({ fileOf, say, limits: base, timers });
  await settled(sheets, "array", { sheet: 0, from: 0, to: 5 });
  const cells = [];
  for (const [r, c] of [[0, 1], [1, 1], [2, 1], [1, 0]]) cells.push((await sheets.cell("array", { sheet: 0, r, c }))[1]);
  assert.deepEqual(cells.map(({ text, state, formula }) => [text, state ?? null, formula?.type ?? null, formula?.text ?? null]), [["20", null, "array", "A1:A3*10"], ["30", null, "array", "A1:A3*10"], ["", "uncalculated", "array", "A1:A3*10"], ["3", null, null, null]]);
  sheets.close();
}

// ---------- the formulas without a result, said with a sheet's facts as it is read; a workbook calculated by hand ----------
{
  const none = ws('<row r="1"><c r="A1"><v>2</v></c></row><row r="2"><c r="B2"><f>NOW()</f></c><c r="C2"><f t="array" ref="C2:C3">A1:A2*10</f></c></row><row r="3"><c r="C3"/></row>');
  const whole = ws('<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f>A1*2</f><v>4</v></c></row>');
  files.set("none", await write("without.xlsx", book({ sheets: [{ name: "一", xml: none }, { name: "二", xml: whole }] })));
  files.set("anew", await write("anew.xlsx", book({ sheets: [{ name: "一", xml: whole }], calc: 'calcId="191029" fullCalcOnLoad="1"' })));
  files.set("hand", await write("hand.xlsx", book({ sheets: [{ name: "一", xml: whole }], calc: 'calcId="191029" calcMode="manual"' })));
  const sheets = createFolderSheets({ fileOf, say, limits: base, timers });
  const factsAt = async (docId, sheet) => (await settled(sheets, docId, { sheet, from: 0, to: 5 })).sheet;
  assert.deepEqual((await factsAt("none", 0)).uncalculated, { count: 2, first: { row: 1, col: 1 } }, "an array's formula is one");
  assert.equal((await factsAt("none", 1)).uncalculated, undefined, "a sheet with none says nothing");
  assert.deepEqual((await factsAt("anew", 0)).uncalculated, { count: 1, first: { row: 0, col: 1 } }, "a workbook to be calculated anew: every formula");
  assert.deepEqual([(await sheets.page("hand")).book.manual, (await sheets.page("none")).book.manual], [true, undefined]);
  sheets.close();
}

// ---------- a workbook: its catalog, its windows ----------
const rows = [];
for (let r = 1; r <= 300; r++) rows.push(row(r, [inl(`A${r}`, `行${r}`), num(`B${r}`, r), inl(`C${r}`, `藏${r}`), num(`D${r}`, r * 10)], r === 3 || r === 4 ? ' hidden="1"' : ""));
const first = ws(rows.join(""), { head: '<dimension ref="A1:D300"/><cols><col min="3" max="3" width="12" hidden="1" customWidth="1"/></cols>', tail: '<mergeCells count="1"><mergeCell ref="A1:B1"/><mergeCell ref="A250:B251"/></mergeCells>' });
const sheetsOf = (extra = "") => book({ sheets: [{ name: "一", xml: first }, { name: "藏", state: "hidden", xml: ws(row(1, [inl("A1", "秘密")])) }, { name: "二", xml: ws(row(1, [inl("A1", `第二张${extra}`)])) }] });
files.set("a", await write("a.xlsx", sheetsOf()));
const sheets = createFolderSheets({ fileOf, say, limits: { ...base, IDLE: 400 }, timers });
{
  sheets.joined("a", "page-1");
  const page = await sheets.page("a", { view: "page-1" });
  assert.deepEqual(page.book.sheets.map(({ name, state }) => [name, state]), [["一", "visible"], ["藏", "hidden"], ["二", "visible"]], "the catalog, the hidden sheet in it (the page shows no tab of it)");
  assert.equal(page.sheet, 0, "the file's active sheet");
  assert.equal(page.version.length, 16);
  const window = await settled(sheets, "a", { sheet: 0, from: 0, to: 9, view: "page-1" });
  assert.equal(window.sheet.rows, 298, "300 rows, two hidden");
  assert.deepEqual(window.rows.map((each) => each.r), [0, 1, 4, 5, 6, 7, 8, 9, 10, 11], "the rows shown: the hidden ones (3 and 4) stepped over");
  assert.deepEqual(window.rows[2].cells.map((cell) => [cell.c, cell.t, cell.a]), [[0, "行5", "left"], [1, "5", "right"], [3, "50", "right"]], "a hidden column's cells never sent; a number right");
  assert.deepEqual(window.merges.map((merge) => merge.area), [[0, 0, 0, 1]], "the merged areas of the window's rows alone");
  assert.deepEqual([window.merges[0].rows, window.merges[0].cell?.t], [[0, 0], "行1"], "a merged area's rows as shown, the cell it shows (its top left's)");
  assert.equal(window.sheet.frozenRows, 0, "no frozen pane");
  const later = await sheets.rows("a", { sheet: 0, from: 246, to: 250, view: "page-1" });
  assert.deepEqual(later[1].rows.map((each) => each.r), [248, 249, 250, 251, 252]);
  assert.deepEqual(later[1].merges.map((merge) => [merge.area, merge.rows]), [[[249, 0, 250, 1], [247, 248]]], "a merged area of rows further down, with its window (its rows as shown: two hidden above it)");
  const narrow = await sheets.rows("a", { sheet: 0, from: 0, to: 1, c0: 3, c1: 3 });
  assert.deepEqual(narrow[1].rows[1].cells.map((cell) => cell.c), [3], "a part of the columns");
  assert.equal((await sheets.rows("a", { sheet: 1, from: 0, to: 4 }))[0], 404, "a hidden sheet's window: none");
  assert.equal((await sheets.rows("a", { sheet: 9, from: 0, to: 4 }))[0], 404);
  const second = await settled(sheets, "a", { sheet: 2, from: 0, to: 5, view: "page-1" });
  assert.equal(second.rows[0].cells[0].t, "第二张");
  const cell = (await sheets.cell("a", { sheet: 0, r: 4, c: 1 }))[1];
  assert.deepEqual([cell.address, cell.text, cell.type, cell.value], ["B5", "5", "number", "5"], "a cell: what it shows, its value as Excel's bar writes it");
  assert.equal((await sheets.cell("a", { sheet: 0, r: 2, c: 0 }))[1].hidden, true, "a hidden row's cell");
  assert.equal((await sheets.cell("a", { sheet: 0, r: 0, c: 2 }))[1].hidden, true, "a hidden column's cell");
  const found = (await sheets.find("a", { sheet: 0, q: "行2", view: "page-1" }))[1];
  assert.ok(found.done && found.total === 111 && found.hits.every(([r]) => r !== 2 && r !== 3), `a find (行2, 行20…, 行200…: ${found.total}), the hidden rows' cells never found`);
  assert.deepEqual(found.hits.slice(0, 2), [[1, 0, 1], [19, 0, 17]], "a hit: its row and column, and its row as shown (two hidden above 行20)");
  assert.equal((await sheets.find("a", { sheet: 0, q: "藏", view: "page-1" }))[1].total, 0, "nor a hidden column's");
  assert.ok(said.some(([docId, line]) => docId === "a" && line.kind === "progress" && line.sheet.done), "how far a sheet read, said to its pages");
  assert.equal(page.window.sheet.index, 0);
}

// ---------- its version, a file changed ----------
{
  const version = sheets.version("a");
  await until(() => sheets.facts().books.find((each) => each.docId === "a")); // its hash (a job after the reads)
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(sheets.version("a"), version, "its version the same once its bytes are hashed");
  assert.equal(await sheets.noticed("a"), "same", "nothing of the file changed");
  // A time touched, the same bytes: nothing changes, nothing said.
  const touched = new Date(Date.now() + 5000);
  await fs.utimes(fileOf("a"), touched, touched);
  said.length = 0;
  assert.equal(await sheets.noticed("a"), "changed");
  await sheets.page("a", { view: "page-1" });
  assert.equal(sheets.version("a"), version, "the same bytes: the same version");
  assert.ok(!said.some(([, line]) => line.kind === "version"), "no new version said");
  // The same while a sheet is read, which breaks its read off: read again, not left in part for good.
  files.set("t", await write("t.xlsx", sheetsOf()));
  await sheets.page("t", { view: "page-t" });
  await new Promise((resolve) => setTimeout(resolve, 300)); // (its hash)
  await fs.utimes(fileOf("t"), touched, touched);
  assert.ok(await until(async () => {
    const { sheet, rows: got } = (await sheets.rows("t", { sheet: 2, from: 0, to: 4, view: "page-t" }))[1];
    return sheet?.done && !sheet.degraded && got[0]?.cells[0].t === "第二张";
  }, 4000), "a sheet whose read a touched time broke off, read again");
  // Its bytes changed: read again, its pages told, the new sheets read as asked.
  await fs.writeFile(fileOf("a"), zipBuffer(sheetsOf("（新）")));
  said.length = 0;
  await sheets.noticed("a");
  assert.ok(await until(() => said.some(([, line]) => line.kind === "version")), "a new version said");
  const changed = sheets.version("a");
  assert.notEqual(changed, version);
  assert.equal((await settled(sheets, "a", { sheet: 2, from: 0, to: 1, view: "page-1" })).rows[0].cells[0].t, "第二张（新）", "the new version's sheet");
  // Written half way (Excel saving it): the old version shown, said stale; the whole one taken once it reads.
  const whole = zipBuffer(sheetsOf("（第三版）"));
  await fs.writeFile(fileOf("a"), whole.subarray(0, Math.floor(whole.length / 2)));
  said.length = 0;
  await sheets.noticed("a");
  assert.ok(await until(() => said.some(([, line]) => line.kind === "stale")), "the half file: said stale");
  assert.equal(sheets.version("a"), changed, "the version shown the one before");
  assert.equal(sheets.stale("a"), true);
  assert.equal((await settled(sheets, "a", { sheet: 2, from: 0, to: 1, view: "page-1" })).rows[0].cells[0].t, "第二张（新）", "the old version answers meanwhile");
  await fs.writeFile(fileOf("a"), whole);
  assert.ok(await until(() => said.some(([, line]) => line.kind === "version")), "tried again: the whole file taken, said");
  assert.equal(sheets.stale("a"), false);
  assert.equal((await settled(sheets, "a", { sheet: 2, from: 0, to: 1, view: "page-1" })).rows[0].cells[0].t, "第二张（第三版）");
  // A problem that stays (an encrypted file now): tried RETRIES times, then the workbook's.
  await fs.copyFile(path.join(SAMPLES_DIR, "ole-encrypted.xlsx"), fileOf("a"));
  said.length = 0;
  await sheets.noticed("a");
  assert.ok(await until(() => said.some(([, line]) => line.kind === "problem")), "a problem that stays: said");
  assert.equal(said.find(([, line]) => line.kind === "problem")[1].problem, "encrypted");
  assert.equal((await sheets.page("a")).problem.problem, "encrypted");
  sheets.left("a", "page-1");
}

// ---------- two pages, one workbook ----------
{
  files.set("b", await write("b.xlsx", sheetsOf()));
  sheets.joined("b", "p1");
  sheets.joined("b", "p2");
  await sheets.page("b", { view: "p1" });
  await settled(sheets, "b", { sheet: 0, from: 0, to: 9, view: "p1" });
  await settled(sheets, "b", { sheet: 0, from: 100, to: 120, view: "p2" });
  const entry = sheets.facts().books.find((each) => each.docId === "b");
  assert.equal(entry.sheets.length, 1, "two pages of one sheet: one store");
  sheets.left("b", "p2");
  assert.ok(sheets.facts().books.some((each) => each.docId === "b"), "a page left, the other still has it");
  sheets.left("b", "p1");
  // No page has it: let go IDLE after its last page left (the test's IDLE: 400 ms).
  assert.ok(await until(() => !sheets.facts().books.some((each) => each.docId === "b"), 5000), "a workbook no page has open let go");
}

// ---------- a cell's look down: its vertical alignment, whether its line breaks are lines ----------
{
  // Three more cell formats: 11 top and wrapped, 12 centered (not wrapped), 13 justified across (Excel lays it out in lines).
  const xf = (alignment) => `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment ${alignment}/></xf>`;
  const styles = STYLES.replace('<cellXfs count="11">', '<cellXfs count="14">').replace("</cellXfs>", `${xf('vertical="top" wrapText="1"')}${xf('vertical="center"')}${xf('horizontal="justify"')}</cellXfs>`);
  const cells = [inl("A1", "一\n二"), inl("B1", "上\n下", 11), inl("C1", "中\n间", 12), inl("D1", "两端\n对齐", 13), num("E1", 5)];
  files.set("look", await write("look.xlsx", book({ styles, sheets: [{ name: "看", xml: ws(row(1, cells)) }] })));
  sheets.joined("look", "page-look");
  const window = await settled(sheets, "look", { sheet: 0, from: 0, to: 0, view: "page-look" });
  assert.deepEqual(window.rows[0].cells.map(({ c, v, w }) => [c, v ?? null, w ?? null]), [[0, null, null], [1, "top", 1], [2, "center", null], [3, null, 1], [4, null, null]],
    "each cell's alignment down (`v`, none the default bottom) and whether it wraps (`w`: wrapText, or justify): the page shows a cell that does not on one line, as Excel does");
  sheets.left("look", "page-look");
}

// ---------- what does not open, what is no worksheet ----------
{
  files.set("e", path.join(SAMPLES_DIR, "ole-encrypted.xlsx"));
  files.set("x", path.join(SAMPLES_DIR, "binary-workbook.xlsx"));
  files.set("t", path.join(SAMPLES_DIR, "truncated.xlsx"));
  files.set("z", path.join(SAMPLES_DIR, "empty.xlsx"));
  files.set("gone", path.join(temporary, "none.xlsx"));
  const problems = {};
  for (const docId of ["e", "x", "t", "z", "gone"]) problems[docId] = (await sheets.page(docId)).problem?.problem ?? null;
  assert.deepEqual(problems, { e: "encrypted", x: "xlsb", t: "corrupt", z: "empty", gone: "missing" }, "each said why");
  assert.equal((await sheets.rows("e", { sheet: 0 }))[1].problem.problem, "encrypted", "a window of one: its problem");
  files.set("c", path.join(SAMPLES_DIR, "chart-and-dialog-sheets.xlsx"));
  const chart = await sheets.page("c");
  assert.deepEqual(chart.book.sheets.map((each) => each.kind), ["worksheet", "chartsheet", "dialogsheet"]);
  assert.deepEqual((await sheets.rows("c", { sheet: 1 }))[1].sheet, { index: 1, kind: "chartsheet" }, "a chart sheet: its kind, no cells read");
  for (const docId of ["e", "x", "t", "z", "gone", "c"]) sheets.forget(docId);
}

// ---------- the budget ----------
let oneSheet = 0;
{
  // A workbook of two sheets of 120,000 numbers each, its sheets' bytes measured as read.
  const big = (seed) => ws(Array.from({ length: 12000 }, (_, at) => row(at + 1, Array.from({ length: 10 }, (_, col) => num(`${String.fromCharCode(65 + col)}${at + 1}`, seed + at * 10 + col)))).join(""));
  files.set("big", await write("big.xlsx", book({ sheets: [{ name: "甲", xml: big(1) }, { name: "乙", xml: big(2) }] })));
  files.set("other", await write("other.xlsx", book({ sheets: [{ name: "丙", xml: big(3) }] })));
  const measure = createFolderSheets({ fileOf, limits: base });
  await settled(measure, "big", { sheet: 0, from: 0, to: 5, view: "m" });
  const one = measure.facts().books[0].sheets[0].bytes;
  measure.close();
  assert.ok(one > 1.5 * 1024 * 1024, `a sheet of 120,000 numbers is ${one} bytes held`);
  oneSheet = one;
  // Held: one sheet and half of another. A second sheet read while the first is shown: in part, `budget` said.
  const held = Math.floor(one * 1.5);
  // A budget of its own (the workbooks of the instance above, of the thread's, kept out of it).
  const budget = createFolderSheets({ fileOf, limits: { ...base, HELD_BYTES: held, BYTES_MOST: one * 2 }, timers, budget: createSheetBudget() });
  budget.joined("big", "v1");
  budget.joined("big", "v2");
  const shown = await settled(budget, "big", { sheet: 0, from: 0, to: 5, view: "v1" });
  assert.equal(shown.sheet.degraded, null, "the first sheet read whole");
  const part = await settled(budget, "big", { sheet: 1, from: 0, to: 5, view: "v2" });
  assert.equal(part.sheet.degraded?.reason, "budget", "the second read within what is left: in part, said budget");
  assert.ok(part.sheet.rows < 12000 && part.sheet.rows > 0, `shown in part (${part.sheet.rows} rows)`);
  assert.ok(budget.held() <= held + 64 * 1024, `the bytes held (${budget.held()}) within the budget (${held})`);
  // The first page moves to the second sheet: the first is shown by none, and let go as another workbook's sheet needs the room;
  // the one shown is kept.
  await budget.rows("big", { sheet: 1, from: 0, to: 5, view: "v1" });
  budget.left("big", "v2");
  budget.joined("other", "v3");
  await settled(budget, "other", { sheet: 0, from: 0, to: 5, view: "v3" });
  const left = budget.facts().books.find((each) => each.docId === "big").sheets.map((each) => each.index);
  assert.deepEqual(left, [1], "the sheet no page shows let go, the one shown kept");
  budget.close();
}

sheets.close();

// ---------- held by another program as it is first read ----------
{
  // The pool's catalog answered "busy" while `holding` (Excel saving it: its file opened with no sharing), the rest as it is.
  files.set("held", await write("held.xlsx", sheetsOf()));
  let holding = true;
  let tries = 0;
  const run = (type, payload, options) => {
    if (type !== "book" || !holding) return runSheet(type, payload, options);
    tries += 1;
    return { done: Promise.resolve({ result: { ok: false, problem: "busy", detail: "EBUSY" } }), cancel() {} };
  };
  const told = [];
  let listening = false;
  const held = createFolderSheets({ fileOf, say: (docId, line) => told.push(JSON.parse(line.replace(/^sheet /, ""))), listening: () => listening, limits: base, timers, run, budget: createSheetBudget() });
  const page = await held.page("held", { view: "h1" });
  assert.equal(page.problem?.problem, "busy", "its page says another program holds it");
  listening = true; // its page's stream open
  assert.ok(await until(() => tries > RETRIES + 2, 5000), `tried on while its page is open, past ${RETRIES} tries (${tries})`);
  holding = false;
  assert.ok(await until(() => told.some((line) => line.kind === "version"), 5000), "read at last: its page told");
  const version = told.find((line) => line.kind === "version").version;
  assert.notEqual(version, page.version, "the version told is not the one its page (saying it did not open) was served with: it shows the workbook");
  const now = await held.page("held", { view: "h1" });
  assert.equal(now.version, version);
  assert.equal(now.book.sheets.length, 3, "its catalog");
  // No page open: tried RETRIES times, then as a page asks.
  listening = false;
  holding = true;
  tries = 0;
  const other = createFolderSheets({ fileOf, listening: () => false, limits: base, timers, run, budget: createSheetBudget() });
  assert.equal((await other.page("held")).problem?.problem, "busy");
  await until(() => tries > RETRIES + 2, 800);
  assert.equal(tries, RETRIES + 1, "no page open: tried RETRIES times after the first");
  held.close();
  other.close();
}

// ---------- the budget is the thread's: two folders' workbooks ----------
{
  // Two runtimes (two folders, or a folder and a file opened by itself) each make their own createFolderSheets: one budget for both.
  const held = Math.floor(oneSheet * 1.5);
  const limits = { ...base, HELD_BYTES: held, BYTES_MOST: oneSheet * 2 };
  const first = createFolderSheets({ fileOf, limits, timers });
  const second = createFolderSheets({ fileOf, limits, timers });
  first.joined("big", "f1");
  second.joined("other", "s1");
  const one = await settled(first, "big", { sheet: 0, from: 0, to: 5, view: "f1" });
  assert.equal(one.sheet.degraded, null, "the first folder's sheet read whole");
  const two = await settled(second, "other", { sheet: 0, from: 0, to: 5, view: "s1" });
  assert.equal(two.sheet.degraded?.reason, "budget", "the second folder's read within what is left of the thread's: in part, said budget");
  assert.ok(THREAD_BUDGET.held() <= held + 64 * 1024, `the thread holds ${THREAD_BUDGET.held()} of both, within the budget (${held})`);
  assert.equal(THREAD_BUDGET.held(), first.held() + second.held(), "the thread's: both folders'");
  // The first folder's page leaves its sheet: the other folder's workbook read again makes room by letting it go (and the first
  // folder's workbook no page has open), its sheet read whole now.
  first.left("big", "f1");
  second.forget("other");
  second.joined("other", "s2");
  const whole = await settled(second, "other", { sheet: 0, from: 0, to: 5, view: "s2" });
  assert.deepEqual(first.facts().books.flatMap((each) => each.sheets), [], "the first folder's sheet no page shows let go for the other's");
  assert.equal(whole.sheet.degraded, null, "the other folder's sheet read whole in the room made");
  first.close();
  second.close();
  assert.equal(THREAD_BUDGET.held(), 0, "closed: nothing held");
}

// ---------- the shared strings read within the budget ----------
{
  // Two workbooks whose shared strings (2.6 MiB each, 26,000 of 97 characters) each fit the budget (4 MiB), together do not.
  const strings = Array.from({ length: 26_000 }, (_, at) => `${String(at).padStart(6, "0")}-${"x".repeat(90)}`);
  const sheet = ws([row(1, [sst("A1", 25_999)]), ...Array.from({ length: 200 }, (_, at) => row(at + 2, [sst(`A${at + 2}`, at), num(`B${at + 2}`, at)]))].join(""));
  for (const name of ["s1", "s2"]) files.set(name, await write(`${name}.xlsx`, book({ sheets: [{ name: "S", xml: sheet }], strings: stringTable(strings) })));
  const limits = { ...base, HELD_BYTES: 4 * MiB, BYTES_MOST: 3 * MiB };
  const budget = createSheetBudget();
  const both = createFolderSheets({ fileOf, limits, timers, budget });
  both.joined("s1", "w1");
  const first = await settled(both, "s1", { sheet: 0, from: 0, to: 2, view: "w1" });
  assert.equal(first.rows[0].cells[0].t, strings[25_999], "the first workbook's strings read whole");
  assert.equal((await both.page("s1", { view: "w1" })).book.strings ?? null, null, "nothing of them cut");
  both.joined("s2", "w2");
  const second = await settled(both, "s2", { sheet: 0, from: 0, to: 2, view: "w2" });
  const held = budget.held();
  assert.ok(held <= limits.HELD_BYTES, `two workbooks' strings and sheets within the budget (a sheet's least kept beside the second's strings): ${held} of ${limits.HELD_BYTES}`);
  assert.equal(second.rows[1].cells[0].t, strings[0], "the second's first strings read");
  assert.equal(second.rows[0].cells[0].s, "unread", "a string past what was read: ⋯, unread");
  assert.equal((await both.page("s2", { view: "w2" })).book.strings, "budget", "its catalog says its strings were cut for the budget");
  const facts = both.facts().books.find((each) => each.docId === "s2");
  assert.ok(facts.strings < 2 * MiB, `the second's strings held in part (${facts.strings})`);
  both.close();
  assert.equal(budget.held(), 0);
}

// ---------- a large release collected ----------
{
  // What a workbook let go of holds goes when V8 collects, which an idle server may not do for minutes (X6: five million strings
  // stayed 350 MB for half a minute after their page was closed): a release of COLLECT_AFTER bytes or more is followed by one
  // collection; a small one by none; two together by one.
  assert.equal(COLLECT_AFTER, 64 * MiB, "the collection follows a release of 64 MiB");
  const quick = { set: (fn, ms) => setTimeout(fn, ms === COLLECT_WAIT ? 40 : ms), clear: (timer) => clearTimeout(timer) };
  let collected = 0;
  let trimmed = 0;
  const mine = createFolderSheets({ fileOf, limits: { ...base, IDLE: 300 }, timers: quick, budget: createSheetBudget(), collect: () => void (collected += 1), trim: () => void (trimmed += 1), collectAfter: Math.floor(oneSheet * 0.9) });
  mine.joined("big", "c1");
  await settled(mine, "big", { sheet: 0, from: 0, to: 5, view: "c1" });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(collected, 0, "nothing let go: no collection");
  mine.left("big", "c1");
  assert.ok(await until(() => collected === 1, 5000), "a sheet let go of with its workbook (its page left, the idle time passed): a collection");
  assert.equal(mine.facts().books.length, 0);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(collected, 1, "one collection for the release, not more");
  assert.equal(trimmed, 1, "the pool's idle workers ended with it");
  mine.joined("a", "c2");
  await settled(mine, "a", { sheet: 0, from: 0, to: 5, view: "c2" });
  mine.forget("a");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(collected, 1, "a small workbook let go of: no collection");
  assert.equal(trimmed, 1, "…and no worker ended");
  mine.joined("big", "c3");
  mine.joined("other", "c4");
  await settled(mine, "big", { sheet: 0, from: 0, to: 5, view: "c3" });
  await settled(mine, "other", { sheet: 0, from: 0, to: 5, view: "c4" });
  mine.forget("big");
  mine.forget("other");
  assert.ok(await until(() => collected === 2, 5000), "two let go together: a collection");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(collected, 2, "…one for both");
  mine.close();
}

stopSheetPool();
console.log("folder-sheets: the rows shown mapped to the sheet's own; a workbook's catalog and windows (hidden rows, columns and sheets never sent, merged areas by the window), each cell's alignment down and whether it wraps, a cell, a find; its version the same while its bytes are, a new one read and said, a half-written file leaving the old one shown (stale) and the whole one taken, a problem that stays said; two pages sharing one store, a workbook no page has open let go; each workbook that does not open said why, a chart sheet's kind; the budget (a second sheet read in part, said budget; the sheets no page shows let go first, the one shown kept); a workbook another program holds as it is first read tried on while its page is open, the version told then not its page's; two folders' workbooks within the thread's one budget; shared strings read within it (the second workbook's in part, said budget, unread past them); what a workbook let go of held (64 MiB and more) followed by one collection, a small one by none.");
