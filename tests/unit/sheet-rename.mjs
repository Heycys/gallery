import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { renameOf } from "../../src/cli/cells.mjs";
import { createSheetMemory, inSteps, sheetsRenamed } from "../../src/editor/page/sheet-view/map.mjs";
import { sheetRenamedIn } from "../../src/editor/page/sheet-view/formula-words.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { book, fx, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { anewOf, givenOf, openDesk } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { entriesOf } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// A sheet of a workbook called another name (src/server/sheet-add.mjs createSheetRenames, src/formats/xlsx/patch/rename.mjs; docs/folders.md
// "Editing a workbook", "A sheet's name"), through the real workers and the real disk write:
//   - renames.xlsx, where everything that can name a sheet names one, held to what Excel made of the same (renames-excel.xlsx): each place;
//     nothing else of a part is another, and a part that names it nowhere is the same bytes; undone, the very words again, and once more;
//   - names that need quotes and that do not, an address over several sheets, the name in a string, another workbook's sheet of that name;
//   - a page that has not heard of it types on under the old name; what was typed before is undone after it;
//   - two sheets that changed names while a change waited: it goes into the one it was typed in, told by its number in the file, by Gallery's
//     own renames and another program's; where the numbers may be new ones, by its heads and rows; where nothing tells, nowhere;
//   - refused with nothing written: a name that makes a formula longer than Excel opens, the names Excel does not take, the structure protected, a place that does not read as a formula;
//   - what the page keeps by a sheet's name, and a formula being typed, follow it; the words of `gallery cells --rename`.
// (Excel opens it with no repair: tests/unit/sheet-looks-excel.mjs.)

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-rename-")));
let folders = 0;
const desk = (bytes) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes);
const rename = (at, sheet, name, more = {}) => at.sheets.edit("doc", { kind: "rename-sheet", sheet, name, view: "one", ...more });
const namesOf = async (at) => (await at.sheets.page("doc")).book.sheets.map(({ name }) => name);
const textsOf = async (bytes) => new Map(await Promise.all([...await entriesOf(bytes)].map(async ([name, entry]) => [name, await entry.text()])));
const decoded = (text) => text.replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
// Every text and attribute of a part that has one of `names` in it.
const placesOf = (text, names) => [...text.matchAll(/>([^<>]+)<|\s([\w:]+)="([^"]*)"/g)].map(([, words, attribute, value]) => (words === undefined ? `${attribute}=${decoded(value)}` : decoded(words)))
  .filter((words) => names.some((name) => words.includes(name) || words.includes(name.replaceAll("'", "''")))).sort();
// What the pages have is what a server that reads the file anew gives them.
async function same(at, about) {
  const count = (await namesOf(at)).length;
  const live = await givenOf(at.sheets, count);
  const anew = anewOf(at);
  const fresh = await givenOf(anew, count);
  anew.close();
  // (a table's column in a formula is read "@Looked[@Key]" until the workbook's first edit, "Looked[@Key]" from it on: no matter of a name's)
  const read = (given) => JSON.parse(JSON.stringify(given).replaceAll("@Looked[", "Looked["));
  assert.deepEqual(read(live), read(fresh), about);
}

