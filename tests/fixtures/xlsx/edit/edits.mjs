// Usage: node tests/fixtures/xlsx/edit/edits.mjs --write <folder> [--only a,b]   the edited files, and the list of them as JSON
//        node tests/fixtures/xlsx/edit/edits.mjs --words <file.json>            the Chinese words make-edit.ps1 builds base.xlsx with
//        node tests/fixtures/xlsx/edit/edits.mjs --picture <file.png>           a picture for a cell
//
// The edits of a workbook that the product's writer is held to (and the ones it must never make), each with what it does in terms a
// writer understands (`steps`) and the file it makes from an original of this folder. Excel's answer about each is answers/<name>.json
// (make-edit.ps1): whether it opens, what every cell shows, how many charts, pivot tables and the rest there are. The files are made
// here by plain text editing of the parts, apart from src/ on purpose: they are what a writer's output is compared with, part by part.
//
// base.xlsx (Excel made it, make-edit.ps1) has, on 销售: a table with a calculated column and a totals row (A1:F12), sums, a shared
// formula (I2:I6), an array formula (J2:J4), a spill (K2:K4), a merged area (M1:N2), a named cell with a format (O2, Rate), formulas
// by name and by table column, a text, a boolean and an error result, INDIRECT and OFFSET, a hyperlink, three validations (A14
// list, B14 whole number, C14 date), a colour scale, a comment, a row with a style (20), a column with a style (V), a hidden column
// (W) and row (9), a chart; on 透视 a pivot table and formulas pointing at 销售; on 填报 a protected sheet with unlocked cells
// (B2, B3); on 模型 a data table (B5:B7, its input B1) and a picture in a cell (A1, a cell with vm: Excel put it there).
//
// A step is one of:
//   { set: "销售!C2", v: 100 }               a number (text: "…", bool: true, error: "#N/A", formula: "SUM(A1:A2)" without =, clear: true)
//   { set: …, format: "percent" | "date" | "bold" }   the same with a style added at the end of styles.xml
//   { uncache: ["销售!E2"] }                  the formula stays, its cached result goes (and t="str|b|e" with it); an array's or a
//                                            spill's further cells lose their value and keep their style
//   { cache: { "销售!E2": 250 } }             the formula stays, this result is written
//   { calc: 'calcId="1"' }                   the attributes of calcPr (null: calcPr taken out; { insert }: put where the schema says)
//   { chainOut: ["销售!H2"] }                 the cell's entries in calcChain.xml taken out ({ chainGone: true }: the whole part)
//   { addSheet: "新表" }                     a sheet at the end, A1 = 7
//   { xml: [part, from, to] }                the text `from` of a part replaced (found exactly once)
//   { raw: (parts) => void }                 anything else
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { readZip } from "../../../../src/transfer/zip.mjs";
import { zipBuffer } from "../zipwrite.mjs";

export const EDIT_DIR = path.dirname(fileURLToPath(import.meta.url));

export const WORDS = Object.freeze({
  sales: "销售",
  pivot: "透视",
  form: "填报",
  model: "模型",
  heads: ["地区", "产品", "数量", "单价", "金额", "备注"],
  regions: ["华东", "华北", "华南"],
  product: "产品",
  note: "首批",
  sum: "合计",
  plusOne: "加一",
  arrayHead: "数组",
  spillHead: "溢出",
  merged: "合并区",
  rate: "税率",
  taxed: "含税",
  total: "总数",
  other: "其它",
  link: "链接",
  comment: "批注",
  italic: "斜体列",
  hidden: "隐藏列",
  fill: "填这里",
});

const S = WORDS.sales;
const P = WORDS.pivot;
const F = WORDS.form;
const M = WORDS.model;

/** Every cell whose value changes when 销售!C2 (4) becomes 100, by sheet (the pivot table's own cells stay until it is refreshed). */
export const DEPENDENTS_OF_C2 = Object.freeze([
  ...["E2", "C12", "E12", "H2", "H3", "I2", "J2", "J3", "J4", "K2", "K3", "K4", "P2", "Q2", "R2", "R3", "R5", "R6"].map((a) => `${S}!${a}`),
  `${P}!H1`,
  `${P}!H2`,
  `${F}!D2`,
]);
/** What those cells hold once C2 is 100 (Excel's answer for 02-dependents-cleared says the same). */
export const RESULTS_OF_C2 = Object.freeze({
  [`${S}!E2`]: 250, [`${S}!C12`]: 208, [`${S}!E12`]: 1144, [`${S}!H2`]: 1315, [`${S}!H3`]: 2630, [`${S}!I2`]: 101,
  [`${S}!J2`]: 1000, [`${S}!J3`]: 60, [`${S}!J4`]: 80, [`${S}!K2`]: 200, [`${S}!K3`]: 106, [`${S}!K4`]: 108,
  [`${S}!P2`]: 1446.5000000000002, [`${S}!Q2`]: 226, [`${S}!R2`]: `${WORDS.regions[0]}-100`, [`${S}!R3`]: true, [`${S}!R5`]: 1315, [`${S}!R6`]: 114,
  [`${P}!H1`]: 1315, [`${P}!H2`]: 1316, [`${F}!D2`]: 200,
});

