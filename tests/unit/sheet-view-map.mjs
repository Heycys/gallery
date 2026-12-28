import assert from "node:assert/strict";
import { MAX_COLS, addressOf, createSheetMemory, firstOwn, frozenOf, grownToMerges, heldBy, isMerged, layoutColumns, lettersOf, linesShown, mergeAt, mergePlaces, parseAt, placeAtX, placeFrom, placeOfColumn, stepFrom, upTo } from "../../src/editor/page/sheet-view/map.mjs";
import { markOf } from "../../src/editor/page/sheet-view/mark.mjs";
import { areWidths, turnedColumn } from "../../src/editor/page/sheet-view/widths.mjs";

// Where things stand on an Excel workbook's page (src/editor/page/sheet-view/map.mjs; docs/folders.md "Excel workbooks"): the
// letters and an address, an address read back (?at=, a sheet's name in quotes), the columns shown (the file's widths, the hidden
// ones left out, the grid filling the view past the sheet's), a sheet's column as a place and back, the frozen pane (none where
// it takes more than half the view), the merged areas as places (a hidden column inside one, one of hidden columns alone), the
// selection grown to them (a whole column or row not), the first cell of its own a column has, the keys out of one and onto another, and what each sheet keeps in the tab; how far a sheet scrolls
// across (its own columns, never the empty ones drawn to fill the view) and the lines a cell shows of more than its height holds.

// ---------- the lines a cell shows ----------
{
  // The room for lines grid.mjs gives: a row's or a merged area's inside (its line under it left out) less a row's own room
  // (3.4 px) from its top and its bottom.
  const room = (rows) => rows * 26 - 1 - 2 * 3.4;
  const three = "一\n二\n三";
  const wrapped = { line: 18.2, wrap: true };
  assert.deepEqual(linesShown(three, { ...wrapped, height: room(1) }), { text: "三", more: true }, "a row's height, the default (bottom): its last line whole");
  assert.deepEqual(linesShown(three, { ...wrapped, height: room(1), valign: "bottom" }), { text: "三", more: true });
  assert.deepEqual(linesShown(three, { ...wrapped, height: room(1), valign: "top" }), { text: "一", more: true }, "aligned to the top: its first");
  assert.deepEqual(linesShown(three, { ...wrapped, height: room(1), valign: "center" }), { text: "二", more: true }, "centered: its middle one, whole (never cut through)");
  assert.deepEqual(linesShown("1\n2\n3\n4", { ...wrapped, height: room(1), valign: "center" }).text, "2", "centered, an even count: the upper of the two middle ones");
  assert.deepEqual(linesShown("1\n2\n3\n4\n5", { ...wrapped, height: room(2), valign: "center" }).text, "2\n3", "centered, two of five: from the middle, the upper");
  assert.deepEqual(linesShown(three, { ...wrapped, height: room(1), valign: "justify" }).text, "一", "justify, distributed: as the top");
  assert.deepEqual(linesShown(three, { ...wrapped, height: room(2) }), { text: "二\n三", more: true }, "two rows: its last two");
  assert.deepEqual(linesShown(three, { ...wrapped, height: room(3) }), { text: three, more: false }, "three rows: all of them");
  assert.deepEqual(linesShown("1\n2\n3\n4\n5", { ...wrapped, height: room(3) }), { text: "3\n4\n5", more: true }, "as many as fit whole with a row's room at each edge: three in three rows (the fourth would squeeze it)");
  assert.deepEqual(linesShown(three, { ...wrapped, height: room(1), partial: true }), { text: "一", more: true }, "words cut at the window's limit: their first line (the last is not here)");
  assert.deepEqual(linesShown(three, { ...wrapped, height: room(1), valign: "center", partial: true }).text, "一", "centered and cut at the limit: the first (its middle not known)");
  assert.deepEqual(linesShown("甲\r\n乙", { ...wrapped, height: room(1) }), { text: "乙", more: true }, "a CR LF as one break");
  assert.deepEqual(linesShown("一行", { ...wrapped, height: room(1), valign: "top" }), { text: "一行", more: false }, "one line: as it is");
  assert.deepEqual(linesShown("", { ...wrapped, height: 5 }), { text: "", more: false });
  // Its file does not wrap it (the window's `w` missing: Excel shows a cell's words on one line, its line breaks left out).
  assert.deepEqual(linesShown("北京市\n朝阳区", { line: 18.2, height: room(1) }), { text: "北京市 朝阳区", more: true }, "not wrapped: its lines on one line, a space between (the card has them as they are)");
  assert.deepEqual(linesShown("甲\r\n乙\n丙", { line: 18.2, height: room(3), valign: "top", wrap: false }).text, "甲 乙 丙", "not wrapped, however tall: one line");
  assert.deepEqual(linesShown("一行", { line: 18.2, height: room(1) }), { text: "一行", more: false }, "one line not wrapped: as it is");
}

