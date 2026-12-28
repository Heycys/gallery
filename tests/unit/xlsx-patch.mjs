import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PatchError, checkPatch, lockedAt, patchBook, readBookFacts, readSheetFacts, reasonAt, reasonsOf, spliceBytes, splicesFrom, splicesOf, undoSplices } from "../../src/formats/xlsx/patch/index.mjs";
import { patchChain } from "../../src/formats/xlsx/patch/chain.mjs";
import { createSheetPatch } from "../../src/formats/xlsx/patch/sheet.mjs";
import { PART_MOST } from "../../src/formats/xlsx/patch/facts.mjs";
import { createPlaces, placesInOrder } from "../../src/formats/xlsx/patch/places.mjs";
import { openStyles } from "../../src/formats/xlsx/patch/styles.mjs";
import { patchCalcId, patchSheets } from "../../src/formats/xlsx/patch/workbook.mjs";
import { openSplice, spliceZip, splicedSource } from "../../src/transfer/zip-splice.mjs";
import { MAIN, REL, STYLES, XML, book, fx, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { CODES_NOT_OPENED, CODES_READ_OTHERWISE, CODES_TAKEN } from "../fixtures/xlsx/edit/codes.mjs";
import { heavy } from "../fixtures/xlsx/edit/heavy.mjs";
import { EDITS, EDIT_DIR, applyEdit } from "../fixtures/xlsx/edit/edits.mjs";
import { rngOf } from "../fixtures/xlsx/generate.mjs";
import { EXCEL_DIR, SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";
import { LIMITS, textOf } from "../../src/formats/xlsx/index.mjs";
import { readStrings } from "../../src/formats/xlsx/strings.mjs";
import { applied, cellsOf, entriesOf, nameOf, opened, packageOf, patched, placeOf, sourceOf } from "../fixtures/xlsx/patched.mjs";
import { writersZip, zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";

// Cells of a workbook changed in place (src/formats/xlsx/patch; docs/folders.md "Editing a workbook"): only the cells asked for are
// written, in the parts that have to change, and every other part is the same packed bytes; what cannot be made whole is refused with
// what it is and nothing is written; every change is undone to the same words. Held to the list of edits Excel itself opened
// (tests/fixtures/xlsx/edit), to workbooks as other writers make them, and to 500 changes at random.

const SHEET1 = "xl/worksheets/sheet1.xml";
const { bold, percent } = { bold: { bold: true }, percent: { number: "0%" } };
/** "C2" and what to do with it: a number, a text, true, { formula, result }, { result }, { error }, null (emptied), each with `format`. */
const cell = (address, value, format) => {
  const kind =
    value === undefined ? {}
      : value === null ? { kind: "empty" }
        : typeof value === "object" && "error" in value ? { kind: "error", value: value.error }
          : typeof value === "object" ? { kind: "formula" in value ? "formula" : "result", ...("formula" in value ? { value: value.formula } : {}), result: value.result === null || value.result === undefined ? null : resultOf(value.result) }
            : resultOf(value);
  return { ...placeOf(address), ...kind, ...(format ? { format } : {}) };
};
const resultOf = (value) => (typeof value === "number" ? { kind: "number", value } : typeof value === "boolean" ? { kind: "bool", value } : /^#[A-Z]/.test(value) ? { kind: "error", value } : { kind: "text", value });
const one = (cells, part = SHEET1) => ({ sheets: [{ part, cells }] });
const reasonOf = async (work) => {
  try {
    await work();
  } catch (error) {
    assert.ok(error instanceof PatchError && error.code === "patch", String(error.stack));
    return [error.reason, error.detail];
  }
  return [null, null];
};
/** A sheet's rows changed, without a workbook round them: the new rows. */
const rowsOf = async (rows, cells, { head = "", tail = "", styles = null, cut = Infinity } = {}) => {
  const bytes = Buffer.from(rows.startsWith("<?xml") || rows.startsWith("\ufeff") ? rows : ws(rows, { head, tail }));
  const reader = createSheetPatch({ cells, ...(styles ?? {}) });
  for (let at = 0; at < bytes.length; at += cut) reader.write(bytes.subarray(at, Math.min(bytes.length, at + cut)));
  const { splices } = reader.end();
  const out = spliceBytes(bytes, splices);
  assert.equal(Buffer.from(spliceBytes(out, undoSplices(splices))).toString(), bytes.toString(), "undone to the same words");
  return Buffer.from(out).toString();
};
const textFrom = (bytes) => Buffer.from(bytes).toString("utf8");
const dataOf = (xml) => /<sheetData\/?>(?:([\s\S]*)<\/sheetData>)?/.exec(xml)[1] ?? "";
const rowsAre = async (rows, cells, expected, about, options) => assert.equal(dataOf(await rowsOf(rows, cells, options)), expected, about);

// ---------- the list of edits Excel opened: the parts it takes, their words, everything else as it was ----------
const FORMATS = { percent: { number: 9 }, date: { number: 14 }, bold };
/** The steps of one edit (tests/fixtures/xlsx/edit/edits.mjs) as a change; `left`: the steps that are not one. */
function changeOf(edit, partOf) {
  const sheets = new Map();
  let add = null;
  let left = 0;
  const put = (full, value, format) => {
    const [, name, address] = /^(.*)!([A-Z]+\d+)$/.exec(full);
    if (!sheets.has(name)) sheets.set(name, new Map());
    sheets.get(name).set(address, cell(address, value, format));
  };
  for (const step of edit.steps) {
    if (step.set) put(step.set, step.clear ? null : step.formula !== undefined ? { formula: step.formula } : step.error ? { error: step.error } : step.text ?? step.bool ?? step.v, FORMATS[step.format]);
    else if (step.uncache) for (const each of step.uncache) put(each, { result: null });
    else if (step.cache) for (const [each, result] of Object.entries(step.cache)) put(each, { result });
    else if (step.addSheet) add = { name: step.addSheet };
    else if (step.raw || step.xml) left += 1;
  }
  return { change: { sheets: [...sheets].map(([name, cells]) => ({ part: partOf(name), cells: [...cells.values()] })), add }, left };
}
// What the list writes and this does otherwise, on purpose: how a text's space is said, where a new style goes, a sheet's own part.
const OTHERWISE = {
  "11-styles-added": [SHEET1, "xl/styles.xml"],
  "13-texts": [SHEET1],
  "14-kinds": [SHEET1],
  "16-new-cells": [SHEET1],
  "17-merged-anchor": [SHEET1],
  "18-protected-unlocked": ["xl/worksheets/sheet3.xml"],
  "46-strict-new-cells": [SHEET1, "xl/styles.xml"],
};
const REFUSALS = {
  "19-protected-locked": ["locked", "A1"],
  "27-table-header-part-not": ["table-header", "B1"],
  "28-pivot-cell-written": ["pivot", "B4"],
  "30-vm-cell-replaced": ["rich", "A1"],
  "33-formula-with-equals": ["value", "F3"],
};
/**
 * What Excel showed of the same edit (edit/answers): every cell that is no formula and none an array fills reads so in `bytes`, and
 * every formula is one. How many were held to it.
 */
async function asExcelSaw(name, bytes) {
  const answer = JSON.parse(fs.readFileSync(path.join(EDIT_DIR, "answers", `${name}.json`), "utf8"));
  assert.equal(answer.opens, true, `${name}: Excel opened it`);
  const pkg = await opened(bytes);
  const { book: made } = await readBookFacts(pkg);
  const strings = await readStrings(pkg, made.strings, LIMITS);
  let held = 0;
  for (const seen of answer.sheets) {
    const { cells } = await cellsOf(bytes, made.sheets.find((sheet) => sheet.name === seen.name).part);
    for (const each of seen.cells) {
      const here = cells.get(each.a);
      const about = `${name}: ${seen.name}!${each.a}, Excel saw ${JSON.stringify(each)}`;
      if (each.array || each.spill || (here?.formula === undefined && !each.f && each.t === "error")) continue;
      assert.equal(here?.formula !== undefined, Boolean(each.f), about);
      if (each.f) continue;
      const value = here?.kind === "shared" ? textOf(strings, here.value) : here?.kind === "bool" ? here.value === 1 : here?.kind === "date" ? Date.parse(`${here.value.slice(0, 10)}T00:00:00Z`) / 86400000 + 25569 : here?.value ?? null; // (a Strict workbook's dates are written out)
      assert.equal(typeof value === "string" ? value.replace(/\r\n?/g, "\n") : value, typeof each.v === "string" ? each.v.replace(/\r\n?/g, "\n") : each.v, about);
      held += 1;
    }
  }
  return held;
}
{
  let same = 0;
  let refused = 0;
  let held = 0;
  for (const edit of EDITS) {
    const { parts, original } = applyEdit(edit);
    const facts = await readBookFacts(await opened(original));
    assert.deepEqual([facts.refused, facts.structure], [null, false]);
    const { change, left } = changeOf(edit, (name) => facts.book.sheets.find((sheet) => sheet.name === name).part);
    if (REFUSALS[edit.name]) {
      const [reason, detail] = await reasonOf(() => patched(original, change));
      assert.deepEqual([reason, detail.row === undefined ? null : nameOf(detail)], REFUSALS[edit.name], edit.name);
      refused += 1;
      continue;
    }
    const { bytes, made } = await patched(original, change);
    const before = await entriesOf(original);
    const after = await entriesOf(bytes);
    for (const [name, entry] of before) if (!made.changed.has(name) && after.has(name)) assert.ok(after.get(name).span.equals(entry.span), `${edit.name}: ${name} as it was`);
    if (change.sheets.length === 0 && !change.add) assert.ok(bytes.equals(original), `${edit.name}: no change, the same file`);
    if (left || edit.refused) continue; // made another way there, or to show what Excel does not open
    if (!change.add) held += await asExcelSaw(edit.name, bytes);
    // the calculation chain and calcId are the patch's own to look after: what the list does to them it does by hand
    const own = (name) => /calcChain|workbook\.xml|Content_Types/.test(name) && !edit.steps.some((step) => step.calc === 'calcId="1"');
    if (!change.add) {
      for (const [name, entry] of after) {
        if (own(name) || OTHERWISE[edit.name]?.includes(name) || /22-|36-|47-/.test(edit.name)) continue;
        const theirs = parts.get(name);
        assert.equal(await entry.text(), typeof theirs === "string" ? theirs : theirs.toString("utf8"), `${edit.name}: ${name} as in the file Excel opened`);
        same += 1;
      }
    }
    // and undone: every part's words as they were
    const back = await entriesOf((await applied(bytes, made.undo)).bytes);
    assert.deepEqual([...back.keys()].sort(), [...before.keys()].sort());
    for (const [name, entry] of before) if (made.changed.has(name) || made.removed.includes(name)) assert.equal(await back.get(name).text(), await entry.text(), `${edit.name}: ${name} undone`);
  }
  assert.ok(same > 600 && held > 2500 && refused === Object.keys(REFUSALS).length, `${same} parts compared, ${held} cells held to Excel, ${refused} edits refused`);
  // the two the list makes in its own way: a macro-enabled workbook, a sheet with its elements prefixed
  const macro = fs.readFileSync(path.join(EXCEL_DIR, "macro.xlsm"));
  const [{ part }] = (await readBookFacts(await opened(macro))).book.sheets;
  const formulas = [...(await cellsOf(macro, part)).cells].filter(([, each]) => each.formula !== undefined).map(([name]) => cell(name, { result: null }));
  assert.ok(await asExcelSaw("44-macro-edited", (await patched(macro, one([cell("B2", 50), ...formulas], part))).bytes));
  const stub = fs.readFileSync(path.join(SAMPLES_DIR, "macro-stub.xlsm")); // (one with a part that stands for its macros)
  const edited = await entriesOf((await patched(stub, one([cell("B2", 50)]))).bytes);
  assert.ok(edited.get("xl/vbaProject.bin").span.equals((await entriesOf(stub)).get("xl/vbaProject.bin").span), "never opened, the same bytes");
  assert.ok(await asExcelSaw("47-prefixed-edited", (await patched(fs.readFileSync(path.join(SAMPLES_DIR, "prefixed-elements.xlsx")), one([cell("B1", 77), cell("Z1", "新")]))).bytes));
}
const BASE = fs.readFileSync(path.join(EDIT_DIR, "base.xlsx"));
{
  // the parts a change takes: the sheet; with a formula's result the workbook part too; with a formula gone the chain
  const changed = async (cells) => [...(await patched(BASE, one(cells))).made.changed.keys()].sort();
  assert.deepEqual(await changed([cell("C2", 100)]), [SHEET1]);
  assert.deepEqual(await changed([cell("C2", 4)]), [], "a number that is there already");
  assert.deepEqual(await changed([cell("C2", 100), cell("E2", { result: 250 })]), ["xl/workbook.xml", SHEET1]);
  assert.deepEqual(await changed([cell("H3", 7)]), ["xl/calcChain.xml", "xl/workbook.xml", SHEET1]);
  assert.deepEqual(await changed([cell("C2", undefined, bold)]), ["xl/styles.xml", SHEET1]);
  // a cell only looked at says its format, and what it holds
  const { made } = await patched(BASE, one([cell("O2"), cell("V3"), cell("C20"), cell("C3"), cell("H2")]));
  assert.deepEqual([made.changed.size, made.cells[0].map((each) => each.formula.was)], [0, [false, false, false, false, true]]);
  assert.ok(made.cells[0].slice(0, 3).every((each) => each.style > 0) && made.cells[0][3].style === 0, "its own, its column's, its row's, none");
}

// ---------- a cell's writing ----------
const A1 = row(1, [num("A1", 1), num("C1", 3, 2)]);
await rowsAre(A1, [cell("A1", 2.5)], row(1, [num("A1", 2.5), num("C1", 3, 2)]), "a number");
await rowsAre(A1, [cell("C1", "a & <b> \"q\"")], row(1, [num("A1", 1), '<c r="C1" s="2" t="inlineStr"><is><t>a &amp; &lt;b&gt; "q"</t></is></c>']), "a text keeps the cell's format");
await rowsAre(A1, [cell("C1", " x\n")], row(1, [num("A1", 1), '<c r="C1" s="2" t="inlineStr"><is><t xml:space="preserve"> x\n</t></is></c>']), "space at its ends kept");
await rowsAre(A1, [cell("A1", "_x0041_\u0001\r\n\ud800")], row(1, ['<c r="A1" t="inlineStr"><is><t>_x005F_x0041__x0001__x000D_\n_xD800_</t></is></c>', num("C1", 3, 2)]), "what XML cannot hold is written as Excel writes it");
await rowsAre(A1, [cell("A1", true), cell("B1", { error: "#N/A" })], row(1, ['<c r="A1" t="b"><v>1</v></c>', '<c r="B1" t="e"><v>#N/A</v></c>', num("C1", 3, 2)]), "true and an error, one cell put between");
await rowsAre(A1, [cell("A1", null), cell("C1", null), cell("D1", null)], row(1, ['<c r="C1" s="2"/>']), "emptied: a format stays, a cell without one goes");
await rowsAre(A1, [cell("B1", { formula: "A1&\"<\"", result: "1<" })], row(1, [num("A1", 1), '<c r="B1" t="str"><f>A1&amp;"&lt;"</f><v>1&lt;</v></c>', num("C1", 3, 2)]), "a formula with its result");
await rowsAre(A1, [cell("B1", { formula: "A1" })], row(1, [num("A1", 1), '<c r="B1"><f>A1</f></c>', num("C1", 3, 2)]), "and without");
await rowsAre(A1, [cell("A1", -0), cell("B1", 1e21), cell("D1", 0.1 + 0.2)], row(1, [num("A1", 0), '<c r="B1"><v>1E+21</v></c>', num("C1", 3, 2), num("D1", 0.30000000000000004)]), "a number by the shortest writing that reads back");
{
  const formula = row(1, [fx("A1", "B1*2", 4, { style: 3 }), '<c r="B1"><f t="shared" ca="1" ref="B1:B2" si="0">C1</f><v>2</v></c>', '<c r="C1" t="str" x="keep"><f xml:space="preserve"> D1 </f><v>x</v></c>']);
  await rowsAre(formula, [cell("A1", { result: 5 }), cell("B1", { result: null }), cell("C1", { result: false })],
    row(1, [fx("A1", "B1*2", 5, { style: 3 }), '<c r="B1"><f t="shared" ca="1" ref="B1:B2" si="0">C1</f></c>', '<c r="C1" t="b" x="keep"><f xml:space="preserve"> D1 </f><v>0</v></c>']), "a result alone: the formula as it is written");
}
await rowsAre('<row r="1" spans="1:3" ht="20" customHeight="1">' + num("A1", 1) + "</row>", [cell("C1", 1), cell("D2", 2)], '<row r="1" spans="1:3" ht="20" customHeight="1">' + num("A1", 1) + num("C1", 1) + "</row>" + row(2, [num("D2", 2)]), "spans that hold still stand");
await rowsAre('<row r="1" spans="1:3" ht="20">' + num("A1", 1) + "</row>", [cell("D1", 1)], '<row r="1" ht="20">' + num("A1", 1) + num("D1", 1) + "</row>", "and go where they do not");
await rowsAre('<row r="3" s="5" customFormat="1"/><row r="5" s="6"/>', [cell("A1", 1), cell("B3", 2), cell("B4", 3), cell("B5", 4), cell("A9", 5)],
  row(1, [num("A1", 1)]) + '<row r="3" s="5" customFormat="1">' + num("B3", 2, 5) + "</row>" + row(4, [num("B4", 3, 7)]) + '<row r="5" s="6">' + num("B5", 4, 7) + "</row>" + row(9, [num("A9", 5)]),
  "new rows in their places; a new cell takes its row's format, else its column's", { head: '<cols><col min="2" max="4" width="9" style="7"/></cols>' });
await rowsAre("", [cell("B2", 1)], row(2, [num("B2", 1)]), "a sheet with nothing in it");
{
  const out = await rowsOf(`${XML}<worksheet xmlns="${MAIN}"><dimension ref="B2:C3"/><sheetData/></worksheet>`, [cell("E1", 1), cell("A9", null)]);
  assert.equal(out, `${XML}<worksheet xmlns="${MAIN}"><dimension ref="B1:E3"/><sheetData>${row(1, [num("E1", 1)])}</sheetData></worksheet>`, "the dimension grows over a new cell, not over nothing");
}

// ---------- as other writers write: a prefix, no places, a mark, CDATA and comments ----------
{
  const prefixed = (rows) => `${XML}<x:worksheet xmlns:x="${MAIN}"><x:sheetData>${rows}</x:sheetData></x:worksheet>`;
  assert.equal(await rowsOf(prefixed('<x:row r="2"><x:c r="A2" s="1"><x:v>1</x:v></x:c></x:row>'), [cell("A2", 5), cell("B2", "字"), cell("C2", { formula: "A2" }), cell("A3", 6)]),
    prefixed('<x:row r="2"><x:c r="A2" s="1"><x:v>5</x:v></x:c><x:c r="B2" t="inlineStr"><x:is><x:t>字</x:t></x:is></x:c><x:c r="C2"><x:f>A2</x:f></x:c></x:row><x:row r="3"><x:c r="A3"><x:v>6</x:v></x:c></x:row>'), "the file's prefix");
}
{
  const bare = "<row><c><v>1</v></c><c><v>2</v></c><c/><c><v>4</v></c></row><row/><row><c><v>9</v></c></row>";
  await rowsAre(bare, [cell("B1", 7)], bare.replace("<c><v>2</v></c>", '<c r="B1"><v>7</v></c>'), "a cell with no place gets it as it is changed");
  await rowsAre(bare, [cell("A1", null)], bare.replace("<c><v>1</v></c>", '<c r="A1"/>'), "one the next is counted from stays, empty");
  await rowsAre(bare, [cell("B2", 5), cell("A5", 6)], bare.replace("<row/>", '<row><c r="B2"><v>5</v></c></row>') + row(5, [num("A5", 6)]), "rows by their order");
}
await rowsAre('\n <!-- <row r="1"> -->' + row(1, ["<c r='A1' t = 'str'><f><![CDATA[1<2]]></f><v>TRUE</v></c>"]), [cell("A1", { result: 1 })], '\n <!-- <row r="1"> -->' + row(1, ['<c r="A1"><f><![CDATA[1<2]]></f><v>1</v></c>']), "a comment is no row; a formula stays as it is written");
{
  // the same however the bytes come, and a mark at the start is no part of the words
  const { parts } = applyEdit(EDITS[0]);
  const xml = `\ufeff${parts.get(SHEET1).toString("utf8")}`;
  const cells = [cell("C2", 100), cell("E2", { result: null }), cell("I2", 5), cell("A17", "新"), cell("F3", null)];
  const whole = await rowsOf(xml, cells);
  assert.ok(whole.startsWith("\ufeff<?xml") && /<c r="I3"[^>]*><f t="shared" ref="I2:I6" si="\d+">C3\+1<\/f>/.test(whole));
  for (const cut of [1, 2, 3, 61, 4096]) assert.equal(await rowsOf(xml, cells, { cut }), whole, `${cut} bytes at a time`);
}

// ---------- a shared formula whose first cell is given something else ----------
{
  const shared = (address, text = null, extra = "") => `<c r="${address}"><f t="shared"${text === null ? "" : ' ref="B1:C2"'} si="4"${extra}${text === null ? "/>" : `>${text}</f>`}<v>1</v></c>`;
  const group = row(1, [shared("B1", "A1+$A$1&amp;Sheet2!A:A"), shared("C1")]) + row(2, [shared("B2"), shared("C2", null, ' ca="1"')]);
  await rowsAre(group, [cell("B1", 5)], row(1, [num("B1", 5), '<c r="C1"><f t="shared" ref="B1:C2" si="4">B1+$A$1&amp;Sheet2!B:B</f><v>1</v></c>']) + row(2, [shared("B2"), shared("C2", null, ' ca="1"')]), "the next of its group has it now, moved");
  await rowsAre(group, [cell("B1", null), cell("C1", 1), cell("B2", { formula: "1" })], row(1, [num("C1", 1)]) + row(2, ['<c r="B2"><f>1</f></c>', '<c r="C2"><f t="shared" ref="B1:C2" si="4" ca="1">B2+$A$1&amp;Sheet2!B:B</f><v>1</v></c>']), "over the ones that go with it");
  await rowsAre(group, ["B1", "C1", "B2", "C2"].map((each) => cell(each, 1)), row(1, [num("B1", 1), num("C1", 1)]) + row(2, [num("B2", 1), num("C2", 1)]), "none left: gone");
  await rowsAre(group, [cell("B1", 5), cell("C1", { result: 8 })], row(1, [num("B1", 5), '<c r="C1"><f t="shared" ref="B1:C2" si="4">B1+$A$1&amp;Sheet2!B:B</f><v>8</v></c>']) + row(2, [shared("B2"), shared("C2", null, ' ca="1"')]), "with its result written at once");
  await rowsAre(group, [cell("C2", 5)], group.replace(shared("C2", null, ' ca="1"'), num("C2", 5)), "another of its cells: the formula stays where it is");
  // two groups with one number, one after the other: the first one's formula never goes into the second
  const twice = row(1, [shared("B1", "A1")]) + row(5, [shared("B5", "A9"), shared("C5")]);
  await rowsAre(twice, [cell("B1", 5)], twice.replace(shared("B1", "A1"), num("B1", 5)));
  const pair = (text) => row(1, [`<c r="A1"><f t="shared" ref="A1:B2" si="0">${text}</f></c>`, '<c r="B1"><f t="shared" si="0"/></c>']);
  await rowsAre(pair("XFD1"), [cell("A1", 1)], row(1, [num("A1", 1), '<c r="B1"><f t="shared" ref="A1:B2" si="0">A1</f></c>']), "an address past the sheet's end goes round to the other, as Excel reads it there");
  assert.deepEqual((await reasonOf(() => rowsOf(pair("A1+"), [cell("A1", 1)])))[0], "shared", "one that cannot be read is not handed on");
}

// ---------- the calculation chain ----------
{
  const chain = (entries) => Buffer.from(`<calcChain xmlns="${MAIN}">${entries}</calcChain>`);
  const without = async (entries, gone) => {
    const bytes = chain(entries);
    const { splices, empty } = await patchChain([bytes.subarray(0, 40), bytes.subarray(40)], gone);
    assert.equal(Buffer.from(spliceBytes(spliceBytes(bytes, splices), undoSplices(splices))).toString(), bytes.toString());
    return [Buffer.from(spliceBytes(bytes, splices)).toString().slice(chain("").length - "</calcChain>".length, -"</calcChain>".length), empty];
  };
  const at = (sheet, ...addresses) => [{ sheet, cells: addresses.map(placeOf).map((place) => [place.row, place.col]) }];
  assert.deepEqual(await without('<c r="A1" i="1" l="1"/><c r="B1" i="1"/><c r="A1" i="2"/>', at(1, "A1")), ['<c r="B1" i="1"/><c r="A1" i="2"/>', false]);
  assert.deepEqual(await without('<c r="A1" i="1"/><c r="B1"/><c r="C1"/><c r="A1" i="2"/><c r="B1"/>', at(1, "A1")), ['<c i="1" r="B1"/><c r="C1"/><c r="A1" i="2"/><c r="B1"/>', false], "the sheet an entry left unsaid is said by the next");
  assert.deepEqual(await without('<c r="A1" i="1"/><c r="B1"/><c r="C1" i="2"/><c r="B1"/>', at(1, "A1", "B1")), ['<c r="C1" i="2"/><c r="B1"/>', false]);
  assert.deepEqual(await without('<c r="A1" i="3" a="1"/><c r="A1" s="1"></c>', at(3, "A1")), ["", true], "every entry of a cell; none left");
  assert.deepEqual(await without('<c r="A9" i="1" l="1"/><c r="C9" i="1" s="1"/><c r="C8" i="1" s="1"/>', at(1, "A9")), ['<c r="C9" i="1"/><c r="C8" i="1" s="1"/>', false], "the chain never begins with a child: Excel would not open it");
  assert.deepEqual(await without('<c r="A9" i="1" l="1"/><c s="1" r="C9"/>', at(1, "A9")), ['<c i="1" r="C9"/>', false]);
  assert.deepEqual(await without('<c r="A9" i="1" l="1"/><c r="A4" i="1"/><c r="C4" i="1" s="1"/>', at(1, "A4")), ['<c r="A9" i="1" l="1"/><c r="C4" i="1" s="1"/>', false], "further on it may be one");
  assert.deepEqual(await without('<c r="A1" i="3"/>', at(4, "A1")), ['<c r="A1" i="3"/>', false]);
}

// ---------- what a cell is that is not changed ----------
const STYLED = STYLES.replace('<xf numFmtId="22"', '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyProtection="1"><protection locked="0"/></xf><xf numFmtId="22"');
const FREE = openStyles(Buffer.from(STYLED));
const free = [...Array(FREE.count).keys()].filter((xf) => FREE.unlocked(xf));
assert.equal(free.length, 1);
{
  const arrays = row(1, ['<c r="A1"><f t="array" ref="A1:A2">B1:B2</f><v>1</v></c>', '<c r="C1" cm="1"><f t="array" ref="C1">SUM(B1:B2*2)</f><v>2</v></c>', '<c r="E1"><f t="dataTable" ref="E1:F2" r1="B1"/><v>3</v></c>', '<c r="H1" t="e" vm="1"><v>#VALUE!</v></c>']) + row(2, [num("A2", 5)]);
  const why = (cells, options) => reasonOf(() => rowsOf(arrays, cells, options));
  assert.deepEqual(await why([cell("A1", 1)]), ["array", { row: 0, col: 0, kind: "array", area: [0, 0, 1, 0] }]);
  assert.deepEqual((await why([cell("A2", 1)]))[0], "array");
  assert.deepEqual((await why([cell("A2", null)]))[0], "array");
  assert.deepEqual(await why([cell("F2", 1)]), ["array", { row: 1, col: 5, kind: "dataTable", area: [0, 4, 1, 5] }], "a cell of its area the file does not even have");
  assert.deepEqual((await why([cell("H1", 1)]))[0], "rich");
  assert.deepEqual((await why([cell("B9", { result: 1 })]))[0], "no-formula");
  assert.deepEqual((await why([cell("B9", { result: null })]))[0], "no-formula");
  assert.deepEqual((await why([cell("H1", { result: null })]))[0], "no-formula");
  await rowsAre(arrays, [cell("C1", 7)], arrays.replace(/<c r="C1".*?<\/c>/, num("C1", 7)), "an array formula that is one cell is a formula like another (a new Excel writes most of its own so)");
  await rowsAre(arrays, [cell("A1", { result: null }), cell("A2", { result: null }), cell("F2", { result: 6 })], arrays.replace("</f><v>1</v>", "</f>").replace(num("A2", 5), '<c r="A2"/>' + num("F2", 6)), "their results are written like any other's");
  const merged = { tail: '<mergeCells count="1"><mergeCell ref="A5:B6"/></mergeCells>' };
  assert.deepEqual(await reasonOf(() => rowsOf(row(5, [num("A5", 1)]), [cell("B6", 1)], merged)), ["merged", { row: 5, col: 1, area: [4, 0, 5, 1] }]);
  await rowsAre(row(5, [num("A5", 1)]), [cell("A5", 2), cell("B5", null)], row(5, [num("A5", 2)]), "its first cell is a cell like another", merged);
  // a protected sheet: only what is not locked, by the cell's own format or by the one it would take
  const guarded = (more = "") => ({ tail: `<sheetProtection sheet="1"${more}/>`, styles: { unlocked: FREE.unlocked, restyle: FREE.restyle } });
  const form = row(1, [num("A1", 1), num("B1", 2, free[0])]);
  assert.deepEqual((await reasonOf(() => rowsOf(form, [cell("A1", 5)], guarded())))[0], "locked");
  assert.deepEqual((await reasonOf(() => rowsOf(form, [cell("C1", 5)], guarded())))[0], "locked", "a new cell is locked as its row and column are");
  await rowsAre(form, [cell("B1", 5), cell("A1", { result: 1 })].slice(0, 1), row(1, [num("A1", 1), num("B1", 5, free[0])]), "one that is not", guarded());
  assert.deepEqual((await reasonOf(() => rowsOf(form, [cell("B1", undefined, bold)], guarded())))[0], "locked", "its format is not");
  assert.equal((await reasonOf(() => rowsOf(form, [cell("B1", undefined, bold)], guarded(' formatCells="0"'))))[0], null, "unless the sheet lets it");
}
{
  // what no cell holds
  const why = async (value, format) => (await reasonOf(() => rowsOf(A1, [cell("A1", value, format)])))[0];
  for (const value of [NaN, Infinity, 5e-324, { error: "#溢出!" }, { formula: "" }, { formula: "=A1" }]) assert.equal(await why(value), "value", JSON.stringify(value));
  assert.equal(await why("字".repeat(32768)), "long");
  assert.equal(await why({ formula: "1+".repeat(4096) + "1" }), "long");
  assert.equal(await why("字".repeat(32767)), null);
  for (const [cells, about] of [[[cell("A1", 1), cell("A1", 2)], "one cell twice"], [[{ row: 1048576, col: 0, kind: "empty" }], "past the last row"], [[{ row: 0, col: 16384, kind: "empty" }], "past the last column"], [[{ row: 0, col: 0, kind: "date", value: 1 }], "a kind there is not"]]) {
    assert.equal((await reasonOf(() => rowsOf(A1, cells)))[0], "value", about);
  }
}
for (const [reason, xml, about] of [
  ["order", ws(row(2, [num("A2", 1)]) + row(1, [num("A1", 1)])), "rows out of order"],
  ["order", ws(row(1, [num("B1", 1), num("A1", 1)])), "cells out of order"],
  ["order", ws(row(1, [num("A1", 1), num("A1", 1)])), "a cell twice"],
  ["order", ws(row(1, [num("A2", 1)])), "a cell that says another row"],
  ["order", ws('<row r="0"/>'), "a row that is none"],
  ["markup", ws('<mc:AlternateContent><mc:Choice><row r="1"/></mc:Choice></mc:AlternateContent>'), "rows inside something else"],
  ["markup", ws(row(1, ['<c r="A1"><new/><v>1</v></c>'])), "a cell with something in it nobody here knows"],
  ["markup", `${XML}<worksheet xmlns="${MAIN}"></worksheet>`, "no cells at all"],
  ["markup", ws(row(1, [num("A1", 1)])).slice(0, -20), "cut off"],
  ["markup", `<!DOCTYPE x>${ws("")}`, "a document type"],
  ["kind", `${XML}<chartsheet xmlns="${MAIN}"/>`, "not a worksheet"],
  ["encoding", ws("").replace("UTF-8", "GB18030"), "another encoding"],
]) assert.equal((await reasonOf(() => rowsOf(`<?xml version="1.0"?>${xml.replace(/^<\?xml version="1.0" encoding="UTF-8" standalone="yes"\?>/, "")}`.replace('<?xml version="1.0"?><?xml', "<?xml"), [cell("A1", 1)])))[0], reason, about);

// ---------- formats ----------
{
  const styles = openStyles(Buffer.from(STYLED));
  const before = styles.count;
  const percentXf = styles.restyle(0, percent);
  assert.equal(styles.restyle(0, percent), percentXf, "asked for again: the same one");
  const plain = styles.restyle(percentXf, { number: 0 });
  assert.deepEqual([styles.restyle(plain, percent), styles.restyle(percentXf, { number: "General" })], [percentXf, plain], "there and back again: no more of them");
  assert.equal(styles.restyle(0, { bold: false, italic: false }), 0, "no change, none added");
  const both = styles.restyle(styles.restyle(0, { italic: true }), bold);
  const neither = styles.restyle(both, { bold: false, italic: false });
  assert.deepEqual([styles.restyle(neither, { bold: true, italic: true }), styles.restyle(styles.restyle(both, { bold: false }), { italic: false })], [both, neither]);
  assert.equal(styles.restyle(0, { bold: true, italic: true }), both, "the same format by another way");
  const dated = styles.restyle(free[0], { number: 'yyyy"年"m"月"' });
  assert.ok(styles.unlocked(dated) && !styles.unlocked(percentXf), "what a cell may be stays with its format");
  const out = Buffer.from(spliceBytes(Buffer.from(STYLED), styles.splices())).toString();
  assert.ok(out.includes(`<cellXfs count="${styles.count}">`) && styles.count > before);
  assert.match(out, /<numFmt numFmtId="\d+" formatCode="yyyy&quot;年&quot;m&quot;月&quot;"\/><\/numFmts>/);
  for (const xf of [...Array(before).keys()]) assert.equal(openStyles(Buffer.from(out)).unlocked(xf), FREE.unlocked(xf), "every number means what it did");
  const again = openStyles(Buffer.from(out));
  assert.deepEqual([again.restyle(0, percent), again.restyle(0, { bold: true, italic: true }), again.restyle(free[0], { number: 'yyyy"年"m"月"' }), splicesOf(again.splices())], [percentXf, both, dated, []], "found in the file it made");
  for (const number of ["", "[红色]0", '"open', "0;0;0;@;0", "0.00E", "hello", "\\", "0\u0001", 999, -1, 1.5, "x".repeat(256), "[$¥-804]#,##0[$€-407]", ...CODES_NOT_OPENED, ...CODES_READ_OTHERWISE]) assert.equal((await reasonOf(() => styles.restyle(0, { number })))[0], "value", String(number));
  for (const number of ["0.00", "#,##0", "0.0%", "yyyy-mm-dd", 'yyyy"年"m"月"d"日"', "h:mm:ss AM/PM", "[h]:mm:ss", "@", '"¥"#,##0.00;[Red]"¥"\\-#,##0.00', "\\$#,##0_);[Red]\\(\\$#,##0\\)", '_ * #,##0.00_ ;_ * -#,##0.00_ ;_ * "-"??_ ;_ @_ ', "# ?/?", "0.00E+00", 14, 22, ...CODES_TAKEN]) assert.equal((await reasonOf(() => styles.restyle(0, { number })))[0], null, String(number));
  assert.equal((await reasonOf(() => styles.restyle(9999, bold)))[0], "styles", "a format the file does not have");
  // where the words stand across: that attribute alone, the others of <alignment> and what stands beside it as they are written
  const xfOf = (inside, more = "") => `<xf numFmtId="4" fontId="1" xfId="0"${more}${inside ? `>${inside}</xf>` : "/>"}`;
  const alignedAs = (inside, align, more) => {
    const text = `<styleSheet xmlns="${MAIN}"><fonts><font/><font><b/></font></fonts><cellXfs>${xfOf(inside, more)}</cellXfs></styleSheet>`;
    const opened = openStyles(Buffer.from(text));
    const index = opened.restyle(0, { align });
    const after = Buffer.from(spliceBytes(Buffer.from(text), opened.splices())).toString();
    assert.equal(after.startsWith(text.slice(0, text.indexOf("</cellXfs>"))), true, "what was there as it was");
    return index === 0 ? null : after.slice(text.indexOf("</cellXfs>"), after.indexOf("</cellXfs>"));
  };
  const applied = ' applyAlignment="1"';
  for (const [inside, align, wanted, more = "", then = `${applied}${more}`] of [
    ["", "center", '<alignment horizontal="center"/>'],
    ['<protection locked="0"/><extLst/>', "right", '<alignment horizontal="right"/><protection locked="0"/><extLst/>', ' applyProtection="1"'],
    ['<alignment horizontal="center" vertical="center" wrapText="1"/>', "left", '<alignment horizontal="left" vertical="center" wrapText="1"/>', applied, applied],
    ["<alignment vertical='top' horizontal='left' indent=\"2\"></alignment><protection/>", "auto", "<alignment vertical='top' indent=\"2\"></alignment><protection/>"],
    ['<alignment horizontal="center"/>', "auto", "", applied, applied],
    ['<alignment horizontal="fill" readingOrder="2"/>', "center", '<alignment horizontal="center" readingOrder="2"/>'],
    ['<alignment vertical="center"/>', "right", '<alignment horizontal="right" vertical="center"/>'],
  ]) assert.equal(alignedAs(inside, align, more), xfOf(wanted, then), `${inside} ${align}`);
  for (const [inside, align] of [["", "auto"], ['<alignment horizontal="general" wrapText="1"/>', "auto"], ['<alignment horizontal="right"/>', "right"], ["<alignment horizontal='center'/>", "center"]]) assert.equal(alignedAs(inside, align), null, `already so: ${inside} ${align}`);
  assert.equal((await reasonOf(() => styles.restyle(0, { align: "justify" })))[0], "value");
  const turned = styles.restyle(free[0], { align: "center", bold: true });
  assert.ok(styles.unlocked(turned) && styles.restyle(styles.restyle(turned, { align: "auto" }), { align: "center" }) === turned, "still not locked; there and back again: the same one");
  // the colour of the words: that alone in the font, where Excel writes it; none is no <color> at all, whatever way the file's own was said
  const colouredAs = (font, look, { fills = '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>', fill = 0 } = {}) => {
    const text = `<styleSheet xmlns="${MAIN}"><fonts>${font}</fonts>${fills === null ? "" : `<fills>${fills}</fills>`}<cellXfs><xf numFmtId="4" fontId="0" fillId="${fill}" applyProtection="1"><protection locked="0"/></xf></cellXfs></styleSheet>`;
    const opened = openStyles(Buffer.from(text));
    const index = opened.restyle(0, look);
    const after = Buffer.from(spliceBytes(Buffer.from(text), opened.splices())).toString();
    const own = (name) => after.slice(after.indexOf(`<${name}>`) + name.length + 2, after.indexOf(`</${name}>`));
    for (const [name, was] of [["fonts", font], ["fills", fills ?? ""]]) assert.ok(own(name).startsWith(was), `${name}: what was there as it was`);
    return index === 0 ? null : { font: own("fonts").slice(font.length), fill: fills === null ? "" : own("fills").slice(fills.length), xf: own("cellXfs").split("</xf>")[1] };
  };
  const red = '<color rgb="FFCD4A41"/>';
  for (const [font, look, wanted] of [
    ['<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>', { ink: "cd4a41" }, `<font><b/><sz val="11"/>${red}<name val="Calibri"/><family val="2"/></font>`],
    ['<font><sz val="11"/><color theme="4" tint="-0.25"/><name val="等线"/><scheme val="minor"/></font>', { ink: "cd4a41" }, `<font><sz val="11"/>${red}<name val="等线"/><scheme val="minor"/></font>`],
    ['<font><color rgb="FF112233"/><sz val="11"/></font>', { ink: null }, '<font><sz val="11"/></font>'],
    ["<font/>", { ink: "cd4a41", bold: true }, `<font><b/>${red}</font>`],
    ['<font><color indexed="10"/></font>', { ink: null }, "<font/>"],
  ]) assert.deepEqual(colouredAs(font, look), { font: wanted, fill: "", xf: '<xf numFmtId="4" fontId="1" fillId="0" applyFont="1" applyProtection="1"><protection locked="0"/>' }, `${font} ${JSON.stringify(look)}`);
  assert.deepEqual([colouredAs("<font/>", { ink: null }), colouredAs(`<font>${red}</font>`, { ink: "cd4a41" })], [null, null], "already so");
  // the ground: a plain fill added, one the file has used; none is the first fill, Excel's own; the first two of the list are never taken for a colour
  const yellow = '<fill><patternFill patternType="solid"><fgColor rgb="FFF8EAB6"/><bgColor indexed="64"/></patternFill></fill>';
  const [none, dots] = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const gradient = '<fill><gradientFill degree="90"><stop position="0"><color theme="4"/></stop></gradientFill></fill>';
  const filled = (index) => `<xf numFmtId="4" fontId="0" fillId="${index}" applyFill="1" applyProtection="1"><protection locked="0"/>`;
  for (const [look, fills, fill, added, index] of [
    [{ ground: "f8eab6" }, none + dots, 0, yellow, 2], [{ ground: "f8eab6" }, none + dots + gradient + yellow, 2, "", 3], [{ ground: "f8eab6" }, yellow + yellow, 1, yellow, 2],
    [{ ground: "f8eab6" }, none, 0, dots + yellow, 2], [{ ground: "f8eab6" }, "", 0, none + dots + yellow, 2], [{ ground: null }, none + dots + gradient, 2, "", 0],
  ]) assert.deepEqual(colouredAs("<font/>", look, { fills, fill }), { font: "", fill: added, xf: filled(index) }, `${fills} ${JSON.stringify(look)}`);
  assert.equal(colouredAs("<font/>", { ground: null }), null, "none already");
  assert.equal((await reasonOf(() => colouredAs("<font/>", { ground: "f8eab6" }, { fills: null })))[0], "styles", "no fills at all: Excel opens no such file");
  for (const look of [{ ink: "red" }, { ink: "FF0000" }, { ground: "" }, { ground: 5 }]) assert.equal((await reasonOf(() => styles.restyle(0, look)))[0], "value", JSON.stringify(look));
  // lists closed in themselves, a prefix, no number formats at all
  const small = `<x:styleSheet xmlns:x="${MAIN}"><x:fonts count="1"><x:font/></x:fonts><x:cellXfs count="1"><x:xf/></x:cellXfs></x:styleSheet>`;
  const little = openStyles(Buffer.from(small));
  assert.equal(little.restyle(0, { bold: true, number: "0.000" }), 1);
  assert.equal(Buffer.from(spliceBytes(Buffer.from(small), little.splices())).toString(), `<x:styleSheet xmlns:x="${MAIN}"><x:numFmts count="1"><x:numFmt numFmtId="164" formatCode="0.000"/></x:numFmts><x:fonts count="2"><x:font/><x:font><x:b/></x:font></x:fonts><x:cellXfs count="2"><x:xf/><x:xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/></x:cellXfs></x:styleSheet>`);
  const sided = openStyles(Buffer.from(small));
  assert.match(Buffer.from(spliceBytes(Buffer.from(small), (sided.restyle(0, { align: "right" }), sided.splices()))).toString(), /<x:xf\/><x:xf applyAlignment="1"><x:alignment horizontal="right"\/><\/x:xf>/);
  const full = openStyles(Buffer.from(small.replace(/<x:cellXfs.*<\/x:cellXfs>/, `<x:cellXfs count="64000">${"<x:xf/>".repeat(64000)}</x:cellXfs>`)));
  assert.equal((await reasonOf(() => full.restyle(0, bold)))[0], "many-formats");
}

// ---------- the workbook's own part, a sheet more ----------
{
  const workbook = (inside, root = `<workbook xmlns="${MAIN}" xmlns:r="${REL}">`) => Buffer.from(`${XML}${root}${inside}</workbook>`);
  const calc = async (inside) => {
    const bytes = workbook(inside);
    return Buffer.from(spliceBytes(bytes, await patchCalcId([bytes]))).toString().slice(workbook("").length - "</workbook>".length, -"</workbook>".length);
  };
  assert.equal(await calc('<sheets/><calcPr calcId="191029" calcMode="manual" iterate="1"/>'), '<sheets/><calcPr calcId="1" calcMode="manual" iterate="1"/>', "every other attribute as it is");
  assert.equal(await calc('<sheets/><calcPr calcMode="auto"></calcPr>'), '<sheets/><calcPr calcId="1" calcMode="auto"></calcPr>');
  assert.equal(await calc('<sheets/><calcPr calcId="1"/>'), '<sheets/><calcPr calcId="1"/>');
  assert.equal(await calc("<sheets></sheets><definedNames><definedName>1</definedName></definedNames><pivotCaches/><extLst/>"), '<sheets></sheets><definedNames><definedName>1</definedName></definedNames><calcPr calcId="1"/><pivotCaches/><extLst/>', "one put in where the format's order has it");
  const sheets = '<sheets><sheet name="A" sheetId="7" r:id="rId3"/><sheet name="B" sheetId="2" r:id="rId4"/></sheets>';
  const added = patchSheets(workbook(sheets), { name: "新 & 表", rid: "rId9" });
  assert.deepEqual([added.sheetId, added.space], [8, MAIN]);
  assert.ok(Buffer.from(spliceBytes(workbook(sheets), added.splices)).toString().includes('r:id="rId4"/><sheet name="新 &amp; 表" sheetId="8" r:id="rId9"/></sheets>'));
  assert.deepEqual((await reasonOf(() => patchSheets(workbook(sheets), { name: "b", rid: "rId9" }))), ["name", { what: "taken", name: "b" }]);
  assert.deepEqual((await reasonOf(() => patchSheets(workbook(`<workbookProtection lockStructure="1"/>${sheets}`), { name: "C", rid: "rId9" })))[0], "structure");
}
{
  // a sheet put in beside cells changed: opened, listed last, its undo without it
  const { bytes, made } = await patched(BASE, { ...one([cell("C2", 7)]), add: { name: "加的" } });
  assert.deepEqual(made.sheet, { name: "加的", part: "xl/worksheets/sheet5.xml", sheetId: 5 });
  assert.deepEqual(made.added.map((each) => each.name), ["xl/worksheets/sheet5.xml"]);
  const facts = await readBookFacts(await opened(bytes));
  assert.deepEqual(facts.book.sheets.at(-1).name, "加的");
  const { bytes: more } = await patched(bytes, one([cell("B3", "字")], "xl/worksheets/sheet5.xml"));
  assert.equal((await cellsOf(more, "xl/worksheets/sheet5.xml")).cells.get("B3").value, "字", "and written in");
  const back = await entriesOf((await applied(bytes, made.undo)).bytes);
  for (const [name, entry] of await entriesOf(BASE)) assert.equal(await back.get(name).text(), await entry.text(), name);
  assert.equal(back.has("xl/worksheets/sheet5.xml"), false);
}

// ---------- a chain with nothing left goes, with what points at it ----------
{
  const files = book({ sheets: [{ name: "S", xml: ws(row(1, [fx("A1", "1+1", 2), num("B1", 1)])) }], calc: 'calcId="191029"',
    extraFiles: [{ name: "xl/calcChain.xml", data: `${XML}<calcChain xmlns="${MAIN}"><c r="A1" i="1"/></calcChain>` }], extraTypes: '<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/>',
    extraRels: `<Relationship Id="rId70" Type="${REL}/calcChain" Target="calcChain.xml"/>` });
  const { bytes, made } = await patched(zipBuffer(files), one([cell("A1", 5)]));
  assert.deepEqual(made.removed, ["xl/calcChain.xml"]);
  const after = await entriesOf(bytes);
  assert.ok(!after.has("xl/calcChain.xml") && !/calcChain/.test(await after.get("[Content_Types].xml").text()) && !/calcChain/.test(await after.get("xl/_rels/workbook.xml.rels").text()));
  const back = await entriesOf((await applied(bytes, made.undo)).bytes);
  for (const { name, data } of files) assert.equal(await back.get(name).text(), data.toString(), `${name} back`);
  // no styles part: a format has nowhere to go, a value has
  const plain = zipBuffer(book({ sheets: [{ name: "S", xml: ws(A1.replace(' s="2"', "")) }], styles: null }));
  assert.equal((await reasonOf(() => patched(plain, one([cell("A1", 1, bold)]))))[0], "styles");
  assert.equal((await cellsOf((await patched(plain, one([cell("A1", 9)]))).bytes, SHEET1)).cells.get("A1").value, 9);
}

// ---------- a file nothing is changed in ----------
{
  const sheets = [{ name: "S", xml: ws(A1) }];
  const why = async (options) => (await reasonOf(() => patched(zipBuffer(book({ sheets, ...options })), one([cell("A1", 2)]))))[0];
  assert.equal(await why({}), null);
  assert.equal(await why({ extraFiles: [{ name: "_xmlsignatures/origin.sigs", data: "" }] }), "signed");
  assert.equal(await why({ extraFiles: [{ name: "xl/revisions/revisionHeaders.xml", data: "<headers/>" }] }), "shared");
  const guarded = (sharing) => zipBuffer(book({ sheets }).map((file) => (file.name === "xl/workbook.xml" ? { ...file, data: file.data.replace("<workbookPr", `${sharing}<workbookPr`) } : file)));
  assert.equal((await reasonOf(() => patched(guarded('<fileSharing userName="x" reservationPassword="CF7A"/>'), one([cell("A1", 2)]))))[0], "password");
  assert.equal((await reasonOf(() => patched(guarded('<fileSharing readOnlyRecommended="1"/>'), one([cell("A1", 2)]))))[0], null, "advice is no lock");
  const chartsheet = fs.readFileSync(path.join(SAMPLES_DIR, "chart-and-dialog-sheets.xlsx"));
  const kinds = (await readBookFacts(await opened(chartsheet))).book.sheets.filter((sheet) => sheet.kind !== "worksheet");
  assert.ok(kinds.length > 0);
  for (const sheet of kinds) assert.equal((await reasonOf(() => patched(chartsheet, one([cell("A1", 2)], sheet.part))))[0], "kind");
}

// ---------- what the page is told beforehand ----------
{
  const pkg = await opened(BASE);
  const { book: base } = await readBookFacts(pkg);
  const [sales, pivot, form, model] = await Promise.all(base.sheets.map((sheet) => readSheetFacts(pkg, sheet.part, base)));
  const why = (facts, address) => reasonAt(facts, placeOf(address).row, placeOf(address).col)?.reason ?? null;
  assert.deepEqual(["A1", "F1", "A12", "C2", "G1", "J2", "J4", "J5", "K3", "I2", "M1"].map((each) => why(sales, each)), ["table-header", "table-header", "table-totals", null, null, "array", "array", null, "array", null, null]);
  assert.deepEqual([why(pivot, "A3"), why(pivot, "B4"), why(pivot, "H1")], ["pivot", "pivot", null]);
  assert.deepEqual(["A1", "B2", "B3", "B4", "Z99"].map((each) => why(form, each)), ["locked", null, null, "locked", "locked"]);
  assert.deepEqual(["A1", "B5", "B1"].map((each) => why(model, each)), ["rich", "data-table", null]);
  // every one of them is what a change of the cell says
  for (const [index, facts] of [sales, pivot, form, model].entries()) {
    for (let at = 0; at < 24 * 26; at += 1) {
      const place = { row: Math.floor(at / 26), col: at % 26 };
      const [reason] = await reasonOf(() => patchBook(pkg, { sheets: [{ part: base.sheets[index].part, cells: [{ ...place, kind: "empty" }] }] }));
      const told = reasonAt(facts, place.row, place.col)?.reason ?? null;
      assert.equal(told === "data-table" ? "array" : told, reason, `${base.sheets[index].name}!${nameOf(place)}`);
    }
  }
  // a form with whole rows and columns that are not locked, and cells that are again
  const free1 = free[0];
  const locks = `${XML}<worksheet xmlns="${MAIN}"><cols><col min="2" max="3" width="9" style="${free1}"/></cols><sheetData><row r="2" s="${free1}" customFormat="1">${num("A2", 1, free1)}${num("B2", 1)}</row>${row(3, [num("B3", 1)])}${row(4, [num("B4", 1), num("D4", 1, free1)])}</sheetData><sheetProtection sheet="1"/></worksheet>`;
  const guarded = await opened(zipBuffer(book({ sheets: [{ name: "S", xml: locks }], styles: STYLED })));
  const facts = await readSheetFacts(guarded, SHEET1, { styles: "xl/styles.xml" });
  const open = ["A1", "B1", "C9", "D1", "A2", "B2", "Z2", "B3", "C3", "B4", "D4"].filter((each) => !lockedAt(facts, placeOf(each).row, placeOf(each).col));
  assert.deepEqual(open, ["B1", "C9", "A2", "Z2", "C3", "D4"]);
}

// ---------- what was made is read back before it is kept ----------
{
  const change = one([cell("C2", 100), cell("H3", 7), cell("A17", "新"), cell("F3", { formula: "C2&\"_x0041_\"", result: "100_x0041_" })]);
  const made = await patchBook(await opened(BASE), change);
  const tried = async (spoil) => {
    const other = { ...made, changed: new Map(made.changed), added: [...made.added], removed: [...made.removed] };
    spoil(other);
    return reasonOf(() => applied(BASE, other, { check: change }));
  };
  assert.deepEqual(await tried(() => {}), [null, null]);
  const swap = (from, to) => (other) => other.changed.set(SHEET1, splicesFrom(splicesOf(other.changed.get(SHEET1)).map((splice) => ({ ...splice, put: Buffer.from(Buffer.from(splice.put).toString().replace(from, () => to)) }))));
  for (const [about, what, spoil] of [
    ["another number", "cell", swap("<v>100</v>", "<v>101</v>")],
    ["another text", "cell", swap("新", "旧")],
    ["another result", "cell", swap("<v>100_", "<v>99_")],
    ["a formula where a value was asked for", "cell", swap("<v>7</v>", "<f>7</f><v>7</v>")],
    ["another format", "cell", swap('<c r="A17"', '<c r="A17" s="1"')],
    ["a tag left open", "markup", swap("<v>7</v>", "<v>7")],
    ["a cell in another place", "order", swap('r="A17"', 'r="A1"')],
    ["a cell not written", "cell", (other) => other.changed.set(SHEET1, splicesFrom(splicesOf(other.changed.get(SHEET1)).filter((splice) => !Buffer.from(splice.put).toString().includes("新"))))],
  ]) {
    const [reason, detail] = await tried(spoil);
    assert.equal(reason, "check", about);
    assert.equal(detail.what, what, about);
  }
  // the part is not the one the change was worked out from
  const { bytes: other } = await patched(BASE, one([cell("C2", 5)]));
  assert.equal((await reasonOf(() => applied(other, made)))[0], "changed");
  // the file read before it is written is the file that is written
  const zip = await openSplice(sourceOf(BASE));
  const spliced = await spliceZip(zip, { changed: new Map([[SHEET1, [Buffer.from("<x/>")]]]) });
  assert.equal((await reasonOf(async () => checkPatch(packageOf(await openSplice(splicedSource(zip, spliced))), change, made)))[0], "check");
}

// ---------- 500 changes at random, each held to every other cell, to every other part and to its undo ----------
{
  const FILES = [[EDIT_DIR, "base.xlsx"], [EDIT_DIR, "strict.xlsx"],
    ...["formulas.xlsx", "zh-basic.xlsx", "merges-hidden-frozen.xlsx", "macro.xlsm", "date1904.xlsx"].map((name) => [EXCEL_DIR, name]),
    ...["prefixed-elements.xlsx", "no-r-attrs.xlsx", "bom-parts.xlsx", "strict-ooxml.xlsx", "shared-and-array-formulas.xlsx", "formulas-openpyxl.xlsx", "formulas-xlsxwriter.xlsx", "inline-strings.xlsx", "rich-text-phonetic.xlsx", "views-and-columns.xlsx", "absolute-targets.xlsx", "part-name-case.xlsx", "iso-dates.xlsx", "external-links.xlsx", "values-kinds.xlsx"].map((name) => [SAMPLES_DIR, name])];
  // as writers that do not know the sizes beforehand make a zip: them behind each entry's bytes
  const behind = async (bytes) => writersZip(await Promise.all([...(await entriesOf(bytes))].map(async ([name, entry]) => ({ name, data: Buffer.from(await entry.text(), "utf8"), behind: true }))));
  const random = rngOf(20261227);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const VALUES = [
    () => cell("A1", Math.floor(random() * 1e6)), () => cell("A1", (random() - 0.5) * 10 ** Math.floor(random() * 40 - 20)), () => cell("A1", pick(["新 <值> & \"q\"", " sp ", "a\nb\r\n", "_x0041_", "\u0001\ud83d", "]]>", "\u{1F600}"])),
    () => cell("A1", random() < 0.5), () => cell("A1", { error: pick(["#N/A", "#DIV/0!"]) }), () => cell("A1", null), () => cell("A1", { formula: "SUM(1,2)&\"<\"", result: pick([null, "3<", 3, true, "#REF!"]) }),
  ];
  const books = [];
  for (const [folder, name] of FILES) {
    const bytes = fs.readFileSync(path.join(folder, name));
    const made = name === "formulas.xlsx" || name === "zh-basic.xlsx" ? await behind(bytes) : bytes;
    const facts = await readBookFacts(await opened(made));
    const sheets = [];
    for (const sheet of facts.book.sheets.filter((each) => each.kind === "worksheet")) sheets.push({ part: sheet.part, ...(await cellsOf(made, sheet.part)) });
    books.push({ name, bytes: made, sheets, styles: Boolean(facts.book.styles), entries: await entriesOf(made) });
  }
  const refused = new Map();
  let changes = 0;
  for (let turn = 0; turn < 500; turn += 1) {
    const from = books[turn % books.length];
    const sheet = pick(from.sheets);
    const names = [...sheet.cells.keys()];
    const asked = new Map();
    const ask = (place, value) => asked.set(nameOf(place), { ...value, row: place.row, col: place.col });
    const formatted = (value) => (from.styles && random() < 0.2 ? { ...value, format: pick([bold, percent, { number: 14 }, { italic: true, number: "0.000" }]) } : value);
    for (let at = 0; at < 4 && names.length; at += 1) ask(placeOf(pick(names)), formatted(pick(VALUES)()));
    for (let at = 0; at < 3; at += 1) ask({ row: Math.floor(random() * 40), col: Math.floor(random() * 30) }, formatted(pick(VALUES)()));
    const formulas = names.filter((name) => sheet.cells.get(name).formula !== undefined);
    if (formulas.length) ask(placeOf(pick(formulas)), cell("A1", { result: pick([null, 5, "x"]) }));
    let result = null;
    while (asked.size && !result) {
      const change = one([...asked.values()], sheet.part);
      try {
        result = await patched(from.bytes, change, { chunk: pick([64, 1000, 1 << 16]) });
      } catch (error) {
        if (!(error instanceof PatchError) || error.reason === "check" || !asked.delete(nameOf(error.detail))) throw new Error(`${from.name} ${sheet.part}: ${error.stack}\n${JSON.stringify([...asked])}`);
        refused.set(error.reason, (refused.get(error.reason) ?? 0) + 1);
      }
    }
    if (!result) continue;
    changes += 1;
    const about = `turn ${turn}, ${from.name} ${sheet.part}: ${JSON.stringify([...asked])}`;
    const after = await entriesOf(result.bytes);
    for (const [name, entry] of from.entries) if (!result.made.changed.has(name) && !result.made.removed.includes(name)) assert.ok(after.get(name).span.equals(entry.span), `${about}: ${name}`);
    const { cells, meta } = await cellsOf(result.bytes, sheet.part);
    assert.ok(!meta.unordered && !meta.degraded, about);
    for (const [name, was] of sheet.cells) if (!asked.has(name)) assert.deepEqual(cells.get(name), was, `${about}: ${name}`);
    for (const name of cells.keys()) assert.ok(sheet.cells.has(name) || asked.has(name), `${about}: ${name} from nowhere`);
    const back = await entriesOf((await applied(result.bytes, result.made.undo)).bytes);
    assert.equal(back.size, from.entries.size);
    for (const name of [...result.made.changed.keys(), ...result.made.removed]) assert.equal(await back.get(name).text(), await from.entries.get(name).text(), `${about}: ${name} undone`);
  }
  assert.ok(changes > 480 && ["array", "table-header", "pivot", "locked"].every((reason) => refused.has(reason)), `${changes} changes, refused: ${JSON.stringify([...refused])}`);
}
// ---------- many areas and many cells ----------
const done = (work) => {
  let turns = 0;
  for (;;) {
    const step = work.next();
    if (step.done) return { value: step.value, turns };
    turns += 1;
  }
};
{
  // the cells of an area found among many: the same as by going through them all, whichever are taken out, in far fewer looks
  const random = rngOf(8);
  const upTo = (most) => Math.floor(random() * most);
  for (let turn = 0; turn < 60; turn += 1) {
    const [height, width] = [1 + upTo(300), 1 + upTo(40)];
    const kept = new Map();
    for (let at = upTo(600); at >= 0; at -= 1) {
      const each = { row: upTo(height), col: upTo(width) };
      kept.set(each.row * 16384 + each.col, each);
    }
    const cells = [...kept.values()];
    const { order, rows, cols, twice } = placesInOrder(cells);
    assert.ok(twice < 0 && [...order.keys()].every((at) => rows[at] === cells[order[at]].row && cols[at] === cells[order[at]].col && (at === 0 || rows[at - 1] * 16384 + cols[at - 1] < rows[at] * 16384 + cols[at])));
    const places = createPlaces(rows, cols);
    const there = new Set(rows.keys());
    for (let asked = 0; asked < 80; asked += 1) {
      const [top, left] = [upTo(height), upTo(width)];
      const area = [top, left, top + upTo(asked % 3 ? 4 : height), left + upTo(asked % 5 ? 3 : width)];
      const seen = [];
      places.meet(area, (at) => {
        seen.push(at);
        if (at % 3 === asked % 3) return false;
        there.delete(at);
        return true;
      });
      const all = [...rows.keys()].filter((at) => rows[at] >= area[0] && rows[at] <= area[2] && cols[at] >= area[1] && cols[at] <= area[3]);
      assert.deepEqual(seen.sort((a, b) => a - b), all.filter((at) => there.has(at) || seen.includes(at)), `turn ${turn}: ${area}`);
      assert.equal(places.left, there.size);
    }
  }
  assert.equal(placesInOrder([{ row: 3, col: 2 }, { row: 1, col: 9 }, { row: 3, col: 2 }]).twice, 2, "a cell given twice");
  // 20,000 areas beside 5,000 cells: a hundred million looks one by one
  const [areas, count] = [20_000, 5_000];
  const beside = createPlaces(Uint32Array.from({ length: count }, (_, at) => at), new Uint16Array(count).fill(5));
  for (let at = 0; at < areas; at += 1) beside.meet([at, 2, at, 3], () => assert.fail("none of them is in it"));
  assert.ok(beside.looked < areas * 40, `${beside.looked} looks for ${areas} areas`);
  // …and over them again and again: a cell that is answered is not looked at any more
  const over = createPlaces(Uint32Array.from({ length: count }, (_, at) => at), new Uint16Array(count).fill(5));
  for (let at = 0; at < areas; at += 1) over.meet([0, 5, count, 6], () => true);
  assert.ok(over.looked < areas + 4 * count, `${over.looked} looks`);
}
{
  // why a cell may not be changed, of many at once: what is said of each alone, a stretch at a time
  const random = rngOf(9);
  const guarded = heavy("locked", 400, 1).bytes;
  const FILES = [...["base.xlsx", "strict.xlsx"].map((name) => fs.readFileSync(path.join(EDIT_DIR, name))), fs.readFileSync(path.join(SAMPLES_DIR, "shared-and-array-formulas.xlsx")), guarded, heavy("arrays", 3_000, 1).bytes];
  const counted = new Map();
  let turns = 0;
  for (const bytes of FILES) {
    const pkg = await opened(bytes);
    const { book: facts } = await readBookFacts(pkg);
    for (const { part } of facts.sheets.filter((each) => each.kind === "worksheet")) {
      const said = await readSheetFacts(pkg, part, facts);
      const cells = [...new Map(Array.from({ length: 900 }, (_, at) => ({ row: Math.floor(random() * (at % 2 ? 40 : 500)), col: Math.floor(random() * 26) })).map((each) => [each.row * 16384 + each.col, each])).values()];
      const got = done(reasonsOf(said, cells));
      turns += got.turns;
      assert.deepEqual(got.value, cells.map(({ row, col }) => reasonAt(said, row, col)), part);
      for (const why of got.value) counted.set(why?.reason ?? null, (counted.get(why?.reason ?? null) ?? 0) + 1);
      if (said.arrays.length > 10_000) assert.ok(got.turns >= 40, `${got.turns} turns`);
    }
  }
  assert.ok(["array", "table-header", "pivot", "rich", "locked", "data-table", null].every((reason) => counted.get(reason) > 0), JSON.stringify([...counted]));
}
{
  // a part with 60 MB of spaces: not read where the change has nothing to do with it, never held whole
  const megabytes = PART_MOST / 1024 / 1024 + 12;
  const whole = async (name, cells, about) => {
    const { bytes } = heavy(name, megabytes);
    const read = [];
    let most = 0;
    const pkg = await opened(bytes);
    const watching = { ...pkg, blocks: (part) => (read.push(part), pkg.blocks(part)) };
    const [reason] = await reasonOf(async () => {
      const made = await patchBook(watching, one(cells));
      for (const splices of made.changed.values()) for (const { cut, put } of splicesOf(splices)) most = Math.max(most, cut.length, put.length);
      await applied(bytes, made, { check: one(cells) });
    });
    assert.ok(most < 4_096, `${about}: a splice of ${most} bytes`);
    return { reason, read };
  };
  const plain = await whole("padded-styles", [cell("A1", 3), cell("B1", { result: 6 })], "styles");
  assert.deepEqual([plain.reason, plain.read.includes("xl/styles.xml")], [null, false], "no format changed: the styles are not read");
  assert.equal((await whole("padded-styles", [cell("A1", 3, bold)], "a format")).reason, "part", "a format changed: the styles would be held whole");
  assert.equal((await whole("padded-chain", [cell("B1", 3)], "the chain")).reason, null, "a chain gone through as it streams");
  assert.equal((await whole("padded-chain", [cell("B1", 3), cell("C1", 3)], "no chain")).reason, "part", "a chain that would go, kept whole for the undo");
  assert.equal((await whole("padded-workbook", [cell("A1", 3), cell("B1", { result: 6 })], "the workbook part")).reason, null);
}
{
  // a result over a result: the words between its <v> and </v> alone, so that an undo of a million of them is small
  const reader = createSheetPatch({ cells: [cell("B1", { result: 7 }), cell("B2", { result: null }), cell("B3", { result: 5 }), cell("B4", { result: "x" })] });
  const sheet = Buffer.from(ws(row(1, [fx("B1", "A1*2", 2)]) + row(2, [fx("B2", "A2", 2)]) + '<row r="3"><c r="B3" s="1"><f>A3</f></c></row>' + row(4, [fx("B4", "A4", 2)])));
  reader.write(sheet);
  const { splices } = reader.end();
  assert.deepEqual(splicesOf(splices).map(({ cut, put }) => [textFrom(cut), textFrom(put)]), [["2", "7"], ["<v>2</v>", ""], ["", "<v>5</v>"], ['<c r="B4"><f>A4</f><v>2</v></c>', '<c r="B4" t="str"><f>A4</f><v>x</v></c>']]);
}
console.log("Workbook patch checks passed: the edits Excel opened made the same way, what a cell is written as, other writers' ways, shared formulas handed on, the chain, formats, a sheet more, what is refused and told beforehand, what was made read back, and 500 changes at random with their undo.");