// A workbook that holds a volatile formula (INDIRECT, OFFSET: R5 and R6) is calculated whole by Excel as it opens, whatever its calcId
// says (48-volatile-recalculates). The edits that show what an old, a missing or a wrong result looks like take the two out first.
const VOLATILE = [`${S}!R5`, `${S}!R6`];
const steady = [...VOLATILE.map((full) => ({ set: full, clear: true })), { chainOut: VOLATILE }];
const DEPENDENTS = DEPENDENTS_OF_C2.filter((full) => !VOLATILE.includes(full));
const RESULTS = Object.fromEntries(Object.entries(RESULTS_OF_C2).filter(([full]) => !VOLATILE.includes(full)));

const C2 = { set: `${S}!C2`, v: 100 };
const cleared = { uncache: DEPENDENTS };
const ours = { cache: RESULTS };
const wrong = { cache: { ...RESULTS, [`${S}!H2`]: 1 } };
const calcOne = { calc: 'calcId="1"' };
const manual = { calc: 'calcId="191029" calcMode="manual"' };

export const EDITS = Object.freeze([
  { name: "00-same", about: "the original, written again with no change", steps: [] },
  { name: "01-number-alone", about: "one number changed, every formula's old result left: Excel shows the old sums", steps: [...steady, C2] },
  { name: "02-dependents-cleared", about: "the same, the results that depend on it taken out: Excel works them out as it opens", steps: [...steady, C2, cleared] },
  { name: "03-cleared-anchors-only", about: "the same, the array's and the spill's further cells left with their values", steps: [...steady, C2, { uncache: DEPENDENTS.filter((a) => !/![JK][34]$/.test(a)) }] },
  { name: "04-cleared-calcid-1", about: "results taken out and calcId=1: what the product writes when a result is unknown", steps: [...steady, C2, cleared, calcOne] },
  { name: "05-results-written-calcid-1", about: "the right results written and calcId=1: what the product writes when it worked them out", steps: [...steady, C2, ours, calcOne] },
  { name: "06-wrong-result-calcid-1", about: "a wrong result (H2 = 1) with calcId=1: Excel puts it right", steps: [...steady, C2, wrong, calcOne] },
  { name: "07-wrong-result-kept", about: "a wrong result with the calcId left: Excel keeps showing it (why calcId=1 is written)", steps: [...steady, C2, wrong] },
  { name: "08-manual-cleared", about: "a manual-calculation workbook with results taken out: blank until F9", steps: [...steady, C2, cleared, manual] },
  { name: "09-manual-results-written", about: "a manual-calculation workbook with the results written and calcId=1", steps: [...steady, C2, ours, { calc: 'calcId="1" calcMode="manual"' }] },
  { name: "10-manual-fullcalc", about: "manual with fullCalcOnLoad=1: does it calculate?", steps: [...steady, C2, cleared, { calc: 'calcId="191029" calcMode="manual" fullCalcOnLoad="1"' }] },
  {
    name: "11-styles-added",
    about: "new cells with a percent, a date and a bold style added at the end of styles.xml",
    steps: [{ set: `${S}!A16`, v: 0.5, format: "percent" }, { set: `${S}!B16`, v: 46383, format: "date" }, { set: `${S}!C16`, text: "粗", format: "bold" }],
  },
  { name: "12-sheet-added", about: "a worksheet added at the end", steps: [{ addSheet: "新表" }] },
  { name: "13-texts", about: "inline strings: outer and double spaces, a newline, a literal _x0041_, a control character, emoji, full width", steps: [
    { set: `${S}!F3`, text: "  两端 空格  " }, { set: `${S}!F4`, text: "第一行\n第二行" }, { set: `${S}!F5`, text: "_x0041_ 是字" }, { set: `${S}!F6`, text: "控\u000b制\u0001符" },
    { set: `${S}!F7`, text: "表情 \u{1F600} ＡＢＣ & <b> \"q\"" }, { set: `${S}!F8`, text: "\t制表\r\n回车" },
  ] },
  { name: "14-kinds", about: "a boolean, an error, a whole number past 15 digits kept as text, a long decimal, a negative, 1e300", steps: [
    { set: `${S}!F3`, bool: true }, { set: `${S}!F4`, error: "#N/A" }, { set: `${S}!F5`, text: "1234567890123456789" }, { set: `${S}!F6`, v: 0.1 + 0.2 }, { set: `${S}!F7`, v: -1e-9 }, { set: `${S}!F8`, v: 1e300 }, { set: `${S}!F10`, error: "#DIV/0!" },
  ] },
  { name: "15-cleared-cells", about: "cells emptied: a styled one kept as <c r s/>, a plain one taken out", steps: [{ set: `${S}!O2`, clear: true }, { set: `${S}!F2`, clear: true }, { set: `${S}!D2`, clear: true }, { uncache: [`${S}!E2`, `${S}!E12`, `${S}!H2`, `${S}!H3`, `${S}!P2`, `${S}!R5`, `${P}!H1`, `${P}!H2`] }, calcOne] },
  { name: "16-new-cells", about: "cells that were not there: a new row between, a new row after the last, a row with a style (20), a column with a style (V), past the dimension and past a row's spans", steps: [
    { set: `${S}!A17`, v: 17 }, { set: `${S}!D13`, text: "d13" }, { set: `${S}!C20`, v: 0.25 }, { set: `${S}!V3`, text: "斜" }, { set: `${S}!V20`, v: 1 }, { set: `${S}!Z2`, v: 26 }, { set: `${S}!AB40`, v: 2 }, { set: `${S}!A1000`, text: "末" },
  ] },
  { name: "17-merged-anchor", about: "the merged area written at its first cell", steps: [{ set: `${S}!M1`, text: "新合并" }] },
  { name: "18-protected-unlocked", about: "a protected sheet's unlocked cell changed", steps: [{ set: `${F}!B2`, v: 20 }, { set: `${F}!B3`, text: "填了" }, { uncache: [`${F}!C2`] }, calcOne] },
  { name: "19-protected-locked", about: "a locked cell of a protected sheet changed: Excel opens it (the refusal is the product's)", steps: [{ set: `${F}!A1`, v: 6 }] },
  { name: "20-formula-to-value", about: "a formula replaced by a value, its entry taken out of calcChain", steps: [{ set: `${S}!H3`, v: 7 }, { chainOut: [`${S}!H3`] }, calcOne] },
  { name: "21-formula-to-value-chain-kept", about: "the same with the calcChain entry left: Excel refuses the file", refused: true, steps: [{ set: `${S}!H3`, v: 7 }] },
  { name: "22-chain-gone", about: "calcChain.xml taken out whole, with its relationship and content type", steps: [{ set: `${S}!H3`, v: 7 }, { chainGone: true }, calcOne] },
  {
    name: "23-shared-first-replaced",
    about: "a value over the first cell of a shared formula: the formula and its range move to the next cell",
    steps: [
      { set: `${S}!I2`, v: 1 },
      { raw: (parts) => editCell(parts, `${S}!I3`, (cell) => cell.replace(/<f t="shared" si="(\d+)"\/>/, '<f t="shared" ref="I3:I6" si="$1">C3+1</f>')) },
      { chainOut: [`${S}!I2`] },
      calcOne,
    ],
  },
  { name: "24-shared-first-naive", about: "the same with the shared formula not moved: Excel refuses the file", refused: true, steps: [{ set: `${S}!I2`, v: 1 }, { chainOut: [`${S}!I2`] }] },
  { name: "25-array-child-value", about: "a value written into an array formula's further cell: Excel drops it", steps: [{ raw: (parts) => editCell(parts, `${S}!J3`, (cell) => cell.replace(/<v>[^<]*<\/v>/, "<v>999</v>")) }] },
  { name: "26-spill-child-value", about: "a value written into a spill's further cell", steps: [{ raw: (parts) => editCell(parts, `${S}!K3`, (cell) => cell.replace(/<v>[^<]*<\/v>/, "<v>999</v>")) }] },
  { name: "27-table-header-part-not", about: "a table's header cell changed and the table part not: Excel refuses or repairs", refused: true, steps: [{ set: `${S}!B1`, text: "品名" }] },
  { name: "28-pivot-cell-written", about: "a value written into a pivot table's cell", steps: [{ set: `${P}!B4`, v: 999 }] },
  { name: "29-data-table-input", about: "a data table's input changed, the table's results and the formula taken out", steps: [{ set: `${M}!B1`, v: 7 }, { uncache: [`${M}!B4`, `${M}!B5`, `${M}!B6`, `${M}!B7`] }, calcOne] },
  { name: "30-vm-cell-replaced", about: "a number written over a picture in a cell, vm taken off", steps: [{ set: `${M}!A1`, v: 3 }] },
  { name: "31-new-formulas", about: "formulas typed in with no result, newer functions with their _xlfn. prefix, an unknown function, a circle", steps: [
    { set: `${S}!F3`, formula: "SUM(C2:C11)" }, { set: `${S}!F4`, formula: '_xlfn.XLOOKUP("产品3",B2:B11,C2:C11)' }, { set: `${S}!F5`, formula: '_xlfn.TEXTJOIN(",",TRUE,A2:A4)' },
    { set: `${S}!F6`, formula: '_xlfn.IFS(C2>0,"正",TRUE,"负")' }, { set: `${S}!F7`, formula: "NOSUCH(C2)" }, { set: `${S}!F8`, formula: "F8+1" }, { set: `${S}!F10`, formula: "XLOOKUP(1,C2:C11,C2:C11)" },
    { set: `${S}!F11`, formula: "SUM(SalesTable[数量])+Rate+'透视'!H2" }, calcOne,
  ] },
  { name: "32-formula-too-few-arguments", about: "IF() written: Excel refuses the whole file", refused: true, steps: [{ set: `${S}!F3`, formula: "IF()" }] },
  { name: "33-formula-with-equals", about: "a formula written with its =: Excel takes it (the product writes it without)", steps: [{ set: `${S}!F3`, formula: "=SUM(C2:C3)" }] },
  { name: "34-dynamic-without-prefix", about: "SEQUENCE written without its prefix and without the metadata a spill needs", steps: [{ set: `${S}!X2`, formula: "SEQUENCE(3)" }, calcOne] },
  { name: "35-no-calcpr-cleared", about: "workbook.xml with no calcPr, results taken out", steps: [...steady, C2, cleared, { calc: null }] },
  { name: "36-calcpr-inserted", about: "a calcPr put where the schema says (after definedNames), with calcId=1", steps: [...steady, C2, wrong, { calc: null }, { calc: { insert: 'calcId="1"' } }] },
  { name: "37-calcpr-after-pivotcaches", about: "a calcPr put after pivotCaches, against the schema's order: Excel refuses", refused: true, steps: [...steady, C2, cleared, { calc: null }, { xml: ["xl/workbook.xml", "</pivotCaches>", '</pivotCaches><calcPr calcId="1"/>'] }] },
  { name: "38-row-deleted-cells-moved", about: "a row deleted by moving cells only: Excel refuses", refused: true, steps: [{ raw: (parts) => shiftRows(parts, S, 5, -1) }] },
  { name: "39-row-inserted-cells-moved", about: "a row inserted above row 2 of 填报 by moving cells only, calcChain out: Excel opens it without a word and C3 works on B2, the empty row (in 销售, under a table, the same is refused)", steps: [{ raw: (parts) => shiftRows(parts, F, 2, 1) }, { chainGone: true }] },
  { name: "40-sheet-renamed-workbook-only", about: "a sheet renamed in workbook.xml only: Excel opens it, what named it says #REF! and the chart is empty", steps: [{ xml: ["xl/workbook.xml", `<sheet name="${S}"`, '<sheet name="改名"'] }] },
  { name: "41-cells-out-of-order", about: "a row's cells out of order: Excel refuses", refused: true, steps: [{ raw: (parts) => editCell(parts, `${S}!H3`, (cell) => `<c r="Z3"><v>1</v></c>${cell}`) }] },
  { name: "42-broken-control", about: "a part that is not XML: Excel refuses (the control of every refusal)", refused: true, steps: [{ xml: ["xl/worksheets/sheet1.xml", "</sheetData>", "</sheetData><nonsense>"] }] },
  { name: "42-unknown-element", about: "an element the schema does not have after sheetData: Excel opens it (an open file proves no schema)", steps: [{ xml: ["xl/worksheets/sheet1.xml", "</sheetData>", "</sheetData><nonsense/>"] }] },
  { name: "43-cleared-protected-view", about: "results taken out, opened in protected view as a downloaded file is: nothing is calculated, the cells are blank", protectedView: true, steps: [...steady, C2, cleared, calcOne] },
  { name: "49-wrong-result-protected-view", about: "a wrong result with calcId=1 opened in protected view: the wrong number shows until editing is enabled", protectedView: true, steps: [...steady, C2, wrong, calcOne] },
  { name: "44-macro-edited", from: "../excel/macro.xlsm", about: "a macro-enabled workbook's number changed, its VBA part as it was", steps: [{ raw: (parts) => macroEdit(parts) }] },
  { name: "45-strict-cleared", from: "strict.xlsx", about: "a Strict Open XML workbook: a number changed, results taken out", steps: [...steady, C2, cleared, calcOne] },
  { name: "46-strict-new-cells", from: "strict.xlsx", about: "a Strict workbook with new cells, inline text, a new row", steps: [{ set: `${S}!F3`, text: "新" }, { set: `${S}!A17`, v: 17 }, { set: `${S}!B16`, v: 46383, format: "date" }] },
  { name: "47-prefixed-edited", from: "../samples/prefixed-elements.xlsx", about: "prefixed elements (x:c): a number changed and a cell added with the prefix", steps: [{ raw: (parts) => prefixedEdit(parts) }] },
  { name: "48-volatile-recalculates", about: "a wrong result and the calcId left, in a workbook that holds INDIRECT and OFFSET: Excel calculates everything anyway", steps: [C2, wrong] },
]);