// ---------- letters, addresses ----------
assert.deepEqual([lettersOf(0), lettersOf(25), lettersOf(26), lettersOf(701), lettersOf(702), lettersOf(MAX_COLS - 1)], ["A", "Z", "AA", "ZZ", "AAA", "XFD"]);
assert.equal(addressOf(11, 1), "B12");
assert.deepEqual(parseAt("销售!B12"), { sheet: "销售", row: 11, col: 1 });
assert.deepEqual(parseAt("'成本 & 费用'!$C$3"), { sheet: "成本 & 费用", row: 2, col: 2 }, "a name in quotes, an absolute address");
assert.deepEqual(parseAt("'O''Brien''s'!a1"), { sheet: "O'Brien's", row: 0, col: 0 }, "a quote doubled in a quoted name; letters of any case");
assert.deepEqual(parseAt("B2"), { sheet: null, row: 1, col: 1 }, "no sheet: the one shown");
assert.deepEqual(parseAt("表!一!XFD1048576"), { sheet: "表!一", row: 1048575, col: 16383 }, "the last ! divides; the last cell");
for (const bad of ["", "销售!", "!B2", "销售!B0", "销售!XFE1", "销售!B1048577", "B", "12", null]) assert.equal(parseAt(bad), null, `no cell: ${JSON.stringify(bad)}`);

// ---------- the columns shown ----------
{
  const head = { cols: [{ min: 0, max: 0, width: 20 }, { min: 3, max: 3, hidden: true }, { min: 5, max: 6, width: 4 }], defaultColWidth: null, baseColWidth: 8 };
  const cols = layoutColumns(head, { extentCols: 8, view: 0 });
  assert.deepEqual(cols.list, [0, 1, 2, 4, 5, 6, 7], "the sheet's columns to its extent, the hidden one (D) left out");
  assert.deepEqual(cols.widths, [140, 64, 64, 64, 28, 28, 64], "the file's widths as Excel shows them (its font's widest digit 7 px), the rest its base width's");
  assert.equal(cols.lefts[3], 140 + 2 * 64);
  assert.ok(cols.hidden.has(3) && cols.hidden.size === 1);
  const filled = layoutColumns(head, { extentCols: 2, view: 2000 });
  assert.ok(filled.total >= 2000 && filled.list.length > 7 && !filled.list.includes(3), "past the sheet's columns, the grid goes on to fill the view");
  assert.ok(filled.total - 2000 < 64, "as far as the view's right edge: the last of them cut there, none past it");
  assert.equal(filled.content, 140 + 64, "how far it scrolls: the sheet's own columns (A, B), not the empty ones");
  assert.equal(cols.content, cols.total, "a sheet whose columns are all its own: all of them");
  assert.equal(layoutColumns(head, { extentCols: 0, view: 500 }).content, 0, "a sheet with no cells: nothing of its own");
  assert.equal(layoutColumns(head, { extentCols: 5, view: 0 }).content, 140 + 3 * 64, "a hidden column of its own (D) no width of it");
  const styled = layoutColumns({ cols: [{ min: 0, max: MAX_COLS - 1, width: 10 }] }, { extentCols: 3, view: 0 });
  assert.equal(styled.list.length, 3, "a run over the whole sheet (a style alone): its width, no more columns than are there");
  assert.equal(styled.widths[0], 70);
  // A font whose widest digit is wider: every column with it, the default too; the least and the most a column shows.
  const wider = layoutColumns({ ...head, digit: 8, cols: [...head.cols, { min: 7, max: 7, width: 0.5 }, { min: 8, max: 8, width: 255 }] }, { extentCols: 9, view: 0 });
  assert.deepEqual(wider.widths, [160, 72, 72, 72, 32, 32, 24, 2040], "another font's: its own px, 24 px at least, Excel's widest as it is");
  // Widths the reader drew, not in the file yet, over the file's: a column of the file's own, one it says nothing of, one past its cells.
  const drawn = layoutColumns(head, { extentCols: 8, view: 700, drawn: new Map([[0, 90], [1, 200], [8, 300], [3, 77]]) });
  assert.deepEqual([drawn.list, drawn.widths], [[0, 1, 2, 4, 5, 6, 7, 8], [90, 200, 64, 64, 28, 28, 64, 300]], "drawn over the file's; a hidden one stays so");
  assert.equal(drawn.content, 90 + 200 + 3 * 64 + 2 * 28);
  // Where two heads part, for an undo to show: inside a run, past the last of them, nowhere.
  const headOf = (...cols) => ({ digit: 7, defaultColWidth: null, baseColWidth: 8, cols });
  assert.equal(turnedColumn(headOf({ min: 1, max: 5, width: 10 }), headOf({ min: 1, max: 2, width: 10 }, { min: 3, max: 3, width: 20 }, { min: 4, max: 5, width: 10 })), 3);
  assert.equal(turnedColumn(headOf({ min: 1, max: 5, width: 10 }), headOf()), 1, "a run that is there no more");
  assert.equal(turnedColumn(headOf(), headOf({ min: 9, max: 9, width: 10 })), 9);
  assert.equal(turnedColumn(headOf(), headOf({ min: 9, max: 9, width: 64 / 7 })), -1, "as wide as the default: nowhere");
  assert.equal(turnedColumn(headOf({ min: 1, max: 5, width: 10 }), headOf({ min: 1, max: 2, width: 10 }, { min: 3, max: 5, width: 10 })), -1, "the same widths in other runs: nowhere");
  assert.deepEqual([areWidths([{ c: 0, px: 90 }]), areWidths([]), areWidths(null), areWidths([{ c: 0 }]), areWidths([{ c: "0", px: 90 }])], [true, false, false, false, false], "what a change kept in the browser may ask for");
  // A sheet's column as a place and back.
  assert.deepEqual([placeOfColumn(cols.list, 4), placeOfColumn(cols.list, 3), placeOfColumn(cols.list, 99)], [3, -1, -1], "a hidden column is no place");
  assert.deepEqual([placeFrom(cols.list, 3), placeFrom(cols.list, 0), placeFrom(cols.list, 99)], [3, 0, cols.list.length], "a hidden column's next place");
  assert.equal(placeAtX(cols.lefts, cols.widths, 0), 0);
  assert.equal(placeAtX(cols.lefts, cols.widths, cols.lefts[3] + 1), 3);
  assert.equal(placeAtX(cols.lefts, cols.widths, cols.lefts[3] - 1), 2);
  assert.equal(placeAtX(cols.lefts, cols.widths, 10, 2, 6), 2, "within the places asked");
}
assert.deepEqual([upTo([2, 5, 9], 1), upTo([2, 5, 9], 5), upTo([2, 5, 9], 100)], [0, 2, 3]);