// ---------- everything that can name a sheet, and what Excel made of it ----------
{
  const [was, excel] = await Promise.all(["renames.xlsx", "renames-excel.xlsx"].map((name) => fs.readFile(path.join(EDIT_DIR, name))));
  const [from, to] = ["数据", "2026 销售 & 'A'1"];
  const at = await desk(was);
  await at.window(0);
  await at.window(2);
  const made = await rename(at, from, `  ${to} `);
  assert.deepEqual([made.ok, made.sheet, made.renamed, made.sheets[0].name], [true, 0, { from, to }, to], made.message);
  const [before, mine, theirs] = [await textsOf(was), await textsOf(await at.bytes()), await textsOf(excel)];
  assert.deepEqual([...mine.keys()], [...before.keys()], "the same parts");
  let [held, links] = [0, 0];
  for (const [name, text] of mine) {
    const [own, other] = [text, theirs.get(name) ?? ""].map((each) => placesOf(each, [from, to]));
    // Excel leaves the links within the workbook, a cell's and a shape's, at the old name, where they lead nowhere: Gallery's follow. (And a
    // pivot table's chart says the file's own name before the sheet's: Excel's is another file.)
    const followed = other.map((words) => {
      if (!/^(location|Target)=/.test(words)) return words.replace(/^\[[^\]]*\](?=.*!)/, "[]");
      links += 1;
      return words.replace(/=(#?)'?数据'?!/, `=$1'${to.replaceAll("'", "''")}'!`);
    }).sort();
    assert.deepEqual(own.map((words) => words.replace(/^\[[^\]]*\](?=.*!)/, "[]")).sort(), followed, `${name}: each place as Excel has it`);
    held += own.length;
    assert.ok(own.length || text === before.get(name), `${name}: another only for a name`);
  }
  assert.ok(links >= 2 && held >= 50, `${held} places, ${links} links`);
  // A formula that finds the sheet by words finds none of that name: no result, the page says so; one that names it has the same result.
  const [, , report] = (await givenOf(at.sheets, 3));
  const cell = (r, c) => report.rows.find((each) => each.r === r)?.cells.find((each) => each.c === c);
  assert.deepEqual([cell(0, 0)?.t, cell(1, 0)?.t, cell(2, 0)?.s], ["270", `20${from}!B2`, "uncalculated"]);
  await same(at, "renamed");
  const undone = await at.step(made.back);
  assert.deepEqual([undone.ok, undone.renamed], [true, { from: to, to: from }], undone.message);
  assert.deepEqual(await textsOf(await at.bytes()), before, "undone: the very words");
  const again = await at.step(undone.back);
  assert.deepEqual([again.ok, again.renamed], [true, { from, to }]);
  assert.deepEqual(await textsOf(await at.bytes()), mine, "and once more");
  at.sheets.close();
}