// ---------- the parts of a workbook ----------
const text = (parts, name) => {
  const found = parts.get(name);
  if (found === undefined) throw new Error(`no part ${name}`);
  return typeof found === "string" ? found : found.toString("utf8");
};
const put = (parts, name, value) => parts.set(name, value);
const once = (value, from, to) => {
  const at = value.indexOf(from);
  if (at < 0 || value.indexOf(from, at + from.length) >= 0) throw new Error(`not exactly once: ${from}`);
  return value.slice(0, at) + to + value.slice(at + from.length);
};
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** name -> { part, index (1-based, as calcChain counts) } */
function sheetsOf(parts) {
  const workbook = text(parts, "xl/workbook.xml");
  const rels = text(parts, "xl/_rels/workbook.xml.rels");
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/\bId="([^"]*)"/.exec(m[0])[1], /\bTarget="([^"]*)"/.exec(m[0])[1]]));
  return new Map(
    [...workbook.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)].map((m, at) => {
      const name = /\bname="([^"]*)"/.exec(m[0])[1];
      const id = /\br:id="([^"]*)"/.exec(m[0])[1];
      return [name, { part: `xl/${target.get(id).replace(/^\/xl\//, "")}`, index: Number(/\bsheetId="(\d+)"/.exec(m[0])[1]), order: at + 1 }];
    }),
  );
}
const splitAddress = (full) => {
  const [, sheet, column, row] = /^(.*)!([A-Z]+)(\d+)$/.exec(full);
  return { sheet, column, row: Number(row), a: column + row };
};
const columnNumber = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const cellPattern = (a) => new RegExp(`<c r="${a}"(?=[ />])[^>]*?(?:/>|>.*?</c>)`, "s");