// ---------- the frozen pane ----------
{
  const list = [0, 1, 2, 4, 5];
  const widths = [100, 100, 100, 100, 100];
  assert.deepEqual(frozenOf({ frozen: { rows: 2, cols: 4 }, frozenRows: 2, list, widths, row: 26, room: { width: 1000, height: 600 } }), { rows: 2, cols: 3, width: 300, height: 52 }, "its columns shown (D hidden among the four), its rows shown");
  assert.equal(frozenOf({ frozen: { rows: 0, cols: 4 }, frozenRows: 0, list, widths, row: 26, room: { width: 500, height: 600 } }).cols, 0, "columns taking more than half the view: none frozen");
  assert.equal(frozenOf({ frozen: { rows: 30, cols: 0 }, frozenRows: 30, list, widths, row: 26, room: { width: 1000, height: 600 } }).rows, 0, "rows taking more than half the view: none frozen");
  assert.equal(frozenOf({ frozen: { rows: 30, cols: 0 }, frozenRows: 30, list, widths, row: 26 }).rows, 30, "not laid out yet: as the file says");
  assert.equal(frozenOf({ frozen: { rows: 3, cols: 0 }, frozenRows: 3, list, widths, row: 26, room: { width: 0, height: 0 }, shownRows: 1 }).rows, 1, "no more than the rows there are");
  assert.deepEqual(frozenOf({ frozen: null, list, widths, row: 26 }), { rows: 0, cols: 0, width: 0, height: 0 });
  // The reader's own (表格设置 › 固定行, 固定列): counts of the rows and places shown over the file's, null the file's; the same rule of half the view.
  const room = { width: 1000, height: 600 };
  assert.deepEqual(frozenOf({ frozen: { rows: 2, cols: 4 }, frozenRows: 2, chosen: { rows: 0, cols: null }, list, widths, row: 26, room }), { rows: 0, cols: 3, width: 300, height: 0 }, "不固定 of the rows, the file's columns");
  assert.deepEqual(frozenOf({ frozen: { rows: 2, cols: 4 }, frozenRows: 2, chosen: { rows: null, cols: 1 }, list, widths, row: 26, room }), { rows: 2, cols: 1, width: 100, height: 52 }, "the first column alone, the file's rows");
  assert.deepEqual(frozenOf({ frozen: null, frozenRows: 0, chosen: { rows: 5, cols: 2 }, list, widths, row: 26, room }), { rows: 5, cols: 2, width: 200, height: 130 }, "a file that freezes none: the reader's");
  assert.equal(frozenOf({ frozen: null, frozenRows: 0, chosen: { rows: 0, cols: 99 }, list, widths, row: 26 }).cols, list.length, "no more columns than there are");
  assert.equal(frozenOf({ frozen: null, frozenRows: 0, chosen: { rows: 0, cols: 4 }, list, widths, row: 26, room: { width: 500, height: 600 } }).cols, 0, "the reader's past half the view: none frozen either");
  assert.equal(frozenOf({ frozen: { rows: 2, cols: 4 }, frozenRows: 2, chosen: { rows: -1, cols: 1.5 }, list, widths, row: 26, room }).rows, 2, "a count that is none: the file's");
}