// ---------- quotes, several sheets, strings, another workbook, what is typed around it ----------
{
  const formulas = ["=二!A1", "=SUM(一:二!A1)", '="二!A1"&二!A1', "=[1]二!A1", "=SUM(二!A1:A2,'三 甲'!A1)"];
  const bytes = zipBuffer(book({ sheets: [
    { name: "一", xml: ws(formulas.map((formula, at) => row(at + 1, [fx(`B${at + 1}`, formula.slice(1), 7)])).join("")) },
    { name: "二", xml: ws(row(1, [num("A1", 7), inl("B1", "二!A1")])) }, { name: "三 甲", xml: ws(row(1, [num("A1", 1)])) },
  ] }));
  const at = await desk(bytes);
  const said = async () => [...(await textsOf(await at.bytes())).get("xl/worksheets/sheet1.xml").matchAll(/<f[^>]*>([^<]*)<\/f>/g)].map(([, text]) => decoded(text));
  const typed = await at.type("一", { D1: "=二!A1+1" });
  assert.ok(typed.ok, typed.message);
  const made = await rename(at, "二", "2 月");
  assert.ok(made.ok, made.message);
  assert.deepEqual(await said(), ["'2 月'!A1", "'2 月'!A1+1", "SUM('一:2 月'!A1)", "\"二!A1\"&'2 月'!A1", "[1]二!A1", "SUM('2 月'!A1:A2,'三 甲'!A1)"]);
  // A page that has not heard of the name yet types under the old one; one asked for by neither name has none.
  const late = await at.sheets.edit("doc", { kind: "cells", sheet: "二", version: typed.version, view: "two", cells: [{ r: 4, c: 0, text: "late" }] });
  assert.ok(late.ok, late.message);
  assert.equal((await rename(at, "没有", "甲")).reason, "sheet");
  const third = await rename(at, "2 月", "三月");
  assert.deepEqual((await said()).slice(0, 3), ["三月!A1", "三月!A1+1", "SUM(一:三月!A1)"], "no quotes where none are needed");
  assert.ok((await rename(at, "三月", "三月")).same, "the name it has: nothing to write");
  // In reverse, each to the words before it; what was typed first last.
  for (const { back } of [third, late, made, typed]) assert.ok((await at.step(back)).ok);
  assert.deepEqual(await textsOf(await at.bytes()), await textsOf(bytes), "all undone");
  const cased = await rename(at, "三 甲", "三 甲A");
  assert.ok((await rename(at, "三 甲A", "三 甲a")).ok, "its letters' case alone is another name");
  assert.ok(cased.ok);
  assert.deepEqual(await namesOf(at), ["一", "二", "三 甲a"]);
  // Refused, nothing written.
  const now = await at.bytes();
  for (const [name, what] of [["", "empty"], ["x".repeat(32), "long"], ["a:b", "characters"], ["'a", "quote"], ["History", "reserved"], ["一", "taken"]]) {
    const answer = await rename(at, "二", name);
    assert.deepEqual([answer.ok, answer.reason, Boolean(answer.message)], [false, "name", true], what);
  }
  assert.deepEqual(await at.bytes(), now);
  at.sheets.close();
}
{
  // A data table whose formula finds the sheet by words has no result any more, in none of its cells; one whose formula names it keeps its own.
  const table = (address, ref, value) => `<c r="${address}"><f t="dataTable" ref="${ref}" dt2D="0" dtr="0" r1="B1"/><v>${value}</v></c>`;
  const at = await desk(zipBuffer(book({ sheets: [
    { name: "一", xml: ws([
      row(1, [num("B1", 3)]), row(4, [fx("B4", "B1*二!A1", 21), fx("E4", 'B1*INDIRECT("二!A1")', 21)]),
      row(5, [num("A5", 1), table("B5", "B5:B6", 7), num("D5", 1), table("E5", "E5:E6", 7)]), row(6, [num("A6", 2), num("B6", 14), num("D6", 2), num("E6", 14)]),
    ].join("")) },
    { name: "二", xml: ws(row(1, [num("A1", 7)])) },
  ] })));
  const shown = async () => {
    const out = [];
    for (const address of ["B4", "B5", "B6", "E4", "E5", "E6"]) out.push(await at.shown(0, address));
    return out;
  };
  const made = await rename(at, "二", "三");
  assert.ok(made.ok, made.message);
  assert.deepEqual(await shown(), ["21", "7", "14", "", "", ""]);
  assert.ok((await at.step(made.back)).ok);
  assert.deepEqual(await shown(), ["21", "7", "14", "21", "7", "14"]);
  at.sheets.close();
}
for (const [about, part, before, put, reason] of [
  ["the structure protected", "xl/workbook.xml", "<bookViews>", '<workbookProtection lockStructure="1"/>', "structure"],
  ["a place that does not read as a formula", "xl/worksheets/sheet1.xml", "</worksheet>", '<conditionalFormatting sqref="A1"><cfRule type="expression" priority="1"><formula>二!A1+"</formula></cfRule></conditionalFormatting>', "named"],
]) {
  const parts = book({ sheets: [{ name: "一", xml: ws(row(1, [num("A1", 1)])) }, { name: "二", xml: ws("") }] });
  const bytes = zipBuffer(parts.map((each) => (each.name === part ? { ...each, data: each.data.replace(before, () => `${put}${before}`) } : each)));
  const at = await desk(bytes);
  const answer = await rename(at, "二", "甲");
  assert.deepEqual([answer.ok, answer.reason], [false, reason], `${about}: ${answer.message}`);
  assert.ok((await at.bytes()).equals(bytes), about);
  at.sheets.close();
}

// ---------- a name that makes a formula longer than Excel takes ----------
{
  // Tried on Excel 16: a formula of a cell, a rule or a condition has 8,192 characters in the file at most, a name's 8,191; with one more
  // it does not open the file.
  const name = "二零二六年第一季度 华东大区 销售明细"; // (in quotes: 24 characters and its ! for 数!)
  const grown = (count) => count * (name.length + 2 - 1);
  const formula = (count, length) => {
    const text = Array.from({ length: count }, () => "数!A1").join("+");
    return `${text}+${"1".repeat(length - text.length - 1 - grown(count))}`;
  };
  const list = (text) => `<conditionalFormatting sqref="A1"><cfRule type="expression" priority="1"><formula>${text}</formula></cfRule></conditionalFormatting>`;
  const of = (kind, text) => {
    const parts = book({ sheets: [{ name: "数", xml: ws(row(1, [num("A1", 1)])) }, { name: "算", xml: kind === "cell" ? ws(row(1, [fx("A1", text, 1)])) : ws(row(1, [num("A1", 1)]), kind === "condition" ? { tail: list(text) } : {}) }] });
    return zipBuffer(parts.map((each) => (kind === "name" && each.name === "xl/workbook.xml" ? { ...each, data: each.data.replace("</sheets>", () => `</sheets><definedNames><definedName name="Long">${text}</definedName></definedNames>`) } : each)));
  };
  for (const [kind, most, where] of [["cell", 8_192, /^「算」里有一条公式/], ["condition", 8_192, /^「算」里有一条公式/], ["name", 8_191, /^这个工作簿里有一条公式/]]) {
    for (const length of [most, most + 1]) {
      const bytes = of(kind, formula(290, length));
      const at = await desk(bytes);
      const answer = await rename(at, "数", name);
      if (length === most) assert.ok(answer.ok, `${kind}: ${answer.message}`);
      else {
        assert.deepEqual([answer.ok, answer.reason], [false, "renamed-long"], kind);
        assert.match(answer.message, where);
        assert.ok((await at.bytes()).equals(bytes), "nothing written");
        assert.ok((await rename(at, "数", "甲")).ok, "a short one is taken");
      }
      at.sheets.close();
    }
  }
}