function editCell(parts, full, change) {
  const { sheet, a } = splitAddress(full);
  const { part } = sheetsOf(parts).get(sheet);
  const xml = text(parts, part);
  const found = cellPattern(a).exec(xml);
  if (!found) throw new Error(`no cell ${full}`);
  put(parts, part, xml.slice(0, found.index) + change(found[0]) + xml.slice(found.index + found[0].length));
}

const xmlText = (value) =>
  value
    .replace(/_x([0-9A-Fa-f]{4})_/g, "_x005F_x$1_")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "_x000D_");

function cellXml(a, style, step) {
  const s = style ? ` s="${style}"` : "";
  if (step.clear) return style ? `<c r="${a}"${s}/>` : "";
  if (step.formula !== undefined) return `<c r="${a}"${s}><f>${xmlText(step.formula)}</f></c>`;
  if (step.text !== undefined) return `<c r="${a}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlText(step.text)}</t></is></c>`;
  if (step.bool !== undefined) return `<c r="${a}"${s} t="b"><v>${step.bool ? 1 : 0}</v></c>`;
  if (step.error !== undefined) return `<c r="${a}"${s} t="e"><v>${step.error}</v></c>`;
  return `<c r="${a}"${s}><v>${String(step.v)}</v></c>`;
}

/** The style a cell that is not there takes: its row's (customFormat), else its column's. */
function inheritedStyle(sheetXml, row, column) {
  const rowTag = new RegExp(`<row r="${row}"(?=[ />])[^>]*>`).exec(sheetXml)?.[0];
  if (rowTag && /\bcustomFormat="1"/.test(rowTag)) return /\ss="(\d+)"/.exec(rowTag)?.[1];
  const number = columnNumber(column);
  for (const col of sheetXml.matchAll(/<col\b[^>]*>/g)) {
    const min = Number(/\bmin="(\d+)"/.exec(col[0])[1]);
    const max = Number(/\bmax="(\d+)"/.exec(col[0])[1]);
    if (number >= min && number <= max) return /\bstyle="(\d+)"/.exec(col[0])?.[1];
  }
  return undefined;
}

