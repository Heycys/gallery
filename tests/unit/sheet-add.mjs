import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { book, fx, inl, modifyPassword, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { anewOf, givenOf, openDesk } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { entriesOf } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { told } from "../../src/shared/i18n/index.mjs";
import { SHEET_NAME_MOST, freeSheetName, sheetNameKey, sheetNameProblem, sheetNameSaid } from "../../src/shared/sheet-names.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// A sheet put into a workbook (src/server/sheet-add.mjs, src/shared/sheet-names.mjs; docs/folders.md "Editing a workbook", "A sheet
// more"), through the real workers and the real disk write:
//   - the names: which Excel takes, which are one name to it (each pair tried on Excel 16), the one proposed;
//   - the sheet put in: last, empty, the pages told, the other sheets not read again; words typed in it, a formula that was
//     waiting for one of its name; every part of the file but the three that hold it together byte for byte what it was;
//   - its undo with what was typed in it undone first, never over another page's words in it; on again; every part's very words as they were;
//   - refused: the structure protected, a name of a sheet there (a hidden one too), an old shared workbook, a password to change it;
//   - another program's write meanwhile: the sheet goes into the file as it is now.

// ---------- the names ----------
for (const [name, problem] of [
  ["", "empty"], ["  ", "empty"], ["\u3000", "empty"], [null, "empty"], ["x".repeat(SHEET_NAME_MOST + 1), "long"], ["x".repeat(SHEET_NAME_MOST), null], ["\u{1F600}".repeat(16), "long"], ["\u{1F600}", null],
  ...[..."\\/?*[]:"].map((char) => [`a${char}b`, "characters"]), ["a\tb", "characters"], ["\ud800", "characters"], ["'a", "quote"], ["a'", "quote"], ["it's", null],
  ["History", "reserved"], ["HISTORY", "reserved"], ["历史记录", "reserved"], ["历史", null], ["表", "taken"], ["表1", null], ["=x", null], ['a"b&<c>', null], ["A1", null], ["-", null],
]) assert.equal(sheetNameProblem(name, ["表"]), problem, JSON.stringify(name));
for (const [a, b] of [["A", "a"], ["A", "\uff21"], ["1", "\uff11"], ["é", "É"], ["é", "e\u0301"], ["ß", "SS"], ["ß", "ẞ"], ["Σ", "ς"], ["σ", "ς"], ["ガ", "\uff76\uff9e"], ["①", "1"], ["Ⅰ", "ⅰ"], ["ж", "Ж"], ["ǆ", "ǅ"], ["ﬁ", "fi"], ["K", "\u212a"], ["Å", "\u212b"], ["表１", "表1"], ["￥", "¥"]]) {
  assert.equal(sheetNameKey(a), sheetNameKey(b), `${a} and ${b} are one name to Excel`);
}
for (const [a, b] of [["e", "é"], ["が", "ガ"], ["か", "が"], ["İ", "i"], ["、", ","], ["表", "表 "]]) assert.notEqual(sheetNameKey(a), sheetNameKey(b), `${a} and ${b} are two`);
for (const [names, free] of [
  [["Sheet1", "Sheet2", "Sheet3"], "Sheet4"], [["Sheet3", "Sheet1"], "Sheet4"], [["工作表1", "工作表2"], "工作表3"], [["Sheet1", "工作表7"], "工作表8"], [["销售", "Sheet2"], "Sheet3"],
  [["销售", "成本"], "工作表3"], [["Sales", "Costs", "Q1"], "Sheet4"], [["Sales", "Sheet3", "sheet4"], "sheet5"], [["Tabelle1"], "Tabelle2"], [["Sheet 9"], "Sheet 10"], [["表1", "表2"], "表3"],
  [["销售", "工作表"], "工作表3"], [["A", "Ｓｈｅｅｔ3"], "Sheet4"], [[], "Sheet1"], [["2026"], "Sheet2"], [["预算", "SHEET3"], "SHEET4"],
]) assert.equal(freeSheetName(names), free, JSON.stringify(names));
assert.equal(freeSheetName(["A", "B", "ｓｈｅｅｔ４", "D"].slice(0, 3)), "Sheet5", "one that is taken in another width is gone past");
assert.equal(told(sheetNameSaid("taken", "SHEET1", ["Sheet1"])), "已经有一个叫「Sheet1」的工作表了", "the sheet there by its own name");
assert.equal(sheetNameSaid(null, "x"), null);

// ---------- the sheet put in ----------
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-add-")));
const base = await fs.readFile(path.join(EDIT_DIR, "base.xlsx"));
let folders = 0;
const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, options);
const add = (at, name, more = {}) => at.sheets.edit("doc", { kind: "add-sheet", name, view: "one", ...more });
const namesOf = async (at) => (await at.sheets.page("doc")).book.sheets.map(({ name }) => name);
// Every part of the file `is` says what it did in `was`, no part more.
async function sameParts(was, is, about) {
  const [before, after] = [await entriesOf(was), await entriesOf(is)];
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort(), about);
  for (const [name, entry] of before) assert.equal(await after.get(name).text(), await entry.text(), `${about}: ${name}`);
}
// What the pages have is what a server that reads the file anew gives them.
async function same(at, about) {
  const count = (await namesOf(at)).length;
  const live = await givenOf(at.sheets, count);
  const anew = anewOf(at);
  const [fresh, names] = [await givenOf(anew, count), (await anew.page("doc")).book.sheets];
  anew.close();
  assert.deepEqual(live, fresh, about);
  assert.deepEqual((await at.sheets.page("doc")).book.sheets, names, about);
}
{
  const at = await desk(base);
  const names = await namesOf(at);
  await at.window(0);
  const readings = at.jobs.filter((job) => job === "sheet").length;
  const made = await add(at, "  新表 ", { request: "request-add-1" });
  assert.deepEqual([made.ok, made.sheet, made.cells, made.sheets.map(({ name }) => name)], [true, names.length, [], [...names, "新表"]], "last, its name without the spaces round it");
  assert.deepEqual(made.sheets.at(-1), { name: "新表", state: "visible", kind: "worksheet", id: names.length + 1 });
  assert.equal(at.sheets.version("doc"), made.version);
  assert.deepEqual(at.said.filter(({ kind }) => kind === "version"), [{ kind: "version", version: made.version, by: "one" }], "its other pages are told");
  assert.deepEqual(await add(at, "新表", { request: "request-add-1" }), { ...made, again: true }, "asked again with its answer lost: once");
  const [before, after] = [await entriesOf(base), await entriesOf(await at.bytes())];
  const others = [...after.keys()].filter((name) => !before.has(name) || !before.get(name).packed.equals(after.get(name).packed));
  const unsure = ["xl/worksheets/sheet1.xml"]; // (INDIRECT, OFFSET: without a result now; the data table on 模型 reads neither, and stays as it is)
  assert.deepEqual(others.filter((name) => !unsure.includes(name)).sort(), ["[Content_Types].xml", "xl/_rels/workbook.xml.rels", "xl/workbook.xml", `xl/worksheets/sheet${names.length + 1}.xml`], "the parts that hold it together, no other");
  const plain = async (entries, name) => (await entries.get(name).text()).replace(/<c ([^>]*)>(<f\b[^>]*?(?:\/>|>[^<]*<\/f>))(?:<v>[^<]*<\/v>)?<\/c>/g, (all, about, formula) => `<c ${about.replace(/ t="\w+"/, "")}>${formula}</c>`);
  for (const name of unsure) assert.equal(await plain(after, name), await plain(before, name), `${name}: nothing but results`);
  assert.deepEqual([...before.keys()].filter((name) => !after.has(name)), []);
  const window = await at.window(names.length);
  assert.deepEqual([window.sheet.done, window.sheet.extent.rows, window.rows], [true, 0, []], "nothing in it");
  await at.window(0);
  assert.equal(at.jobs.filter((job) => job === "sheet").length, readings + 1, "it is read, no other sheet again");
  await same(at, "a sheet put in");

  // words in it, and undone: what was typed in it first, then the sheet
  const typed = await at.type("新表", { A1: "名称", B1: "12.5", B2: "50%" });
  assert.equal(typed.ok, true, typed.message);
  assert.equal(await at.shown(names.length, "B2"), "50%");
  const elsewhere = await at.type("销售", { C2: "77" });
  assert.equal(elsewhere.ok, true, elsewhere.message);
  await same(at, "words in it and in another");
  const full = await at.bytes();
  assert.equal((await at.step(made.back)).reason, "moved-on", "not while something is in it");
  const back = [];
  for (const step of [elsewhere, typed, made]) {
    const undone = await at.step(step.back);
    assert.equal(undone.ok, true, undone.message);
    back.unshift(undone);
  }
  assert.deepEqual(back[0].sheets.map(({ name }) => name), names, "the answer says the sheets there are then");
  assert.equal(back[0].sheet, names.length);
  assert.deepEqual([back[1].sheets, back[2].sheets], [undefined, undefined], "a step of cells alone says none");
  await sameParts(base, await at.bytes(), "undone");
  assert.deepEqual(await at.sheets.rows("doc", { sheet: names.length, from: 0, to: 60 }), [404, { ok: false, reason: "sheet" }]);
  await same(at, "taken out again");
  assert.equal((await at.type("新表", { A1: "x" })).reason, "sheet", "no sheet of that name");
  for (const step of back) {
    const redone = await at.step(step.back);
    assert.equal(redone.ok, true, redone.message);
  }
  await sameParts(full, await at.bytes(), "on again");
  await same(at, "on again");
  assert.equal((await add(at, "新表")).reason, "name");
  assert.equal((await add(at, "工作表9")).ok, true, "a second one");
  await same(at, "two of them");
  at.sheets.close();
}