// ---------- two sheets that changed names while a change waited ----------
{
  // Sheets [name, number in the file, heading of A1, the days of B2 (null: still to be filled in)], as a program writes them.
  const bookOf = (sheets) => {
    let at = 0;
    const parts = book({ sheets: sheets.map(([name, , heading, days]) => ({ name, xml: ws(row(1, [inl("A1", heading), inl("B1", "天数")]) + row(2, [inl("A2", "张三"), ...(days === null ? [] : [num("B2", days)])])) })) });
    return zipBuffer(parts.map((each) => (each.name === "xl/workbook.xml" ? { ...each, data: each.data.replace(/sheetId="\d+"/g, () => `sheetId="${sheets[at++][1]}"`) } : each)));
  };
  // What the page of sheet `index` sends with a change of it.
  const seenOf = async (at, index) => {
    const { rows, sheet } = await at.window(index);
    const { name, id } = (await at.sheets.page("doc")).book.sheets[index];
    return { sheet: name, id, version: at.sheets.version("doc"), marks: Object.fromEntries(rows.map(({ r, h }) => [r, h])), heads: sheet.heads, view: "two" };
  };
  const typedIn = { kind: "cells", cells: [{ r: 1, c: 2, text: "已核" }] };
  const [thisMonth, lastMonth] = [["本月", 1, "本月的人", 10], ["上月", 2, "上月的人", 20]];
  const swap = async (at) => {
    for (const [from, to] of [["上月", "换"], ["本月", "上月"], ["换", "本月"]]) assert.ok((await rename(at, from, to)).ok);
  };
  for (const [what, op] of [["words", typedIn], ["a look", { kind: "look", cells: [{ r: 1, c: 1 }], look: { bold: true } }], ["a width", { kind: "widths", columns: [{ c: 1, px: 200 }] }], ["a name", { kind: "rename-sheet", name: "归档" }]]) {
    const at = await desk(bookOf([thisMonth, lastMonth]));
    const { line } = (await at.sheets.page("doc")).book;
    const seen = await seenOf(at, 1);
    await swap(at);
    assert.deepEqual([await namesOf(at), (await at.sheets.page("doc")).book.line], [["上月", "本月"], line], "nobody but Gallery wrote it: the page may follow the numbers");
    const [ready, read] = [await at.sheets.edit("doc", { ...seen, kind: "ready", r: 1, c: 1 }), await at.sheets.edit("doc", { ...seen, kind: "words", rows: [0], cols: [0] })];
    assert.deepEqual([ready.sheet, ready.raw, read.words], [1, "20", [["上月的人"]]], "what a cell and a copy begin with");
    const answer = await at.sheets.edit("doc", { ...seen, ...op });
    assert.deepEqual([answer.ok, answer.sheet, answer.id], [true, 1, 2], `${what}: into the sheet it was typed in`);
    const { id, ...unnumbered } = seen;
    assert.equal((await at.sheets.edit("doc", { ...unnumbered, ...typedIn })).sheet, 0, "one that says no number: the sheet of that name now");
    assert.equal((await at.sheets.edit("doc", { ...seen, ...typedIn, id: id + 90 })).reason, "sheet", "one whose number is gone: nowhere");
    at.sheets.close();
  }
  // Another program's one save.
  const others = [
    ["Excel, two names swapped", [thisMonth, lastMonth], [["上月", 1, "本月的人", 10], ["本月", 2, "上月的人", 20]], 1],
    ["Excel, two sheets of the same headings", [["本月", 1, "姓名", 10], ["上月", 2, "姓名", 20]], [["上月", 1, "姓名", 10], ["本月", 2, "姓名", 20]], 1],
    ["Excel, two sheets that are alike in all", [["本月", 1, "姓名", null], ["上月", 2, "姓名", null]], [["上月", 1, "姓名", null], ["本月", 2, "姓名", null]], null],
    ["LibreOffice, two sheets that changed places, numbered anew", [thisMonth, lastMonth], [["上月", 1, "上月的人", 20], ["本月", 2, "本月的人", 10]], 0],
    ["one that numbers them otherwise, their names and places kept", [["本月", 4, "本月的人", 10], ["上月", 7, "上月的人", 20]], [thisMonth, lastMonth], 1],
  ];
  for (const [what, before, after, into] of others) {
    const at = await desk(bookOf(before));
    const { line } = (await at.sheets.page("doc")).book;
    const seen = await seenOf(at, 1);
    const saved = bookOf(after);
    await fs.writeFile(at.file, saved);
    await at.sheets.noticed("doc");
    assert.notEqual((await at.sheets.page("doc")).book.line, line, "another program wrote it");
    const answer = await at.sheets.edit("doc", { ...seen, ...typedIn });
    if (into === null) {
      assert.deepEqual([answer.reason, (await at.bytes()).equals(saved)], ["sheet-unsure", true], what);
      assert.ok((await at.sheets.edit("doc", { ...await seenOf(at, 0), ...typedIn, cells: [{ r: 1, c: 2, text: "7", like: [0, 0] }], like: seen })).ok, "and a copy from it: its words alone");
    } else assert.deepEqual([answer.ok, answer.sheet], [true, into], `${what}: ${answer.message}`);
    at.sheets.close();
  }
}
stopSheetPool();