/** A style added at the end of cellXfs: a copy of `from` with one thing changed. The index of it. */
function addStyle(parts, from, format) {
  let styles = text(parts, "xl/styles.xml");
  const xfs = /<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/.exec(styles);
  const list = xfs[2].match(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g);
  let xf = list[Number(from ?? 0)];
  const setAttr = (tag, name, value) => (new RegExp(`\\s${name}="[^"]*"`).test(tag.split(">")[0]) ? tag.replace(new RegExp(`\\s${name}="[^"]*"`), ` ${name}="${value}"`) : tag.replace("<xf", `<xf ${name}="${value}"`));
  if (format === "percent") xf = setAttr(setAttr(xf, "numFmtId", 9), "applyNumberFormat", 1);
  if (format === "date") xf = setAttr(setAttr(xf, "numFmtId", 14), "applyNumberFormat", 1);
  if (format === "bold") {
    const fonts = /<fonts count="(\d+)"([^>]*)>([\s\S]*?)<\/fonts>/.exec(styles);
    const each = fonts[3].match(/<font\b[^>]*?(?:\/>|>[\s\S]*?<\/font>)/g);
    const fontId = Number(/\bfontId="(\d+)"/.exec(xf)?.[1] ?? 0);
    const bold = each[fontId].replace(/^<font>/, "<font><b/>");
    styles = styles.replace(fonts[0], `<fonts count="${each.length + 1}"${fonts[2]}>${fonts[3]}${bold}</fonts>`);
    xf = setAttr(setAttr(xf, "fontId", each.length), "applyFont", 1);
  }
  const again = /<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/.exec(styles);
  styles = styles.replace(again[0], `<cellXfs count="${list.length + 1}">${again[2]}${xf}</cellXfs>`);
  put(parts, "xl/styles.xml", styles);
  return String(list.length);
}

