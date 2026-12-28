import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { digitOf } from "../../src/formats/xlsx/digits.mjs";
import { LIMITS, createSheetReader, createXmlReader } from "../../src/formats/xlsx/index.mjs";
import { patchCols } from "../../src/formats/xlsx/patch/cols.mjs";
import { PatchError, spliceBytes, splicesOf, undoSplices } from "../../src/formats/xlsx/patch/index.mjs";
import { mostOf, plainPx, pxOfWidth, widthOfPx } from "../../src/shared/column-widths.mjs";
import { MAIN, REL, STYLES, XML, book, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { entriesOf, opened, patched } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";

// A column's width in a workbook (docs/folders.md "Editing a workbook", "A column's width"): what the file says in characters and the
// px Excel makes of it, both ways (src/shared/column-widths.mjs, src/formats/xlsx/digits.mjs), and a sheet's <cols> with some of its
// columns given another width (src/formats/xlsx/patch/cols.mjs): only what must be is written, every other column says what it said.

// ---------- characters and px, as Excel had them (its own answers, on files that say these widths and fonts) ----------
const FONTS = [
  // name, size, px of the widest digit, px of a column the sheet says nothing of
  ["Calibri", 11, 7, 64], ["Arial", 10, 7, 64], ["宋体", 11, 8, 72], ["宋体", 12, 8, 72], ["等线", 11, 8, 72], ["Arial", 11, 8, 72], ["微软雅黑", 11, 9, 80], ["Calibri", 10, 7, 64], ["Calibri", 9, 6, 56],
  ["Times New Roman", 12, 8, 72], ["Verdana", 10, 8, 72], [null, null, 7, 64], ["没装过的字体", 11, 8, 72], ["Some Font", 11, 7, 64], ["  CALIBRI ", 11, 7, 64],
];
for (const [name, size, digit, plain] of FONTS) {
  assert.equal(digitOf({ name, size }), digit, `${name} ${size}`);
  assert.equal(plainPx(null, digit), plain, `${name} ${size}: a column with no width`);
}
assert.equal(digitOf(null), 7, "a workbook with no styles");
assert.deepEqual([[8.7109375, 7], [9.140625, 7], [0, 7], [20, 7], [255.7109375, 7], [8.625, 8], [10.5, 9]].map(([width, digit]) => pxOfWidth(width, digit)), [61, 64, 0, 140, 1790, 69, 94], "what Excel shows of a width in the file");
assert.deepEqual([[64, 7], [140, 7], [100, 7], [72, 8], [61, 7]].map(([px, digit]) => widthOfPx(px, digit)), [9.140625, 20, 14.28515625, 9, 8.7109375], "what Excel writes of a width in px");
assert.deepEqual([plainPx({ defaultColWidth: 20 }, 7), plainPx({ baseColWidth: 10 }, 7), plainPx({ defaultColWidth: 9.140625, baseColWidth: 30 }, 7)], [140, 80, 64], "the sheet's own default, or its base characters");
for (let digit = 3; digit <= 40; digit += 1) for (let px = 0; px <= mostOf(digit); px += 1) assert.equal(pxOfWidth(widthOfPx(px, digit), digit), px, `${px} px written and read again (${digit})`);

// ---------- <cols> ----------
const HEAD = `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${REL}">`;
const TAIL = '<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>';
const readCols = (xml) => {
  let head = null;
  const reader = createSheetReader({ limits: LIMITS, onHead: (given) => (head = given), onBatch() {} });
  const parser = createXmlReader(reader.handler);
  parser.write(Buffer.from(xml));
  parser.end();
  return head.cols;
};
/** What a sheet's part becomes with `columns` ({ "2": 12 }: the column's number from 1, its width) set, in blocks of `cut` bytes. */
async function columnsOf(xml, columns, cut = Infinity) {
  const bytes = Buffer.from(xml);
  const blocks = [];
  for (let at = 0; at < bytes.length; at += cut) blocks.push(bytes.subarray(at, Math.min(at + cut, bytes.length)));
  const { splices, cols } = await patchCols(blocks, Object.entries(columns).map(([col, width]) => ({ col: Number(col) - 1, width })));
  const out = Buffer.from(spliceBytes(bytes, splices));
  assert.equal(Buffer.from(spliceBytes(out, undoSplices(splices))).toString(), xml, "undone to the same words");
  assert.deepEqual(cols, readCols(out.toString()), "the runs it tells of are those the reader reads");
  return { xml: out.toString(), splices: splicesOf(splices) };
}
/** Sheet with `before` between the root and the cells, `columns` set: what stands there then. The rest is as it was. */
async function becomes(before, columns, after, about) {
  const from = `${HEAD}${before}${TAIL}`;
  const { xml, splices } = await columnsOf(from, columns);
  assert.equal(xml, `${HEAD}${after}${TAIL}`, about);
  assert.equal((await columnsOf(from, columns, 7)).xml, xml, `${about}, in small blocks`);
  return splices;
}
const FORMAT = '<sheetFormatPr defaultRowHeight="15"/>';
const VIEWS = '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" topLeftCell="B1" activePane="topRight" state="frozen"/></sheetView></sheetViews>';
// none there was
await becomes(`<dimension ref="A1"/>${VIEWS}${FORMAT}`, { 3: 12.5 }, `<dimension ref="A1"/>${VIEWS}${FORMAT}<cols><col min="3" max="3" width="12.5" customWidth="1"/></cols>`, "a sheet with no <cols>");
await becomes("", { 1: 9 }, '<cols><col min="1" max="1" width="9" customWidth="1"/></cols>', "nothing before its cells");
await becomes(`${VIEWS}`, { 1: 9 }, `${VIEWS}<cols><col min="1" max="1" width="9" customWidth="1"/></cols>`, "no sheetFormatPr");
await becomes(`\n  ${FORMAT}\n  `, { 1: 9 }, `\n  ${FORMAT}<cols><col min="1" max="1" width="9" customWidth="1"/></cols>\n  `, "a part in lines");
await becomes(FORMAT, { 2: 9, 3: 9, 4: 9, 6: 9, 7: 10, 16384: 3 }, `${FORMAT}<cols><col min="2" max="4" width="9" customWidth="1"/><col min="6" max="6" width="9" customWidth="1"/><col min="7" max="7" width="10" customWidth="1"/><col min="16384" max="16384" width="3" customWidth="1"/></cols>`, "side by side and of one width: one run");
// a run of several
const RUN = 'width="12.7109375" style="3" hidden="1" bestFit="1" customWidth="1" outlineLevel="2" collapsed="1"';
const run = (min, max, said = RUN) => `<col min="${min}" max="${max}" ${said}/>`;
const cols = (...all) => `<cols>${all.join("")}</cols>`;
const DRAWN = 'width="20" style="3" hidden="1" customWidth="1" outlineLevel="2" collapsed="1"';
await becomes(cols(run(2, 4)), { 3: 20 }, cols(run(2, 2), run(3, 3, DRAWN), run(4, 4)), "C of B to D: the look, hidden, outline and collapsed of all three");
await becomes(cols(run(2, 4)), { 2: 20 }, cols(run(2, 2, DRAWN), run(3, 4)), "the first of a run");
await becomes(cols(run(2, 4)), { 4: 20 }, cols(run(2, 3), run(4, 4, DRAWN)), "the last of a run");
await becomes(cols(run(2, 4)), { 2: 20, 3: 20, 4: 20 }, cols(run(2, 4, DRAWN)), "all of a run");
await becomes(cols(run(2, 9)), { 1: 20, 3: 20, 4: 20, 6: 21, 9: 20, 10: 20 }, cols('<col min="1" max="1" width="20" customWidth="1"/>', run(2, 2), run(3, 4, DRAWN), run(5, 5), run(6, 6, DRAWN.replace("20", "21")), run(7, 8), run(9, 9, DRAWN), '<col min="10" max="10" width="20" customWidth="1"/>'), "some of a run, one before it and one behind it");
await becomes(cols(run(5, 16384, 'width="9.140625" style="1"')), { 7: 4, 16384: 5 }, cols(run(5, 6, 'width="9.140625" style="1"'), run(7, 7, 'width="4" customWidth="1" style="1"'), run(8, 16383, 'width="9.140625" style="1"'), run(16384, 16384, 'width="5" customWidth="1" style="1"')), "a run to the last column, one that says no customWidth");
await becomes(cols('<col min="1" max="3" style="2"/>'), { 2: 6 }, cols('<col min="1" max="1" style="2"/>', '<col min="2" max="2" width="6" customWidth="1" style="2"/>', '<col min="3" max="3" style="2"/>'), "a run that says no width: the others still say none");
// between runs, before them, behind them
await becomes(cols(run(2, 2), run(6, 6)), { 1: 5, 4: 5, 8: 5 }, cols('<col min="1" max="1" width="5" customWidth="1"/>', run(2, 2), '<col min="4" max="4" width="5" customWidth="1"/>', run(6, 6), '<col min="8" max="8" width="5" customWidth="1"/>'), "columns no run speaks of");
// as other writers write it
await becomes('<cols/>', { 2: 5 }, cols('<col min="2" max="2" width="5" customWidth="1"/>'), "an empty <cols/>");
await becomes('<cols ></cols>', { 2: 5 }, '<cols ><col min="2" max="2" width="5" customWidth="1"/></cols>', "an empty <cols></cols>");
await becomes(`<cols>\n <col style='3' max="4"\n min="2" width = '8' x:note="a &gt; b"></col>\n <!-- <col min="1"/> --> </cols>`, { 3: 5 }, `<cols>\n <col style='3' max="2" min="2" width = '8' x:note="a &gt; b"></col><col style='3' max="3" min="3" width="5" customWidth="1" x:note="a &gt; b"></col><col style='3' max="4" min="4" width = '8' x:note="a &gt; b"></col>\n <!-- <col min="1"/> --> </cols>`, "quotes, lines, an order and an attribute of its own, a tag open and closed, a comment");
await becomes(`${cols(run(1, 2))}${cols(run(5, 5))}`, { 1: 20, 3: 7, 5: 20 }, `${cols(run(1, 1, DRAWN), run(2, 2))}${cols('<col min="3" max="3" width="7" customWidth="1"/>', run(5, 5, DRAWN))}`, "two <cols>, as the format lets there be");
{
  const from = `${XML}<x:worksheet xmlns:x="${MAIN}"><x:sheetFormatPr/><x:sheetData/></x:worksheet>`;
  assert.equal((await columnsOf(from, { 2: 5 })).xml, from.replace("<x:sheetData/>", '<x:cols><x:col min="2" max="2" width="5" customWidth="1"/></x:cols><x:sheetData/>'), "the prefix the part has");
}
assert.equal((await becomes(cols(run(2, 2), run(3, 9, 'width="20" customWidth="1"')), { 5: 20 }, cols(run(2, 2), run(3, 4, 'width="20" customWidth="1"'), run(5, 5, 'width="20" customWidth="1"'), run(6, 9, 'width="20" customWidth="1"')), "the width it has")).length, 1);
// what it does not know is not touched
const reasonOf = async (before, columns = { 2: 5 }) => {
  try {
    await columnsOf(`${HEAD}${before}${TAIL}`, columns);
  } catch (error) {
    assert.ok(error instanceof PatchError, String(error.stack));
    return error.reason;
  }
  return null;
};
assert.equal(await reasonOf(cols(run(3, 4), run(1, 1))), "columns", "runs out of order");
assert.equal(await reasonOf(cols(run(1, 4), run(4, 5))), "columns", "runs over each other");
for (const [min, max] of [[0, 2], [3, 2], [1, 16385], ["a", 2], ["", 3]]) assert.equal(await reasonOf(cols(run(min, max))), "columns", `a run from ${min} to ${max}`);
assert.equal(await reasonOf("<cols><other/></cols>"), "columns", "something else in <cols>");
assert.equal(await reasonOf('<cols><col min="1" max="1"><more/></col></cols>'), "columns", "something in a <col>");
for (const columns of [{ 0: 5 }, { 16385: 5 }, { 2: -1 }, { 2: NaN }, { 2: 257 }]) assert.equal(await reasonOf("", columns), "value", JSON.stringify(columns));

// ---------- a whole workbook: the one part, and what is read again of it ----------
const sheet = ws(row(1, [num("A1", 1), num("C1", 2)]), { head: `${FORMAT}${cols(run(2, 4, 'width="12" customWidth="1"'))}` });
const bytes = zipBuffer(book({ sheets: [{ name: "一", xml: sheet }, { name: "二", xml: sheet }], styles: STYLES, calc: 'calcId="191029"' }));
const SHEET1 = "xl/worksheets/sheet1.xml";
const change = { widths: { part: SHEET1, columns: [{ col: 2, width: 20 }] } };
const { bytes: made, made: patch } = await patched(bytes, change);
const [before, after] = [await entriesOf(bytes), await entriesOf(made)];
assert.deepEqual([...patch.changed.keys()], [SHEET1], "only the sheet's part: no calculation chain, no calcId, no styles");
for (const [name, entry] of before) if (name !== SHEET1) assert.ok(entry.span.equals(after.get(name).span), `${name} is the same bytes`);
assert.deepEqual(readCols(await after.get(SHEET1).text()), [{ min: 1, max: 1, width: 12, hidden: false }, { min: 2, max: 2, width: 20, hidden: false }, { min: 3, max: 3, width: 12, hidden: false }]);
// with cells of the same sheet, in one patch; a sheet that keeps its columns' widths to itself; a sheet there is not
const both = await patched(bytes, { sheets: [{ part: SHEET1, cells: [{ row: 0, col: 0, kind: "number", value: 5 }, { row: 4, col: 5, kind: "text", value: "远" }] }], ...change });
const words = await (await entriesOf(both.bytes)).get(SHEET1).text();
assert.ok(words.includes("<v>5</v>") && words.includes("远") && words.includes('<col min="3" max="3" width="20" customWidth="1"/>'), words);
const guarded = (said) => zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [num("A1", 1)]), { tail: `<sheetProtection sheet="1" ${said}/>` }) }], styles: STYLES }));
await assert.rejects(patched(guarded(""), change), { reason: "columns-locked" });
await assert.rejects(patched(guarded('formatColumns="1" formatCells="0"'), change), { reason: "columns-locked" });
await patched(guarded('formatColumns="0"'), change);
await assert.rejects(patched(bytes, { widths: { part: "xl/worksheets/sheet9.xml", columns: [] } }), { reason: "kind" });
assert.equal((await opened(made)).has(SHEET1), true);

console.log("xlsx-cols: a column's width in characters and px both ways, <cols> of many shapes cut where a column takes another width and undone to the same words, a workbook with only that part written.");