// ---------- merged areas ----------
{
  const list = [0, 1, 2, 4, 5, 6]; // D (3) hidden
  const merges = [
    { area: [0, 0, 0, 4], rows: [0, 0], cell: { c: 0, t: "季度报表" } }, // A1:E1, over the hidden D
    { area: [1, 2, 3, 2], rows: [1, 3], cell: { c: 2, t: "二月" } }, // C2:C4
    { area: [5, 3, 5, 3], rows: [4, 4], cell: null }, // D6 alone: a hidden column's
    { area: [7, 0, 8, 1], rows: [6, 6], cell: { c: 0, t: "x" } }, // A8:B9, row 9 hidden: one row shown
  ];
  const places = mergePlaces(merges, list);
  assert.deepEqual(places.map(({ top, bottom, left, right }) => [top, bottom, left, right]), [[0, 0, 0, 3], [1, 3, 2, 2], [6, 6, 0, 1]], "as places: the hidden column within one left out, one of hidden columns alone none");
  assert.equal(mergeAt(places, 0, 3)?.cell?.t, "季度报表");
  assert.equal(mergeAt(places, 2, 2)?.area.join(","), "1,2,3,2");
  assert.equal(mergeAt(places, 4, 4), null);
  assert.ok(isMerged(places[0]) && isMerged(places[1]) && !isMerged({ top: 2, bottom: 2, left: 1, right: 1 }));
  assert.deepEqual(grownToMerges({ top: 2, bottom: 2, left: 1, right: 2 }, places), { top: 1, bottom: 3, left: 1, right: 2 }, "a range meeting a merged area grows to hold it");
  assert.deepEqual(grownToMerges({ top: 0, bottom: 1, left: 3, right: 3 }, places), { top: 0, bottom: 3, left: 0, right: 3 }, "and on, where what it grew to meets another");
  // A letter pressed under a title merged across the table: that column alone, and its first cell that is its own (as Excel empties it).
  const grid = { rows: 40, columns: 6 };
  assert.deepEqual(heldBy({ r0: 39, c0: 3, r1: 1, c1: 3, whole: "cols" }, places, grid), { top: 0, bottom: 39, left: 3, right: 3 }, "a column whole");
  assert.deepEqual(heldBy({ r0: 2, c0: 5, r1: 2, c1: 0, whole: "rows" }, places, grid), { top: 2, bottom: 2, left: 0, right: 5 }, "a row whole");
  assert.deepEqual(heldBy({ r0: 2, c0: 1, r1: 2, c1: 2 }, places, grid), { top: 1, bottom: 3, left: 1, right: 2 }, "a range as before");
  assert.equal(heldBy(null, places, grid), null);
  assert.deepEqual([firstOwn(places, { c: 3 }, 40), firstOwn(places, { c: 0 }, 40), firstOwn(places, { c: 2 }, 40), firstOwn(places, { c: 5 }, 40)], [1, 0, 1, 0], "past a title merged from another column; onto one merged from this one");
  assert.deepEqual([firstOwn(places, { r: 0 }, 6), firstOwn(places, { r: 2 }, 6), firstOwn([{ top: 1, bottom: 3, left: 0, right: 1, area: [1, 0, 3, 1] }], { r: 2 }, 6)], [0, 0, 2], "a row's");
  assert.equal(firstOwn([{ top: 0, bottom: 39, left: 0, right: 5, area: [0, 0, 39, 5] }], { c: 3 }, 40), 0, "none of its own: the first");
  const at = { places, rows: 20, columns: 6 };
  assert.deepEqual(stepFrom(1, 2, 1, 0, at), { r: 4, c: 2 }, "down out of C2:C4 whole");
  assert.deepEqual(stepFrom(3, 2, -1, 0, at), { r: 0, c: 0 }, "up out of it, onto A1:E1's first cell");
  assert.deepEqual(stepFrom(2, 1, 0, 1, at), { r: 1, c: 2 }, "right onto C2:C4: its first cell");
  assert.deepEqual(stepFrom(0, 0, 0, 1, at), { r: 0, c: 4 }, "right out of A1:E1 whole");
  assert.deepEqual(stepFrom(0, 2, 1, 0, at), { r: 1, c: 0 }, "down out of A1:E1 from its first column, as Excel (its first cell is the one the keys are at)");
  assert.deepEqual(stepFrom(19, 5, 1, 1, at), { r: 19, c: 5 }, "held at the sheet's edge");
}