function setCell(parts, step) {
  const { sheet, column, row, a } = splitAddress(step.set);
  const { part } = sheetsOf(parts).get(sheet);
  let xml = text(parts, part);
  const found = cellPattern(a).exec(xml);
  let style = found ? /\ss="(\d+)"/.exec(found[0].split(">")[0])?.[1] : inheritedStyle(xml, row, column);
  if (step.format) {
    style = addStyle(parts, style, step.format);
  }
  const made = cellXml(a, style, step);
  if (found) {
    xml = xml.slice(0, found.index) + made + xml.slice(found.index + found[0].length);
  } else if (made) {
    const rowFound = new RegExp(`<row r="${row}"(?=[ />])[^>]*?(?:/>|>.*?</row>)`, "s").exec(xml);
    if (rowFound) {
      let whole = rowFound[0].endsWith("/>") ? `${rowFound[0].slice(0, -2)}></row>` : rowFound[0];
      const after = [...whole.matchAll(/<c r="([A-Z]+)\d+"/g)].find((m) => columnNumber(m[1]) > columnNumber(column));
      whole = after ? whole.slice(0, after.index) + made + whole.slice(after.index) : once(whole, "</row>", `${made}</row>`);
      const spans = /\sspans="(\d+):(\d+)"/.exec(whole);
      if (spans && (columnNumber(column) < Number(spans[1]) || columnNumber(column) > Number(spans[2]))) whole = whole.replace(spans[0], "");
      xml = xml.slice(0, rowFound.index) + whole + xml.slice(rowFound.index + rowFound[0].length);
    } else {
      const next = [...xml.matchAll(/<row r="(\d+)"/g)].find((m) => Number(m[1]) > row);
      const whole = `<row r="${row}">${made}</row>`;
      xml = next ? xml.slice(0, next.index) + whole + xml.slice(next.index) : once(xml, "</sheetData>", `${whole}</sheetData>`);
    }
    // the dimension grows to the new cell
    const dimension = /<dimension ref="([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?"\/>/.exec(xml);
    if (dimension) {
      const [, c1, r1, c2 = c1, r2 = r1] = dimension;
      const left = columnNumber(column) < columnNumber(c1) ? column : c1;
      const right = columnNumber(column) > columnNumber(c2) ? column : c2;
      xml = xml.replace(dimension[0], `<dimension ref="${left}${Math.min(Number(r1), row)}:${right}${Math.max(Number(r2), row)}"/>`);
    }
  }
  // an emptied plain cell may leave a row with nothing in it: Excel is content with it
  put(parts, part, xml);
}

function uncache(parts, full) {
  editCell(parts, full, (cell) => {
    let out = cell.replace(/<v>[^<]*<\/v>|<v\/>|<v xml:space="preserve">[^<]*<\/v>/, "").replace(/\st="(?:str|e|b)"/, "");
    out = out.replace(/<c ([^>]*)><\/c>/, "<c $1/>");
    return out;
  });
}

function cache(parts, full, value) {
  uncache(parts, full);
  editCell(parts, full, (cell) => {
    const open = cell.endsWith("/>") ? `${cell.slice(0, -2)}></c>` : cell;
    const type = typeof value === "string" ? ' t="str"' : typeof value === "boolean" ? ' t="b"' : "";
    const written = typeof value === "boolean" ? (value ? "1" : "0") : typeof value === "string" ? xmlText(value) : String(value);
    return open.replace(/^<c ([^>]*)>/, `<c $1${type}>`).replace(/<\/c>$/, `<v>${written}</v></c>`);
  });
}

