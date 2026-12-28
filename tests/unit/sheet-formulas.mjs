import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { valuesOf } from "../fixtures/xlsx/edit/calculator.mjs";
import { openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { book, fx, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// Formulas typed, copied and filled on the server (src/server/sheet-formulas.mjs, sheet-writes.mjs; docs/folders.md "Editing a
// workbook"), through the real workers and the real disk write: what is in the file, what the page is shown, what is refused and
// where; the ones moved; the ones pasted from elsewhere. What a formula may be: tests/unit/xlsx-formula-check.mjs.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-formulas-")));
const base = await fs.readFile(path.join(EDIT_DIR, "base.xlsx"));
let folders = 0;
const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, options);
const formulaAt = async (at, sheet, address) => (await valuesOf(await at.bytes()))[sheet][address]?.formula ?? null;
const cellsOf = (words) => Object.entries(words).map(([address, given]) => ({ ...placeOf(address), ...(typeof given === "string" ? { text: given } : given) }));
const put = (at, sheet, words) => at.sheets.edit("doc", { kind: "cells", sheet, version: at.sheets.version("doc"), view: "one", cells: cellsOf(words) });
const span = (first, last) => Array.from({ length: last - first + 1 }, (_, at) => first + at);

// ---------- typed ----------
{
  const at = await desk(base);
  // [what is typed, what the file has, what the page shows]
  const SAID = {
    H3: ["=C2*2", "C2*2", "8"],
    H4: ["＝sum（c2：c4，“一”&“”）", null, null],
    H5: ["=ifna(vlookup(b3，b2:d11,2,0)，“没有”)", '_xlfn.IFNA(VLOOKUP(B3,B2:D11,2,0),"没有")', "6"],
    H6: ["=sum(salestable[数量])", "SUM(SalesTable[数量])", "130"],
    H7: ["=@C2:C9", "C2:C9", "14"],
    H8: ["=透视!A1", "透视!A1", null],
    H10: ["=NOW()", "NOW()", "未计算"],
    M20: ["=C2/0", "C2/0", "#DIV/0!"],
    M21: ['="a"&1', '"a"&1', "a1"],
    M22: ["=+C2", "+C2", "4"],
    M23: ["-C2+1", null, "-C2+1"],
    M24: ["'=C2", null, "=C2"],
    M25: ["=", null, "="],
  };
  for (const [address, [typed, file, shown]] of Object.entries(SAID)) {
    const answer = await put(at, "销售", { [address]: typed });
    if (address === "H4") {
      assert.deepEqual([answer.ok, answer.reason], [true, undefined], JSON.stringify(answer));
      assert.equal(await formulaAt(at, "销售", address), 'SUM(C2:C4,"一"&"")');
      continue;
    }
    assert.ok(answer.ok, `${typed}: ${JSON.stringify(answer).slice(0, 300)}`);
    assert.equal(await formulaAt(at, "销售", address), file, typed);
    const { cell } = answer.cells[0];
    if (shown === "未计算") assert.equal(cell.t, "");
    else if (shown !== null) assert.equal(cell.t, shown, typed);
    assert.deepEqual((await at.window()).rows.find(({ r }) => r === placeOf(address).r).cells.find(({ c }) => c === placeOf(address).c), cell);
    const ready = await at.sheets.edit("doc", { kind: "ready", sheet: "销售", ...placeOf(address) });
    if (file) assert.equal(ready.raw, address === "H7" ? "=@C2:C9" : `=${file.replace("_xlfn.", "")}`, `${typed}, as it is edited again`);
  }
  // Following what it reads, and undone to what was there.
  const more = await put(at, "销售", { C2: "100" });
  assert.equal(more.changed.find(({ r, c }) => r === 2 && c === 7).cell.t, "200");
  assert.ok((await at.step(more.back)).ok);
  const over = await put(at, "销售", { H3: "=C2*3" });
  assert.deepEqual([over.cells[0].cell.t, over.replaced], ["12", [{ sheet: 0, r: 2, c: 7, formula: "=C2*2" }]]);
  assert.ok((await at.step(over.back)).ok);
  assert.equal(await at.shown(0, "H3"), "8");
  assert.equal((await put(at, "销售", { H3: "=c2*2" })).same, true, "the same formula again is nothing to do");

  // ---------- refused: the place, in the words as they were typed ----------
  const before = await at.bytes();
  for (const [typed, message, where] of [
    ["=SUM（C2，NOSUCH（1））", "没有 NOSUCH 这个函数", 8],
    ["=SUM(C2:C4", "括号没有配上", 10],
    ["=1+", "公式没有写完", 3],
    ["=ROUND(C2)", "ROUND 要 2 个参数", 1],
    ["=AVERAGEIF(C2:C4)", "AVERAGEIF 要 2 到 3 个参数", 1],
    ["=COUNTIF(5,1)", "这里要写单元格，不能写 5", 9],
    ["=数量*2", "这个工作簿里没有「数量」这个名称；要写文字的话，加上引号", 1],
    ["=不在!A1", "没有叫「不在」的工作表", 1],
    ["=C2:C4", "这个公式的结果会占好几格，要用 Excel 写", 1],
    ["=SUM(1,C2:C4*2)", "这里的 C2:C4 要一格一格地算，要用 Excel 写；求和、计数可以改用 SUMPRODUCT", 7],
    ["=cmd|'/c a'!A1", "公式里不能调用别的程序", 4],
    ["=WEBSERVICE(\"x\")", "WEBSERVICE 要到工作簿外面取东西，只能用 Excel 写", 1],
    ["=[别的.xlsx]一!A1", "公式里不能引用别的文件，要用 Excel 写", 1],
    ["=C2 D2,1", "这里少一个运算符或逗号", null],
  ]) {
    const answer = await put(at, "销售", { X30: typed });
    assert.deepEqual([answer.ok, answer.reason], [false, "formula"], `${typed}: ${JSON.stringify(answer).slice(0, 200)}`);
    if (where !== null) assert.deepEqual([answer.message, answer.at], [message, where], typed);
  }
  assert.ok(before.equals(await at.bytes()), "and the file does not move");
  const block = await put(at, "销售", { X30: "=1+1", X31: "=1+" });
  assert.deepEqual([block.ok, block.reason, block.cells], [false, "formula", [{ sheet: 0, r: 30, c: 23, reason: "formula" }]], "one of a block, none written");

  // ---------- a cell for text, a cell with a format, a cell with none ----------
  const formats = await put(at, "销售", { X40: "2026-12-27", X41: "50%", X42: "=X40+1", X43: "=X41+1", X45: "=X41*2", X44: "=TODAY()" });
  assert.ok(formats.ok);
  assert.deepEqual([await at.shown(0, "X42"), await at.shown(0, "X43"), await at.shown(0, "X45")], ["2026/12/28", "150%", "1"], "a formula in a cell with no format takes the one Excel would give it");

  // ---------- what a formula may say ----------
  const names = await at.sheets.edit("doc", { kind: "names" });
  assert.ok(names.ok && names.sheets.includes("透视") && names.names.includes("Rate") && names.functions.some(([name, ours]) => name === "SUM" && ours));
  assert.deepEqual(names.tables.map(({ name }) => name), ["SalesTable"]);
  assert.ok(names.tables[0].columns.includes("数量"));
  at.sheets.close();
}

// ---------- copied and filled ----------
{
  const at = await desk(base);
  assert.ok((await put(at, "销售", { X1: "=C2*$C$2+透视!B$5", X2: "7", Y1: "=SUM(SalesTable[数量])" })).ok);
  const words = await at.sheets.edit("doc", { kind: "words", sheet: "销售", rows: [0, 1], cols: [23, 24] });
  assert.deepEqual(words.own.map(({ i, j, file }) => [i, j, file]), [[0, 0, "C2*$C$2+透视!B$5"], [0, 1, "SUM(SalesTable[数量])"]]);
  const from = { sheet: "销售", rows: [0, 1], cols: [23, 24] };
  const moved = await at.sheets.edit("doc", { kind: "moved", from, to: { sheet: "销售", rows: span(0, 5), cols: [24, 25] }, cells: words.own });
  assert.deepEqual(moved.cells.filter(({ j }) => j === 0).map(({ i, file }) => [i, file]), [[0, "D2*$C$2+透视!C$5"], [2, "D4*$C$2+透视!C$5"], [4, "D6*$C$2+透视!C$5"]], "over a larger place as often as it goes");
  assert.equal(moved.cells[1].text, "=SUM(SalesTable[数量])");
  const done = await put(at, "销售", { Y3: { text: moved.cells[2].text, file: moved.cells[2].file }, Z3: { text: "=1", file: "C2*$C$2", format: 10 } });
  assert.ok(done.ok);
  assert.equal(await formulaAt(at, "销售", "Y3"), "D4*$C$2+透视!C$5");
  assert.equal(await at.shown(0, "Z3"), "1600.00%", "with the format of the cell it was copied from");
  assert.equal(await formulaAt(at, "销售", "Z3"), "C2*$C$2", "the file's own text goes before the words");
  // Cut and put elsewhere: what was taken along is read where it is now, the rest where it was, by its sheet's name from another one.
  const taken = async (sheet, cells) => (await at.sheets.edit("doc", { kind: "moved", from, to: { sheet, rows: [9, 10], cols: [1, 2] }, cells, cut: true })).cells.map(({ file }) => file);
  const own = [{ i: 0, j: 0, file: "C2*$C$2+Y1+$X$1:Y$2+透视!B$5+销售!X2" }, { i: 1, j: 1, file: "SUM(SalesTable[数量],X1:Y3,X:X)" }];
  assert.deepEqual(await taken("销售", own), ["C2*$C$2+C10+$B$10:C$11+透视!B$5+销售!B11", "SUM(SalesTable[数量],X1:Y3,X:X)"]);
  assert.deepEqual(await taken("透视", own), ["销售!C2*销售!$C$2+C10+$B$10:C$11+透视!B$5+透视!B11", "SUM(SalesTable[数量],销售!X1:Y3,销售!X:X)"]);
  // Whether one is taken, asked before it goes: nothing is written.
  const asked = async (text, r = 60) => { const { ok, reason, at: where, what } = await at.sheets.edit("doc", { kind: "formula", sheet: "销售", r, c: 1, text }); return ok ? "well" : [reason, where, what]; };
  const version = at.sheets.version("doc");
  assert.deepEqual([await asked("=SUM(C2:C4)"), await asked("＝sum（C2）"), await asked("12"), await asked("=")], ["well", "well", "well", "well"]);
  assert.deepEqual([await asked("=1+SUMM(C2)"), await asked("=SUM(C2"), await asked("=[@数量]")], [["formula", 3, "SUMM"], ["formula", 7, ")"], ["formula", 1, "[@数量]"]]);
  assert.equal((await at.sheets.edit("doc", { kind: "formula", sheet: "销售", r: -1, c: 1, text: "=1" })).ok, false);
  assert.equal(at.sheets.version("doc"), version);
  // Off the sheet; a cell still waiting, by its words; one that is none.
  const edge = await at.sheets.edit("doc", { kind: "moved", from, to: { sheet: "透视", rows: [0], cols: [0] }, cells: [{ i: 0, j: 0, text: "＝a1+c2" }] });
  assert.deepEqual(edge.cells, [{ i: 0, j: 0, text: "=#REF!+#REF!", file: "#REF!+#REF!" }]);
  assert.ok((await put(at, "销售", { Z5: { text: "=#REF!+#REF!", file: "#REF!+#REF!" } })).ok);
  assert.equal(await at.shown(0, "Z5"), "#REF!");
  const bad = await at.sheets.edit("doc", { kind: "moved", from, to: from, cells: [{ i: 0, j: 0, text: "=1+" }] });
  assert.deepEqual([bad.ok, bad.reason], [false, "formula"]);
  // A file's text that Excel would not open is held to the same, whoever gives it.
  for (const file of ["COUNTIF(5,1)", "A1#", "[1]S!A1", "SORT(A1:A3)", "cmd|x!A1", ""]) {
    const answer = await put(at, "销售", { Z9: { text: "=1", file } });
    assert.deepEqual([answer.ok, answer.reason], [false, "formula"], file);
  }
  // ---------- pasted from elsewhere ----------
  const pasted = await put(at, "销售", { X50: { text: "=C2+1", pasted: true }, X51: { text: "=[别的.xlsx]一!A1", pasted: true }, X52: { text: "=cmd|'/c a'!A1", pasted: true } });
  assert.deepEqual([pasted.ok, pasted.asText, pasted.cells.map(({ cell }) => cell.t)], [true, 2, ["5", "=[别的.xlsx]一!A1", "=cmd|'/c a'!A1"]]);
  assert.equal(await formulaAt(at, "销售", "X51"), null);
  for (const op of [{}, { from, to: from }, { from, to: from, cells: [{ i: 9, j: 0, text: "=1" }] }, { from, to: from, cells: [{ i: 0, j: 0, text: "1" }] }, { from, to: { ...from, rows: [-1] }, cells: [] }]) assert.equal((await at.sheets.edit("doc", { kind: "moved", ...op })).ok, false);
  assert.equal((await at.sheets.edit("doc", { kind: "moved", from, to: { ...from, rows: span(0, 5_000) }, cells: [] })).reason, "too-many");
  at.sheets.close();
}

// ---------- shared formulas, and one that names another workbook ----------
{
  const shared = [row(1, [num("A1", 1), '<c r="B1"><f t="shared" ref="B1:B3" si="0">A1*2</f><v>2</v></c>']), row(2, [num("A2", 2), '<c r="B2"><f t="shared" si="0"/><v>4</v></c>']), row(3, [num("A3", 3), '<c r="B3"><f t="shared" si="0"/><v>6</v></c>']), row(4, [num("A4", 4), fx("B4", "[1]S!A1+A1", 9)])];
  const parts = book({ sheets: [{ name: "一", xml: ws(shared.join("")) }] });
  const at = await desk(zipBuffer(parts));
  const words = await at.sheets.edit("doc", { kind: "words", sheet: "一", rows: [0, 1, 2, 3], cols: [1] });
  assert.deepEqual(words.own.map(({ file }) => file), ["A1*2", "A2*2", "A3*2", "[1]S!A1+A1"]);
  // A later cell of it given its own; the first given another: the cells that followed it keep theirs.
  const second = await put(at, "一", { B2: "=A2*20" });
  assert.deepEqual([second.ok, second.cells[0].cell.t, second.replaced[0].formula], [true, "40", "=A2*2"]);
  const first = await put(at, "一", { B1: "=A1*10" });
  assert.deepEqual([first.ok, first.cells[0].cell.t, await formulaAt(at, "一", "B3"), await at.shown(0, "B3")], [true, "10", "A3*2", "6"]);
  // What Gallery gave out goes back into the workbook that lists it, and is moved.
  const moved = await at.sheets.edit("doc", { kind: "moved", from: { sheet: "一", rows: [3], cols: [1] }, to: { sheet: "一", rows: [4], cols: [1] }, cells: [{ i: 0, j: 0, file: "[1]S!A1+A1" }] });
  assert.equal(moved.cells[0].file, "[1]S!A2+A2");
  assert.ok((await put(at, "一", { B5: { text: moved.cells[0].text, file: moved.cells[0].file } })).ok);
  assert.equal((await put(at, "一", { B6: "=[1]S!A1" })).reason, "formula", "typed, it is not");
  // `was`, as an agent says it: the formula as the editor shows it, or as the file has it.
  assert.equal((await at.sheets.edit("doc", { kind: "cells", version: at.sheets.version("doc"), cells: [{ sheet: "一", r: 2, c: 1, was: "=A3*2", text: "1" }] })).ok, true);
  at.sheets.close();
}

await stopSheetPool();
console.log("sheet-formulas: formulas typed (signs of an input method, names in small letters, a table's, a cell for one number), what the file has of each, what is shown and what is edited again; the format each brings; a mistake where it stands; asked about before it is written; copied, filled and moved, off the sheet too; cut and put elsewhere; pasted from elsewhere; shared formulas typed over; another workbook's.");