// ---------- another page's words in it; the names the formulas say ----------
{
  const at = await desk(zipBuffer(book({ sheets: [{ name: "甲", xml: ws(row(1, [num("A1", 2), fx("B1", "Sheet9!A1*A1", "#REF!", { type: "e" }), fx("C1", "A1+1", 3), fx("D1", "SUM(A1:C1)", "#REF!", { type: "e" })])) }, { name: "藏着", state: "hidden", xml: ws(row(1, [num("A1", 1)])) }] })));
  assert.deepEqual([await at.shown(0, "B1"), await at.shown(0, "D1")], ["#REF!", "#REF!"], "one that reads a sheet there is not");
  for (const [name, words] of [["藏着", "已经有一个叫「藏着」的工作表了"], ["甲", "已经有一个叫「甲」的工作表了"], ["", "工作表要有个名字"], ["a:b", "工作表的名字里不能有 \\ / ? * [ ] :"], ["x".repeat(40), "工作表的名字最多 31 个字符"], ["'x", "工作表的名字不能以单引号开头或结尾"], ["history", "「history」是 Excel 留给自己用的名字，换一个"], [7, "工作表要有个名字"]]) {
    const no = await add(at, name);
    assert.deepEqual([no.ok, no.reason, told(no)], [false, "name", words]);
  }
  const made = await add(at, "Sheet9");
  assert.equal(made.ok, true, made.message);
  const typed = await at.type("Sheet9", { A1: "5" }, { view: "two" });
  assert.equal(typed.ok, true, typed.message);
  assert.deepEqual(typed.changed.map(({ sheet, r, c, cell }) => [sheet, r, c, cell.t, cell.s]), [[0, 0, 1, "", "uncalculated"], [0, 0, 3, "", "uncalculated"]], "the formula that was waiting for a sheet of its name follows it, what it said before is no result any more");
  const more = await at.type("甲", { A1: "3" }, { view: "two" });
  assert.equal(await at.shown(0, "C1"), "4", "the others as ever");
  assert.equal((await at.step(more.back)).ok, true);
  const no = await at.step(made.back);
  assert.deepEqual([no.reason, await at.shown(2, "A1")], ["moved-on", "5"], "another page's words in it: it stays");
  await same(at, "a formula of another sheet");
  at.sheets.close();
}