function setCalc(parts, calc) {
  let workbook = text(parts, "xl/workbook.xml");
  const found = /<calcPr\b[^>]*\/>/.exec(workbook);
  if (calc === null) {
    if (!found) throw new Error("no calcPr");
    workbook = workbook.replace(found[0], "");
  } else if (calc.insert !== undefined) {
    const after = workbook.includes("</definedNames>") ? "</definedNames>" : "</sheets>";
    workbook = once(workbook, after, `${after}<calcPr ${calc.insert}/>`);
  } else {
    if (!found) throw new Error("no calcPr");
    workbook = workbook.replace(found[0], `<calcPr ${calc}/>`);
  }
  put(parts, "xl/workbook.xml", workbook);
}

/** calcChain.xml's entries of these cells taken out; an entry that carried the sheet (i) for the ones after it hands it on. */
function chainOut(parts, cells) {
  const sheets = sheetsOf(parts);
  const gone = new Set(cells.map((full) => { const { sheet, a } = splitAddress(full); return `${sheets.get(sheet).index}!${a}`; }));
  const chain = text(parts, "xl/calcChain.xml");
  let at = 0;
  const entries = [...chain.matchAll(/<c r="([A-Z]+\d+)"([^>]*)\/>/g)].map((m) => {
    const i = /\si="(\d+)"/.exec(m[2])?.[1];
    if (i !== undefined) at = Number(i);
    return { sheet: at, a: m[1], rest: m[2], tag: m[0] };
  });
  const kept = entries.filter((each) => !gone.has(`${each.sheet}!${each.a}`));
  if (kept.length === entries.length) throw new Error(`none of ${cells.join(", ")} is in calcChain.xml`);
  let previous = null;
  const written = kept.map((each) => {
    const own = /\si="(\d+)"/.test(each.rest);
    const tag = own || each.sheet === previous ? each.tag : `<c r="${each.a}" i="${each.sheet}"${each.rest}/>`;
    previous = each.sheet;
    return tag;
  });
  const first = chain.indexOf("<c ");
  const last = chain.lastIndexOf("/>") + 2;
  put(parts, "xl/calcChain.xml", chain.slice(0, first) + written.join("") + chain.slice(last));
}

function chainGone(parts) {
  if (!parts.delete("xl/calcChain.xml")) throw new Error("no calcChain.xml");
  put(parts, "[Content_Types].xml", text(parts, "[Content_Types].xml").replace(/<Override PartName="\/xl\/calcChain\.xml"[^>]*\/>/, ""));
  put(parts, "xl/_rels/workbook.xml.rels", text(parts, "xl/_rels/workbook.xml.rels").replace(/<Relationship [^>]*calcChain[^>]*\/>/, ""));
}