// ---------- what each sheet keeps in this tab ----------
{
  const kept = new Map();
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)) };
  const memory = createSheetMemory(storage, "gallery-sheet:f1");
  assert.equal(memory.shown, null);
  memory.show("销售");
  memory.keep("销售", { x: 10, y: 13000, sel: { r0: 2, c0: 2, r1: 8, c1: 4 }, q: "华东" });
  const again = createSheetMemory(storage, "gallery-sheet:f1");
  assert.equal(again.shown, "销售", "the sheet shown, after the page loads again");
  assert.deepEqual(again.of("销售"), { x: 10, y: 13000, sel: { r0: 2, c0: 2, r1: 8, c1: 4 }, q: "华东" }, "its scroll, its selection, its words found");
  assert.equal(again.of("成本"), null);
  kept.set("gallery-sheet:old", "汇总");
  assert.equal(createSheetMemory(storage, "gallery-sheet:old").shown, "汇总", "an older page's (the name alone) read");
  kept.set("gallery-sheet:bad", "{not json");
  assert.equal(createSheetMemory(storage, "gallery-sheet:bad").shown, null, "words of another's: nothing kept");
  for (let at = 0; at < 70; at++) again.keep(`表${at}`, { x: 0, y: at });
  assert.ok(again.of("表69") && !again.of("表0") && !again.of("销售"), "at most 64 sheets kept, the oldest let go");
  assert.equal(createSheetMemory(null, "x").of("y"), null, "no storage: nothing kept, nothing thrown");
}

// ---------- what the top bar's mark says of the file (mark.mjs) ----------
{
  assert.equal(markOf({}), null);
  assert.equal(markOf({ held: { why: "busy", lock: false } }), null, "tried again in a moment: nothing said");
  const open = markOf({ held: { why: "open", lock: false } });
  assert.deepEqual([open.label, "rows" in open, "foot" in open], ["Excel 正开着", false, false]);
  assert.match(open.words, /关掉以后会自动存进去/);
  const lock = markOf({ held: { why: "open", lock: true }, stale: "旧的", part: "一部分" });
  assert.deepEqual([lock.label, lock.rows, lock.words.split("\n").slice(1)], ["Excel 正开着", [{ label: "仍然写进去" }], ["旧的", "一部分"]], "the first gives the label, all of them the words");
  assert.match(lock.foot, /锁文件/);
  assert.equal(markOf({ held: { why: "offline" }, kept: true }), null, "the bar's own 离线 says it");
  assert.equal(markOf({ held: { why: "offline" }, kept: false }).label, "连不上 Gallery");
  assert.deepEqual([markOf({ stale: "旧的", part: "一部分" }).label, markOf({ part: "一部分" })], ["先显示上一版", { label: "只显示了一部分", words: "一部分" }]);
}

console.log("Checked an Excel workbook's page's places: letters and addresses (a quoted sheet's name, $, the last cell), the columns shown (the file's widths, hidden ones out, the grid filling the view), a column as a place and back, the frozen pane (none past half the view; the reader's own over the file's), merged areas as places (a hidden column in one, one of hidden ones alone), the selection grown to them, the keys stepping out of and onto them, each sheet's place kept in the tab, and what the top bar's mark says of the file.");