// ---------- the page's own, by a sheet's name; the command's words ----------
{
  const kept = new Map();
  const memory = createSheetMemory({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) }, "k");
  memory.show("a");
  memory.keep("a", { x: 1, y: 2 });
  memory.renamed("a", "b");
  assert.deepEqual([memory.shown, memory.of("a"), memory.of("b")], ["b", null, { x: 1, y: 2 }], "where the reader was in it, by its new name");
}
assert.deepEqual(sheetsRenamed([{ id: "1", name: "a" }, { id: "2", name: "b" }], [{ id: "2", name: "c" }, { id: "1", name: "a" }]), [{ from: "b", to: "c" }], "told by its number in the file, not its place");
assert.deepEqual(sheetsRenamed([{ id: "1", name: "a" }], [{ id: "3", name: "b" }]), [], "one gone and one come is no name changed");
{
  const [before, after] = [[{ id: 1, name: "a" }, { id: 2, name: "b" }], [{ id: 1, name: "b" }, { id: 2, name: "a" }]];
  assert.deepEqual(sheetsRenamed(before, after), [], "two that changed names, or places: another program may have numbered them anew");
  const swapped = sheetsRenamed(before, after, true);
  assert.deepEqual(swapped, [{ from: "a", to: "b" }, { from: "b", to: "a" }], "nobody but Gallery wrote it: names");
  const followed = (name) => inSteps(swapped).reduce((now, { from, to }) => (now === from ? to : now), name);
  assert.deepEqual([followed("a"), followed("b"), followed("c"), inSteps([{ from: "a", to: "c" }])], ["b", "a", "c", [{ from: "a", to: "c" }]], "followed one after another, each is the other's");
}
assert.equal(sheetRenamedIn("=数据!A1+SUM('数据'!B2:B3)&\"数据!A1\"", "数据", "2 月"), "='2 月'!A1+SUM('2 月'!B2:B3)&\"数据!A1\"");
assert.deepEqual([renameOf("a=b", ["a", "a=b"]), renameOf("a=b=c", ["a=b"]), renameOf("'a b'=c", ["a b"]), renameOf("A=c", ["a"]), renameOf("x=c", ["a"])], [{ from: "a", to: "b" }, { from: "a=b", to: "c" }, { from: "a b", to: "c" }, { from: "a", to: "c" }, null]);
console.log("sheet-rename: every place of a workbook that names a sheet as Excel writes it, the rest byte for byte; undone and on again, refused with nothing written.");