function addSheet(parts, name) {
  const workbook = text(parts, "xl/workbook.xml");
  const ids = [...workbook.matchAll(/\bsheetId="(\d+)"/g)].map((m) => Number(m[1]));
  const next = Math.max(...ids) + 1;
  put(parts, "xl/workbook.xml", once(workbook, "</sheets>", `<sheet name="${name}" sheetId="${next}" r:id="rId90"/></sheets>`));
  put(parts, "xl/_rels/workbook.xml.rels", once(text(parts, "xl/_rels/workbook.xml.rels"), "</Relationships>", `<Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet90.xml"/></Relationships>`));
  put(parts, "[Content_Types].xml", once(text(parts, "[Content_Types].xml"), "</Types>", '<Override PartName="/xl/worksheets/sheet90.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'));
  put(parts, "xl/worksheets/sheet90.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData></worksheet>');
}

/** Cells of rows from `from` on moved by `by` (-1 also takes row `from` out): the cells only, nothing that points at them. */
function shiftRows(parts, sheet, from, by) {
  const { part } = sheetsOf(parts).get(sheet);
  const xml = text(parts, part);
  put(parts, part, xml.replace(/<sheetData>[\s\S]*<\/sheetData>/, (data) =>
    data.replace(/<row r="(\d+)"([^>]*?)(\/>|>[\s\S]*?<\/row>)/g, (whole, r, attrs, rest) => {
      if (Number(r) === from && by < 0) return "";
      if (Number(r) < from) return whole;
      const moved = rest.replace(/<c r="([A-Z]+)(\d+)"/g, (_, c, n) => `<c r="${c}${Number(n) + by}"`).replace(/ ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g, (_, a, b, c, d) => ` ref="${a}${Number(b) + by}:${c}${Number(d) + by}"`);
      return `<row r="${Number(r) + by}"${attrs}${moved}`;
    }),
  ));
}

/** macro.xlsm (tests/fixtures/xlsx/excel): the first number of its first sheet changed, the formulas' results taken out, calcId=1. */
function macroEdit(parts) {
  const part = [...sheetsOf(parts).values()][0].part;
  let xml = text(parts, part);
  const number = /<c r="([A-Z]+\d+)"(?: s="\d+")?><v>(-?[\d.]+)<\/v><\/c>/.exec(xml);
  if (!number) throw new Error("no number cell in macro.xlsm");
  xml = xml.replace(number[0], number[0].replace(`<v>${number[2]}</v>`, "<v>50</v>"));
  xml = xml.replace(/(<f>[\s\S]*?<\/f>)<v>[^<]*<\/v>/g, "$1");
  put(parts, part, xml);
  if (parts.has("xl/workbook.xml")) {
    const workbook = text(parts, "xl/workbook.xml");
    put(parts, "xl/workbook.xml", /<calcPr\b/.test(workbook) ? workbook.replace(/calcId="\d+"/, 'calcId="1"') : workbook);
  }
}

/** prefixed-elements.xlsx: the first number changed, a cell added after the last one of its row, both with the prefix. */
function prefixedEdit(parts) {
  const part = "xl/worksheets/sheet1.xml";
  let xml = text(parts, part);
  const number = /<x:c r="([A-Z]+)(\d+)"(?: s="\d+")?><x:v>(-?[\d.]+)<\/x:v><\/x:c>/.exec(xml);
  if (!number) throw new Error("no number cell in prefixed-elements.xlsx");
  xml = xml.replace(number[0], number[0].replace(`<x:v>${number[3]}</x:v>`, "<x:v>77</x:v>"));
  const row = new RegExp(`(<x:row r="${number[2]}"[^>]*>[\\s\\S]*?)(</x:row>)`);
  xml = xml.replace(row, `$1<x:c r="Z${number[2]}" t="inlineStr"><x:is><x:t>新</x:t></x:is></x:c>$2`);
  put(parts, part, xml.replace(/\sspans="[^"]*"/g, "").replace(/<x:dimension ref="[^"]*"\/>/, ""));
}

export function partsOf(bytes) {
  return new Map(readZip(bytes).map((entry) => [entry.name, entry.data]));
}

/** The parts of the edited file (a Map of name to Buffer or string) and its original's. */
export function applyEdit(edit) {
  const from = path.resolve(EDIT_DIR, edit.from ?? "base.xlsx");
  const original = fs.readFileSync(from);
  const parts = partsOf(original);
  for (const step of edit.steps) {
    if (step.set !== undefined) setCell(parts, step);
    else if (step.uncache !== undefined) for (const full of step.uncache) uncache(parts, full);
    else if (step.cache !== undefined) for (const [full, value] of Object.entries(step.cache)) cache(parts, full, value);
    else if (step.calc !== undefined) setCalc(parts, step.calc);
    else if (step.chainOut !== undefined) chainOut(parts, step.chainOut);
    else if (step.chainGone !== undefined) chainGone(parts);
    else if (step.addSheet !== undefined) addSheet(parts, step.addSheet);
    else if (step.xml !== undefined) put(parts, step.xml[0], once(text(parts, step.xml[0]), step.xml[1], step.xml[2]));
    else step.raw(parts);
  }
  return { parts, original, extension: path.extname(from) };
}

/** The edited file's bytes (a zip written by ../zipwrite.mjs: the parts as they are, in the original's order). */
export function editedBytes(edit) {
  const { parts } = applyEdit(edit);
  return zipBuffer([...parts].map(([name, data]) => ({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8") })));
}

export const editNamed = (name) => {
  const found = EDITS.find((each) => each.name === name);
  if (!found) throw new Error(`no edit ${name}`);
  return found;
};

// ---------- a small PNG for a picture in a cell ----------
function png() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 8, 0, 0, 0, 8, 8, 2, 0, 0, 0]);
  const pixels = Buffer.concat(Array.from({ length: 8 }, () => Buffer.from([0, ...Array.from({ length: 8 }, () => [46, 117, 182]).flat()])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  if (value("--words")) fs.writeFileSync(value("--words"), JSON.stringify(WORDS));
  else if (value("--picture")) fs.writeFileSync(value("--picture"), png());
  else if (value("--write")) {
    const folder = value("--write");
    fs.mkdirSync(folder, { recursive: true });
    const only = value("--only")?.split(",");
    const made = EDITS.filter((edit) => !only || only.includes(edit.name)).map((edit) => {
      const file = `${edit.name}${path.extname(edit.from ?? "base.xlsx")}`;
      fs.writeFileSync(path.join(folder, file), editedBytes(edit));
      return { name: edit.name, file, protectedView: edit.protectedView === true };
    });
    console.log(JSON.stringify(made));
  } else throw new Error("--write <folder> | --words <file> | --picture <file>");
}