// ---------- the formulas a sheet put in makes say something else ----------
{
  const cells = [
    [fx("A1", "_xlfn.SHEETS()", 2), fx("B1", "A1*10", 20), fx("C1", "IF(A1>0,7,8)", 7)],
    [fx("A2", "_xlfn.SHEET()", 1), fx("B2", 'INFO("numfile")', 2), fx("C2", "多少张", 2)],
    [fx("A3", "INDIRECT(\"'新表'!A1\")", "#REF!", { type: "e" }), fx("B3", "IFERROR(A3,\"还没有\")", "还没有", { type: "str" })],
    [fx("A4", "新表!A1", "#REF!", { type: "e" }), fx("B4", "入口", "#REF!", { type: "e" }), fx("C4", "ISERROR(B4)", 1, { type: "b" })],
    [num("A5", 4), fx("B5", "A5*2", 8), fx("C5", "NOW()", 46000.5), fx("D5", 'SHEETS(乙!A1)', 1)],
  ];
  const names = `<definedNames><definedName name="多少张">_xlfn.SHEETS()</definedName><definedName name="入口">新表!$A$1</definedName></definedNames>`;
  const at = await desk(zipBuffer(book({ sheets: [{ name: "甲", xml: ws(cells.map((own, i) => row(i + 1, own)).join("")) }, { name: "乙", xml: ws(row(1, [num("A1", 1), fx("B1", "甲!A1+A1", 3), fx("C1", "A1+1", 2)])) }], bookExtra: names })));
  const first = await at.bytes();
  const shownOf = async (sheet, addresses) => Object.fromEntries(await Promise.all(addresses.map(async (address) => [address, await at.shown(sheet, address)])));
  const all = ["A1", "B1", "C1", "A2", "B2", "C2", "A3", "B3", "A4", "B4", "C4", "B5", "C5", "D5"];
  const was = await shownOf(0, all);
  const made = await add(at, "新表");
  assert.equal(made.ok, true, made.message);
  const now = await shownOf(0, all);
  const gone = all.filter((address) => now[address] !== was[address]);
  // (IF(A1>0,7,8) reads one whose number is not known: whether it is 7 still is not either)
  assert.deepEqual(gone, ["A1", "B1", "C1", "A2", "B2", "C2", "A3", "B3", "A4", "B4", "C4", "D5"], "every one that counts the sheets, may name this one, or reads one of them");
  assert.deepEqual([...new Set(gone.map((address) => now[address]))], [""], "none keeps a number that may not be so");
  assert.deepEqual([now.B5, now.C5], [was.B5, was.C5], "the others stay");
  assert.deepEqual(made.changed.map(({ sheet, r, c, cell }) => [sheet, r, c, cell.s]).filter(([sheet]) => sheet === 0).length, gone.length, "the page is told of each");
  assert.ok(made.changed.every(({ cell }) => cell.t === "" && cell.s === "uncalculated"));
  assert.deepEqual([made.more, made.uncalculated.count], [false, gone.length + 1], "all of them, the one of a sheet no page has read too");
  assert.deepEqual([await at.shown(1, "B1"), await at.shown(1, "C1")], ["", "2"]);
  assert.match(await (await entriesOf(await at.bytes())).get("xl/workbook.xml").text(), /<calcPr calcId="1"\/>/, "Excel works them out as it opens");
  await same(at, "with their results gone");
  const typed = await at.type("甲", { A5: "5", D1: "=SUM(新表!A1:A9)" });
  assert.deepEqual([typed.ok, await at.shown(0, "B5"), await at.shown(0, "D1")], [true, "10", "0"], "a formula that names it, typed at once");
  const filled = await at.type("新表", { A1: "6" });
  assert.deepEqual([filled.ok, await at.shown(0, "D1"), await at.shown(0, "A4")], [true, "6", ""], "it follows; the one that was waiting is Excel's to say");
  for (const step of [filled, typed]) assert.equal((await at.step(step.back)).ok, true);
  const undone = await at.step(made.back);
  assert.equal(undone.ok, true, undone.message);
  assert.deepEqual(await shownOf(0, all), was, "taken out: what they said before");
  assert.deepEqual([undone.more, undone.uncalculated.count], [false, 0]);
  await sameParts(first, await at.bytes(), "taken out");
  await same(at, "taken out");
  assert.equal((await at.step(undone.back)).ok, true);
  assert.deepEqual(await shownOf(0, all), now, "and on again");
  await same(at, "on again");
  at.sheets.close();
}

