import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { colorOf, tinted } from "../../src/formats/xlsx/colors.mjs";
import { NONE, ROW, createGroundReader, createGrounds, groundsOf } from "../../src/formats/xlsx/grounds.mjs";
import { LIMITS, createSheetStore, openPackage, readBook, readSheet } from "../../src/formats/xlsx/index.mjs";
import { packageZip, openSplice } from "../../src/transfer/zip-splice.mjs";
import { book, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { EXCEL_SAYS, OTHER_WAYS, TINTS, budget, stylesOf, withTheme } from "../fixtures/xlsx/colors.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";

// The colours of a workbook as they are read (src/formats/xlsx/colors.mjs, styles.mjs, grounds.mjs; docs/folders.md "Excel workbooks", "Colours"): each way a
// file says one as Excel shows it (the answers kept in the fixture are Excel's own), a font's and a fill's of each cell format, and
// the grounds of cells with nothing in them kept in areas, within a limit, at no cost where there is none.

const packageOf = async (parts) => {
  const bytes = zipBuffer(parts);
  const zip = await openSplice({ size: bytes.length, read: (at, length) => bytes.subarray(at, at + length) });
  return openPackage(packageZip(zip), { inflated: 0, most: LIMITS.INFLATE_MOST, check() {} });
};
const stylesIn = async (styles, more = {}) => (await readBook(await packageOf(book({ sheets: [{ name: "一", xml: ws("") }], styles, ...more })))).styles;

// ---------- a colour, each way it is written ----------
{
  assert.equal(tinted("336699", 0), "336699");
  assert.equal(tinted("336699", 0.5), "8cb3d9");
  for (const [name, more] of [["none", {}], ["office", withTheme()]]) {
    const said = EXCEL_SAYS[name].split("\n").map((line) => line.split(" "));
    const ways = said.flatMap((line, theme) => line.map((hex, at) => [`theme="${theme}"${TINTS[at] ? ` tint="${TINTS[at]}"` : ""}`, hex]));
    const { xfs } = await stylesIn(stylesOf(ways.flatMap(([attrs]) => [{ ground: attrs }, { ink: attrs }])), more);
    ways.forEach(([attrs, hex], at) => {
      assert.equal(xfs[1 + at * 2].ground, hex, `${name}: a fill of ${attrs}`);
      assert.equal(xfs[2 + at * 2].ink, hex, `${name}: words in ${attrs}`);
      assert.deepEqual([xfs[1 + at * 2].ink, xfs[2 + at * 2].ground], [null, null]);
    });
  }
  const { xfs } = await stylesIn(stylesOf(OTHER_WAYS.flatMap(([attrs]) => [{ ground: attrs }, { ink: attrs }])));
  OTHER_WAYS.forEach(([attrs, ground, ink], at) => assert.deepEqual([xfs[1 + at * 2].ground, xfs[2 + at * 2].ink], [ground, ink], attrs));

  // The file's own list of the indexed ones; past what it lists, Excel's.
  const own = await stylesIn(stylesOf([{ ground: 'indexed="2"' }, { ground: 'indexed="5"' }, { ink: 'indexed="0"' }, { ground: 'indexed="64"' }], { indexed: ["102030", "405060", "708090"] }));
  assert.deepEqual(own.xfs.map(({ ground, ink }) => ground ?? ink), [null, "708090", "ffff00", "102030", "ffffff"]);

  // What is no plain colour is none: a pattern, a gradient, a fill with no pattern named, a colour there is none of. A solid one that names none is white.
  const fills = ['<patternFill patternType="gray125"/>', '<patternFill patternType="darkGrid"><fgColor rgb="FFFF0000"/></patternFill>', '<patternFill><fgColor rgb="FFFF0000"/></patternFill>', '<patternFill patternType="none"><fgColor rgb="FFFF0000"/></patternFill>', '<gradientFill degree="90"><stop position="0"><color rgb="FFFF0000"/></stop></gradientFill>', '<patternFill patternType="solid"><fgColor theme="40"/></patternFill>', '<patternFill patternType="solid"/>', '<patternFill patternType="solid"><bgColor rgb="FFFF0000"/></patternFill>'];
  assert.deepEqual((await stylesIn(stylesOf(fills.map((fill) => ({ fill }))))).xfs.map(({ ground }) => ground), [null, null, null, null, null, null, null, "ffffff", "ffffff"]);
  // The first two fills are Excel's own, whatever a file has there (asked of it: a green one written second is shown as its pattern of dots).
  const first = stylesOf([{ ground: 'rgb="FF112233"' }]).replace('<patternFill patternType="none"/>', '<patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill>').replace('<patternFill patternType="gray125"/>', '<patternFill patternType="solid"><fgColor rgb="FF00FF00"/></patternFill>').replace('fillId="2"', 'fillId="1"');
  assert.deepEqual((await stylesIn(first)).xfs.map(({ ground }) => ground), [null, null]);
  // Excel shows a format's fill and font whether or not the format says it applies them.
  assert.deepEqual((await stylesIn(stylesOf([{ ground: 'rgb="FF112233"', ink: 'rgb="FF445566"' }], { applied: false }))).xfs[1], { format: 0, bold: false, italic: false, align: null, valign: null, wrap: false, ink: "445566", ground: "112233" });
  // A conditional format's and a table's own formats (dxfs) are no cell's.
  const dxfs = stylesOf([{ ground: 'rgb="FF112233"' }]).replace("</styleSheet>", '<dxfs count="1"><dxf><font><color rgb="FFFF0000"/></font><fill><patternFill patternType="solid"><fgColor rgb="FF00FF00"/></patternFill></fill></dxf></dxfs></styleSheet>');
  assert.deepEqual((await stylesIn(dxfs)).xfs.map(({ ground }) => ground), [null, "112233"]);
  // A theme part that is no theme: Excel's own colours.
  assert.equal((await stylesIn(stylesOf([{ ground: 'theme="4"' }]), withTheme('<?xml version="1.0"?><nothing/>'))).xfs[1].ground, "156082");
  assert.equal(colorOf(null), null);
}

// ---------- the areas ----------
// `rows`: { row: [[first, last, format, blank], …] or { own, cells } }, formats 0 none, 1 red, 2 blue; → the areas as { "top:left:bottom:right": colour }.
const OF = Uint32Array.from([NONE, 0xff0000, 0x0000ff]);
const named = (ground) => (ground === NONE ? "none" : ground === 0xff0000 ? "red" : "blue");
const areasOf = (rows, { cols = [], most = 100, taken = () => {} } = {}) => {
  const reader = createGroundReader(OF, most);
  const grounds = createGrounds();
  for (const [first, last, xf] of cols) reader.col(first, last, xf);
  for (const [at, given] of Object.entries(rows).sort((a, b) => a[0] - b[0])) {
    const { own = null, cells } = Array.isArray(given) ? { cells: given } : given;
    reader.row(Number(at), own);
    for (const [first, last, xf, blank = true] of cells) for (let col = first; col <= last; col += 1) reader.cell(col, xf, blank);
    reader.end();
    if (taken(Number(at))) grounds.add(reader.take());
  }
  reader.stop();
  grounds.add(reader.take());
  const out = {};
  grounds.each(0, Infinity, (top, left, bottom, right, ground) => (out[left === ROW ? `${top}:row:${bottom}` : `${top}:${left}:${bottom}:${right}`] = named(ground)));
  return { out, grounds, cut: reader.cut };
};
{
  assert.equal(groundsOf([{ ground: null }, { ground: null }]), null, "a workbook with no ground asks for nothing");
  assert.deepEqual([...groundsOf([{ ground: null }, { ground: "ff0000" }])], [NONE, 0xff0000]);

  assert.deepEqual(areasOf({ 0: [[1, 3, 1]], 1: [[1, 3, 1]], 2: [[1, 3, 1]] }).out, { "0:1:2:3": "red" }, "the same run a row down: one area");
  assert.deepEqual(areasOf({ 0: [[1, 3, 1]], 1: [[1, 2, 1], [3, 3, 2]], 2: [[1, 3, 1]] }).out, { "0:1:0:3": "red", "1:1:1:2": "red", "1:3:1:3": "blue", "2:1:2:3": "red" });
  assert.deepEqual(areasOf({ 0: [[1, 3, 1]], 5: [[1, 3, 1]] }).out, { "0:1:0:3": "red", "5:1:5:3": "red" }, "never over rows that have none");
  assert.deepEqual(areasOf({ 0: [[0, 9, 1, false]], 1: [[0, 9, 1, false]] }).out, {}, "cells that all hold something say it themselves");
  assert.deepEqual(areasOf({ 0: [[0, 1, 1, false], [2, 3, 1]], 1: [[0, 3, 1, false]] }).out, { "0:0:1:3": "red" }, "one with a blank in it is kept whole");
  assert.deepEqual(areasOf({ 0: [[0, 1, 1], [2, 2, 0], [3, 3, 1]] }).out, { "0:0:0:1": "red", "0:3:0:3": "red" }, "a blank with no ground says nothing where nothing is under it");
  assert.deepEqual(areasOf({ 0: [[3, 3, 1], [1, 1, 1], [2, 2, 1]] }).out, { "0:1:0:3": "red" }, "cells written out of their order");
  assert.deepEqual(areasOf({ 0: [[1, 1, 1], [1, 1, 2]] }).out, { "0:1:0:1": "blue" }, "one written twice: the last");

  // A row's own, and a column's: a blank cell with a style of its own that has no ground has none.
  assert.deepEqual(areasOf({ 0: { own: 1, cells: [[4, 4, 0]] }, 1: { own: 1, cells: [] } }).out, { "0:4:0:4": "none", "0:row:1": "red" });
  assert.deepEqual(areasOf({ 0: { own: 0, cells: [] } }).out, {}, "a row's own style with no ground, no column under it with one");
  assert.deepEqual(areasOf({ 0: { own: 0, cells: [] }, 1: [[2, 2, 0], [3, 3, 0]] }, { cols: [[2, 2, 1]] }).out, { "0:row:0": "none", "1:2:1:2": "none" });

  // Handed over as they come: at each moment what the rows read so far have.
  const seen = [];
  const { out, grounds } = areasOf({ 0: [[1, 3, 1]], 1: [[1, 3, 1]], 2: [[7, 7, 2]] }, { taken: (at) => (seen.push(at), true) });
  assert.deepEqual([out, seen.length, grounds.areas], [{ "0:1:1:3": "red", "2:7:2:7": "blue" }, 3, 2]);
  assert.deepEqual(grounds.extent, { rows: 3, cols: 8 });
  const reader = createGroundReader(OF, 100);
  const half = createGrounds();
  reader.row(0, null);
  reader.cell(2, 1, true);
  reader.end();
  half.add(reader.take());
  assert.deepEqual([half.areas, half.extent], [1, { rows: 1, cols: 3 }], "an area still growing is there already");
  assert.equal(reader.take(), null, "nothing new");
  reader.row(1, null);
  reader.cell(2, 1, true);
  reader.end();
  half.add(reader.take());
  assert.deepEqual([half.areas, half.extent], [1, { rows: 2, cols: 3 }], "and grows in its own place");

  // The limit: whole rows, said from which on none is kept.
  const many = areasOf(Object.fromEntries(Array.from({ length: 50 }, (_, at) => [at, [[0, 0, 1 + (at % 2)]]])), { most: 10 });
  assert.deepEqual([many.cut, many.grounds.areas], [11, 11]);
  assert.equal(areasOf(Object.fromEntries(Array.from({ length: 5000 }, (_, at) => [at, [[0, 40, 1]]])), { most: 10 }).cut, null, "a large area is one");
}

// ---------- a sheet read ----------
{
  const pkg = await packageOf(budget());
  const read = await readBook(pkg);
  const store = createSheetStore();
  let head = null;
  const meta = await readSheet(pkg, read.sheets[0].part, { limits: LIMITS, errors: read.errors, grounds: groundsOf(read.styles.xfs), now: () => 0, onHead: (said) => (head = said), onBatch: (batch) => store.add(batch) });
  store.finish(meta);
  assert.deepEqual([store.extent, store.degraded, meta.groundsCut], [{ rows: 8, cols: 6 }, null, null], "the sheet is as far as its cells hold something, as ever");
  assert.deepEqual(store.grounds.extent, { rows: 20, cols: 6 }, "its grounds go on past them, its white cells not said");
  assert.deepEqual(head.cols.map(({ min, ground }) => [min, ground ?? null]), [[0, null], [7, "e2efda"]]);
  const plain = createSheetStore();
  const none = await readSheet(pkg, read.sheets[0].part, { limits: LIMITS, errors: read.errors, now: () => 0, onBatch: (batch) => plain.add(batch) });
  plain.finish(none);
  assert.deepEqual([none.groundsCut, plain.grounds.bytes, plain.count], [null, 0, store.count]);
  assert.equal(store.bytes - plain.bytes, store.grounds.bytes, "nothing else is held for them");
  const areas = [];
  store.grounds.each(0, Infinity, (top, left, bottom, right, ground) => areas.push([top, left, bottom, right, ground === NONE ? null : ground.toString(16)]));
  assert.deepEqual(areas, [[0, 0, 0, 5, "203764"], [2, 2, 4, 3, "fff2cc"], [5, 7, 5, 7, null], [6, 3, 6, 3, null], [6, ROW, 6, ROW, "bfbfbf"], [8, 1, 9, 3, "ed7d31"], [11, 0, 19, 3, "fff2cc"], [39, 0, 39, 5, "ffffff"]]);
}
{
  // Rows out of their order, and a sheet cut at a limit: the grounds of the rows it shows.
  const styles = stylesOf([{ ground: 'rgb="FFFF0000"' }]);
  const { xfs } = await stylesIn(styles);
  const readOf = async (rows, limits = {}) => {
    const pkg = await packageOf(book({ sheets: [{ name: "一", xml: ws(rows) }], styles }));
    const store = createSheetStore();
    const meta = await readSheet(pkg, "xl/worksheets/sheet1.xml", { limits: { ...LIMITS, ...limits }, grounds: groundsOf(xfs), onBatch: (batch) => store.add(batch) });
    store.finish(meta);
    const areas = [];
    store.grounds.each(0, Infinity, (top, left, bottom, right) => areas.push([top, left, bottom, right]));
    return { store, meta, areas };
  };
  const red = (at) => `<c r="${at}" s="1"/>`;
  const turned = await readOf(row(5, [num("A5", 1), red("B5")]) + row(2, [num("A2", 1), red("B2"), red("C2")]));
  assert.deepEqual(turned.areas, [[4, 1, 4, 1], [1, 1, 1, 2]]);
  const cut = await readOf(Array.from({ length: 40 }, (_, at) => row(at + 1, [num(`A${at + 1}`, 1), red(`B${at + 1}`)])).join(""), { CELLS_MOST: 10 });
  assert.equal(cut.meta.degraded.reason, "cells");
  assert.deepEqual(cut.areas, [[0, 1, 9, 1]], "as far as the cells are kept");
  const full = await readOf(Array.from({ length: 40 }, (_, at) => row(at + 1, [inl(`A${at + 1}`, "字"), ...(at % 2 ? [red(`B${at + 1}`)] : [])])).join(""), { GROUNDS_MOST: 5 });
  assert.deepEqual([full.meta.degraded, full.store.count, full.meta.groundsCut, full.areas.length], [null, 40, 11, 5], "past the limit the cells are whole all the same");
  // With no batch to go with (a sheet of blank cells alone) they come all the same.
  assert.deepEqual((await readOf(row(3, [red("B3"), red("C3")]))).areas, [[2, 1, 2, 2]]);
}

console.log(`xlsx-colors: ${EXCEL_SAYS.none.split(/\s/).length * 2} tints and ${OTHER_WAYS.length} other ways of a colour as Excel shows them, the grounds of blank cells in areas within a limit.`);