// ---------- a data table: without its results only where a formula of its own has none ----------
{
  const table = (address, ref, value, more = 'dtr="0"') => `<c r="${address}"><f t="dataTable" ref="${ref}" dt2D="0" ${more} r1="B1"/><v>${value}</v></c>`;
  const bytes = zipBuffer(book({ sheets: [
    { name: "甲", xml: ws(row(1, [fx("A1", "算!B6+1", 5), fx("B1", "算!E6+1", 5)])) },
    { name: "算", xml: ws([
      row(1, [num("B1", 100)]),
      row(4, [fx("B4", "B1*2", 200), fx("E4", "B1*_xlfn.SHEETS()", 200)]),
      ...[5, 6, 7].map((r) => row(r, [num(`A${r}`, r - 4), r === 5 ? table("B5", "B5:B7", 2) : num(`B${r}`, (r - 4) * 2), num(`D${r}`, r - 4), r === 5 ? table("E5", "E5:E7", 2) : num(`E${r}`, (r - 4) * 2)])),
      row(9, [num("C9", 1), num("D9", 2)]),
      row(10, [fx("B10", "B1+IFERROR(INDIRECT(\"'新表'!A1\"),0)", 100), table("C10", "C10:D10", 1, 'dtr="1"'), num("D10", 2)]), // (its values in a row, its formula left of it)
    ].join("")) },
  ] }));
  const [stays, goes] = [["B5", "B6", "B7"], ["E5", "E6", "E7", "C10", "D10"]];
  for (const looked of [false, true]) {
    const at = await desk(bytes);
    await at.window(0);
    if (looked) await at.window(1);
    const about = looked ? "its sheet opened before" : "its sheet never opened";
    const held = async (addresses) => {
      const xml = await (await entriesOf(await at.bytes())).get("xl/worksheets/sheet2.xml").text();
      return addresses.map((address) => /<v>(.*?)<\/v>/.exec(new RegExp(`<c r="${address}"(?:[^>]*/>|.*?</c>)`).exec(xml)[0])?.[1] ?? null);
    };
    const made = await add(at, "新表");
    assert.equal(made.ok, true, made.message);
    assert.deepEqual(await held(stays), ["2", "4", "6"], `an empty sheet makes nothing it reads another (${about})`);
    assert.deepEqual(await held(goes), goes.map(() => null), `its formula counts the sheets, or may find this one: no cell of it keeps a number (${about})`);
    assert.deepEqual([await at.shown(0, "A1"), await at.shown(0, "B1")], ["5", ""], about);
    await same(at, about);
    assert.equal((await at.step(made.back)).ok, true);
    assert.deepEqual([await held(stays), await held(goes)], [["2", "4", "6"], ["2", "4", "6", "1", "2"]], "taken out: what they said before");
    at.sheets.close();
  }
}

// ---------- refused ----------
const one = { sheets: [{ name: "甲", xml: ws(row(1, [inl("A1", "名")])) }] };
const lockedBook = (parts, lock) => parts.map((part) => (part.name === "xl/workbook.xml" ? { ...part, data: String(part.data).replace(/<(bookViews|sheets)\b/, `${lock}$&`) } : part));
for (const [parts, reason, words] of [
  [lockedBook(book(one), '<workbookProtection lockStructure="1"/>'), "structure", "这个工作簿的结构受保护，不能新增工作表"],
  [book({ ...one, extraFiles: [{ name: "xl/revisions/revisionHeaders.xml", data: "<headers/>" }] }), "shared-book", "这是旧式的共享工作簿，改它要用 Excel"],
  [modifyPassword(book(one)), "password", "这个工作簿设了修改密码，只能看"],
]) {
  const at = await desk(zipBuffer(parts));
  const first = await at.bytes();
  const no = await add(at, "新表");
  assert.deepEqual([no.ok, no.reason, told(no)], [false, reason, words]);
  assert.equal((await at.sheets.page("doc")).book.structure, reason === "structure" ? true : undefined, "the page is told, and offers none");
  assert.ok((await at.bytes()).equals(first));
  at.sheets.close();
}
{
  const at = await desk(zipBuffer(lockedBook(book(one), '<workbookProtection lockWindows="1"/>')));
  assert.equal((await add(at, "新表")).ok, true, "its windows held in place alone");
  at.sheets.close();
}

// ---------- another program's write meanwhile ----------
{
  const at = await desk(zipBuffer(book(one)));
  const version = at.sheets.version("doc");
  await fs.writeFile(at.file, zipBuffer(book({ sheets: [...one.sheets, { name: "乙", xml: ws(row(1, [num("A1", 5)])) }] })));
  assert.equal((await add(at, "乙")).reason, "name", "a sheet of that name has come");
  const made = await add(at, "丙");
  assert.deepEqual([made.ok, made.sheet, made.sheets.map(({ name }) => name)], [true, 2, ["甲", "乙", "丙"]], "after the last one there is now");
  assert.notEqual(made.was, version);
  await same(at, "over another program's write");
  // written once more by it: the step is of a file that is gone
  await fs.writeFile(at.file, zipBuffer(book(one)));
  assert.equal((await at.step(made.back)).reason, "moved-on");
  assert.deepEqual(await namesOf(at), ["甲"]);
  // and in the moment between the working out and the write
  let once = true;
  at.hooks.write = async () => {
    if (once) await fs.writeFile(at.file, zipBuffer(book({ sheets: [{ name: "丁", xml: ws("") }] })));
    once = false;
  };
  const again = await add(at, "丙");
  assert.deepEqual([again.ok, again.sheets.map(({ name }) => name)], [true, ["丁", "丙"]]);
  await same(at, "written meanwhile");
  at.sheets.close();
}
stopSheetPool();
console.log("sheet-add: a sheet put in last, empty, under a name Excel takes, typed into, followed by the formula that names it, undone and on again to the very words; refused where the workbook or the name is.");
