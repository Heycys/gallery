// Usage: node tests/fixtures/xlsx/index.mjs [--write] [--readme] [--check]
//
// The xlsx corpus (X0 of the Excel work): two kinds of workbook, each with one sentence of what it tests.
//  - excel/   workbooks that a copy of Excel wrote (make-excel.ps1), each with answers/excel/<name>.json: what Excel itself says every
//             cell shows (`Range.Text`), holds and is formatted as, which sheets there are and which are hidden, the merged areas, the
//             hidden rows and columns, the frozen panes. A reader of the product holds itself to those answers.
//  - samples/ workbooks made here, as this file says (the committed file is checked against it: git must never change a byte of
//             samples/ or excel/, .gitattributes says `-text` for them): what a copy of Excel does not write (another writer's habits,
//             a damaged or a lying file, a file that is not a workbook at all), and a few that Excel was made to open for its answer.
// The big ones a script makes (./generate.mjs: never in git). `--write` makes the files of samples/; `--readme` writes the table of
// README.md; `--check` reports what is out of step (the zips are compared entry by entry, not byte by byte: another Node may deflate
// differently).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { readZip } from "../../../src/transfer/zip.mjs";
import { CT, MAIN, REL, TYPES, XML, book, fx, inl, num, row, sst, stringTable, STYLES, ws } from "./book.mjs";
import { oleFile } from "./ole.mjs";
import { zipBuffer } from "./zipwrite.mjs";

export const XLSX_DIR = path.dirname(fileURLToPath(import.meta.url));
export const SAMPLES_DIR = path.join(XLSX_DIR, "samples");
export const EXCEL_DIR = path.join(XLSX_DIR, "excel");
export const ANSWERS_DIR = path.join(XLSX_DIR, "answers");

export const TRAITS = Object.freeze({
  zip: "a zip package of XML parts (a modern workbook)",
  ole: "an OLE compound file (an old .xls, or a workbook with an open password)",
  strict: "Strict OOXML namespaces",
  prefix: "XML elements with a namespace prefix (x:c)",
  "no-r": "rows or cells without their r attribute (their place is their order)",
  inline: "text in the cell (inlineStr), no shared string",
  "iso-date": "dates as ISO text (t=\"d\")",
  "no-cache": "formulas with no cached result",
  "full-calc": "calcPr fullCalcOnLoad=1: the writer says the cached results are not to be trusted",
  rich: "rich text, phonetic runs, escapes",
  paths: "relationship targets written another way (absolute, another case)",
  sparse: "two cells at the opposite corners of the sheet",
  merges: "thousands of merged areas",
  "bad-ref": "a reference to something that is not there (a shared string past the table)",
  hostile: "a file made to hurt a reader (a DOCTYPE with entities, sizes that lie)",
  damaged: "does not read as a workbook (truncated, empty, text, HTML, old or encrypted)",
  macro: "a macro-enabled workbook with a VBA part the reader must never open",
  links: "external links and data connections (cached values only, nothing followed)",
  date1904: "the 1904 date system",
  chartsheet: "sheets that are not worksheets (a chart sheet, a dialog sheet)",
  shared: "shared and array formulas",
  order: "rows and cells out of order",
  views: "panes, hidden rows and columns, whole-sheet column styles, rows with a style only",
  builtin: "number formats by their built-in id only (no format code in the file)",
  kinds: "every kind of cell value (numbers at the edge, booleans, every error)",
  bom: "XML parts that start with a byte-order mark",
  lock: "the owner file Excel and WPS leave beside an open workbook",
  excel: "Excel was made to open it and give its answers (answers/samples/)",
});

/**
 * @typedef {object} Sample
 * @property {string} file        the path under samples/ (always with "/")
 * @property {readonly string[]} traits   what is awkward about it (the vocabulary above)
 * @property {string} note        one sentence: what it tests
 * @property {string} outcome     what a reader makes of it: "ok", or why it is not a workbook it can show: "encrypted", "xls", "xlsb", "corrupt", "empty", "text", "html", "not-a-workbook"
 * @property {() => Buffer} make  its bytes
 * @property {(made: Buffer, committed: Buffer) => boolean} same   whether the committed file is what make() says
 * @property {{ sheets?: string[], cells?: Record<string, string> } | null} expect   what is certain by construction: the sheets' names, and what some cells show (checked against Excel's answer where there is one)
 */

// ---------- the comparison of a committed file with what make() says ----------
const sameBytes = (made, committed) => made.equals(committed);
function sameEntries(made, committed) {
  try {
    const a = readZip(made);
    const b = readZip(committed);
    return a.length === b.length && a.every((entry, at) => entry.name === b[at].name && entry.data.equals(b[at].data));
  } catch {
    return made.equals(committed);
  }
}

const SAMPLE_LIST = [];
function add(file, traits, note, outcome, make, extra = {}) {
  const zipped = traits.includes("zip");
  SAMPLE_LIST.push(Object.freeze({ file, traits: Object.freeze(traits), note, outcome, make, same: extra.same ?? (zipped ? sameEntries : sameBytes), expect: extra.expect ?? null }));
}
const zip = (files) => zipBuffer(files);
const sheet1 = (rows, options) => ({ name: "Sheet1", xml: ws(rows, options) });
const one = (rows, options = {}, more = {}) => zip(book({ sheets: [sheet1(rows, options)], ...more }));
const file = (files, name) => files.find((each) => each.name === name);

// ---------- another writer's habits ----------
add("no-r-attrs.xlsx", ["zip", "no-r", "inline", "excel"], "Rows and cells with no r attribute (the place is the order they come in, the way some writers leave it), then a row and a cell that say where they are: A1, B1, A2, B2, D4, A5.", "ok", () =>
  one('<row><c t="inlineStr"><is><t>a</t></is></c><c t="inlineStr"><is><t>b</t></is></c></row><row><c><v>1</v></c><c><v>2</v></c></row><row r="4"><c r="D4"><v>4</v></c></row><row><c><v>5</v></c></row>'),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "a", "Sheet1!B1": "b", "Sheet1!A2": "1", "Sheet1!B2": "2", "Sheet1!D4": "4", "Sheet1!A5": "5" } } });

add("inline-strings.xlsx", ["zip", "inline", "excel"], "Text written in the cell (inlineStr: leading and trailing spaces kept under xml:space, in runs, with a line break, with an entity) and no sharedStrings part at all.", "ok", () =>
  one(row(1, [inl("A1", "  spaced  "), '<c r="B1" t="inlineStr"><is><r><t xml:space="preserve">run </t></r><r><rPr><b/></rPr><t>two</t></r></is></c>', inl("C1", "line\nbreak"), inl("D1", "a & b < c")])),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "  spaced  ", "Sheet1!B1": "run two", "Sheet1!D1": "a & b < c" } } });

add("iso-dates.xlsx", ["zip", "iso-date", "excel"], "Dates as ISO text (t=\"d\"): one with a date format (shown as that), one with no format (shown as the ISO text), one with a time, one that is only a time.", "ok", () =>
  one(row(1, ['<c r="A1" s="1" t="d"><v>2026-12-15</v></c>', '<c r="B1" t="d"><v>2026-12-15</v></c>', '<c r="C1" s="8" t="d"><v>2026-12-15T08:30:00</v></c>', '<c r="D1" t="d"><v>08:30:00</v></c>'])),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "2026/12/15", "Sheet1!C1": "2026/12/15 8:30" } } });

add("strict-ooxml.xlsx", ["zip", "strict", "excel"], "Strict OOXML: the purl.oclc.org namespaces in the workbook, the sheet, the styles and the relationships; the content is what a transitional file would hold.", "ok", () => {
  const strict = "http://purl.oclc.org/ooxml/spreadsheetml/main";
  const sheetXml = `${XML}<worksheet xmlns="${strict}" xmlns:r="http://purl.oclc.org/ooxml/officeDocument/relationships"><sheetData>${row(1, [inl("A1", "strict"), num("B1", 42), num("C1", 0.5, 2)])}</sheetData></worksheet>`;
  return zip(book({ strict: true, workbookPr: ' conformance="strict"', sheets: [{ name: "严格", xml: sheetXml }], styles: STYLES.replace(MAIN, strict) }));
}, { expect: { sheets: ["严格"], cells: { "严格!A1": "strict", "严格!B1": "42", "严格!C1": "50%" } } });

add("prefixed-elements.xlsx", ["zip", "prefix", "excel"], "Every spreadsheet element written with a prefix (x:workbook, x:c, x:v), no default namespace, r: for relationships: a reader that matches the names without the prefix.", "ok", () => {
  const sheetXml = `${XML}<x:worksheet xmlns:x="${MAIN}" xmlns:r="${REL}"><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>prefixed</x:t></x:is></x:c><x:c r="B1"><x:v>7</x:v></x:c></x:row></x:sheetData></x:worksheet>`;
  const files = book({ sheets: [{ name: "Sheet1", xml: sheetXml }], styles: null });
  file(files, "xl/workbook.xml").data = `${XML}<x:workbook xmlns:x="${MAIN}" xmlns:r="${REL}"><x:sheets><x:sheet name="Sheet1" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>`;
  return zip(files);
}, { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "prefixed", "Sheet1!B1": "7" } } });

add("formulas-openpyxl.xlsx", ["zip", "no-cache", "full-calc"], "What openpyxl writes: formulas with no cached result (an empty <v/>, or none) and calcPr fullCalcOnLoad=1. Each formula cell shows 'not calculated', never 0 or blank.", "ok", () =>
  one(
    row(1, [num("A1", 2), num("B1", 3), fx("C1", "SUM(A1:B1)", "")]) + row(2, [num("A2", 5), num("B2", 7), fx("C2", "A2*B2", null)]) + row(3, [inl("A3", "x"), fx("B3", 'A3&"y"', null, { type: "str" })]),
    {},
    { calc: 'calcId="124519" fullCalcOnLoad="1"' },
  ),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "2", "Sheet1!C1": "(not calculated)", "Sheet1!C2": "(not calculated)" } } });

add("formulas-xlsxwriter.xlsx", ["zip", "no-cache", "full-calc"], "What XlsxWriter writes: formulas with a cached result of 0 (its default) and calcPr fullCalcOnLoad=1: the 0 is not a result, so each formula cell shows 'not calculated' and the cell bar says what the file holds.", "ok", () =>
  one(row(1, [num("A1", 2), num("B1", 3), fx("C1", "SUM(A1:B1)", 0)]) + row(2, [num("A2", 5), num("B2", 7), fx("C2", "A2*B2", 0)]), {}, { calc: 'calcId="124519" fullCalcOnLoad="1"' }),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!C1": "(not calculated)", "Sheet1!C2": "(not calculated)" } } });

add("formulas-no-cache.xlsx", ["zip", "no-cache"], "A workbook that does not ask for a full calculation but whose formulas have no <v> (another tool's habit): 'not calculated', and the formula beside it that has its result shows it.", "ok", () =>
  one(row(1, [num("A1", 2), num("B1", 3), fx("C1", "SUM(A1:B1)", null), fx("D1", "A1+1", 3)]), {}, { calc: 'calcId="191029"' }),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!C1": "(not calculated)", "Sheet1!D1": "3" } } });

add("rich-text-phonetic.xlsx", ["zip", "rich"], "Shared strings in runs, with phonetic runs (rPh: not the text of the cell), a carriage return and a line feed written as _x000D_ and _x000A_, an entity and a numeric character reference, an escaped escape (_x005F_), a leading space under xml:space.", "ok", () =>
  one(row(1, [sst("A1", 0), sst("B1", 1), sst("C1", 2), sst("D1", 3)]), {}, {
    strings: stringTable([
      { raw: '<r><t>东京</t></r><r><rPr><b/></rPr><t>大学</t></r><rPh sb="0" eb="2"><t>とうきょう</t></rPh><phoneticPr fontId="1"/>' },
      { raw: '<t xml:space="preserve">a_x000D__x000A_b</t>' },
      { raw: '<t xml:space="preserve"> lead &amp; trail &#x4E2D; </t>' },
      { raw: "<t>_x005F_x000D_ stays</t>" },
    ]),
  }),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "东京大学", "Sheet1!B1": "a\r\nb", "Sheet1!C1": " lead & trail 中 ", "Sheet1!D1": "_x000D_ stays" } } });

add("absolute-targets.xlsx", ["zip", "paths", "excel"], "Relationship targets written absolute (/xl/workbook.xml, /xl/worksheets/sheet1.xml, /xl/styles.xml): resolved from the package's root, not from the folder of the part that holds them.", "ok", () => {
  const files = book({ sheets: [sheet1(row(1, [inl("A1", "absolute"), num("B1", 1, 1)]))] });
  const rels = file(files, "xl/_rels/workbook.xml.rels");
  rels.data = rels.data.replace(/Target="worksheets\//g, 'Target="/xl/worksheets/').replace('Target="styles.xml"', 'Target="/xl/styles.xml"');
  const root = file(files, "_rels/.rels");
  root.data = root.data.replace('Target="xl/workbook.xml"', 'Target="/xl/workbook.xml"');
  return zip(files);
}, { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "absolute", "Sheet1!B1": "1900/1/1" } } });

add("part-name-case.xlsx", ["zip", "paths"], "A part named in one case and its relationship written in another (the zip holds xl/worksheets/Sheet1.xml, the relationship says ../xl/worksheets/sheet1.xml): found by the second try, case folded.", "ok", () => {
  const files = book({ sheets: [sheet1(row(1, [inl("A1", "case")]))] });
  file(files, "xl/worksheets/sheet1.xml").name = "xl/worksheets/Sheet1.xml";
  const rels = file(files, "xl/_rels/workbook.xml.rels");
  rels.data = rels.data.replace('Target="worksheets/sheet1.xml"', 'Target="../xl/worksheets/sheet1.xml"');
  return zip(files);
}, { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "case" } } });

add("bom-parts.xlsx", ["zip", "bom"], "Every XML part starts with a UTF-8 byte-order mark: it is not a character of the document.", "ok", () => {
  const files = book({ sheets: [sheet1(row(1, [inl("A1", "bom")]))] });
  const mark = Buffer.from([0xef, 0xbb, 0xbf]);
  return zip(files.map((each) => (/\.(xml|rels)$/.test(each.name) ? { ...each, data: Buffer.concat([mark, Buffer.from(each.data)]) } : each)));
}, { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "bom" } } });

// ---------- the shape of a sheet ----------
add("sparse-corners.xlsx", ["zip", "sparse"], "Two cells only, A1 and XFD1048576, and a dimension that says A1:XFD1048576: a reader that sized a table by the last row and column would ask for 17 billion cells.", "ok", () =>
  one(row(1, [inl("A1", "first")]) + row(1048576, [inl("XFD1048576", "last")]), { head: '<dimension ref="A1:XFD1048576"/>' }),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "first", "Sheet1!XFD1048576": "last" } } });

add("many-merges.xlsx", ["zip", "merges"], "5,000 merged areas (A1:B1, A2:B2 … down a column), each with its text in the left cell: they are given by the window, not all at once.", "ok", () => {
  const rows = [];
  const merges = [];
  for (let at = 1; at <= 5000; at += 1) {
    rows.push(row(at, [inl(`A${at}`, `row ${at}`), `<c r="B${at}"/>`]));
    merges.push(`<mergeCell ref="A${at}:B${at}"/>`);
  }
  return one(rows.join(""), { tail: `<mergeCells count="5000">${merges.join("")}</mergeCells>` });
}, { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "row 1", "Sheet1!A5000": "row 5000" } } });

add("unordered-rows.xlsx", ["zip", "order"], "Rows written 3, 1, 2 and the cells of a row out of order (C before A): the sheet reads as if they were in order.", "ok", () =>
  one(row(3, [inl("A3", "third")]) + row(1, [inl("C1", "c1"), inl("A1", "a1")]) + row(2, [inl("B2", "second")])),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "a1", "Sheet1!C1": "c1", "Sheet1!B2": "second", "Sheet1!A3": "third" } } });

add("views-and-columns.xlsx", ["zip", "views", "excel"], "A frozen pane (2 rows, 1 column), another sheet with a pane that is only split (not frozen), a hidden row and a hidden column, a column style over the whole tail of the sheet (min 5, max 16384: not a wide table), a row with only a style (not data), an outlined row.", "ok", () => {
  const frozen = ws(
    row(1, [inl("A1", "h1"), inl("B1", "h2"), inl("C1", "h3")]) +
      row(2, [inl("A2", "x"), num("B2", 2), num("C2", 3)]) +
      row(3, [inl("A3", "hidden row"), num("B3", 3)], ' hidden="1"') +
      row(4, [inl("A4", "y"), num("B4", 4), num("C4", 5)]) +
      row(5, [inl("A5", "outlined")], ' outlineLevel="1"') +
      '<row r="9" s="5" customFormat="1"><c r="A9" s="5"/><c r="B9" s="5"/></row>',
    {
      head:
        '<dimension ref="A1:C9"/><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>' +
        '<sheetFormatPr defaultColWidth="9" defaultRowHeight="15"/><cols><col min="1" max="1" width="14.5" customWidth="1"/><col min="3" max="3" width="9" hidden="1" customWidth="1"/><col min="5" max="16384" width="9" style="5"/></cols>',
    },
  );
  const split = ws(row(1, [inl("A1", "split, not frozen")]), { head: '<sheetViews><sheetView workbookViewId="0"><pane xSplit="2400" ySplit="1200" topLeftCell="C3" activePane="bottomRight" state="split"/></sheetView></sheetViews>' });
  return zip(book({ sheets: [{ name: "冻结", xml: frozen }, { name: "split", xml: split }] }));
}, { expect: { sheets: ["冻结", "split"], cells: { "冻结!A1": "h1", "冻结!B4": "4" } } });

add("chart-and-dialog-sheets.xlsx", ["zip", "chartsheet"], "A worksheet, a chart sheet and a dialog sheet (their parts and relationships are not a worksheet's): listed as tabs; the other two open as 'this is a chart sheet, only cells are shown'.", "ok", () => {
  const chart = `${XML}<chartsheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetViews><sheetView workbookViewId="0"/></sheetViews><drawing r:id="rId1"/></chartsheet>`;
  const dialog = `${XML}<dialogsheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetViews><sheetView workbookViewId="0"/></sheetViews></dialogsheet>`;
  return zip(book({ sheets: [sheet1(row(1, [inl("A1", "data")])), { name: "图表", xml: chart, kind: "chartsheet" }, { name: "对话框", xml: dialog, kind: "dialogsheet" }] }));
}, { expect: { sheets: ["Sheet1", "图表", "对话框"], cells: { "Sheet1!A1": "data" } } });

add("shared-and-array-formulas.xlsx", ["zip", "shared"], "A shared formula (the anchor C2 holds the text, C3 and C4 only point at it, each with its own cached result), an array formula over E2:E3, and an ordinary one: the cell bar says 'shared, same as C2'.", "ok", () =>
  one(
    row(1, [inl("A1", "n"), inl("C1", "double"), inl("E1", "array")]) +
      row(2, [num("A2", 1), '<c r="C2"><f t="shared" ref="C2:C4" si="0">A2*2</f><v>2</v></c>', '<c r="E2"><f t="array" ref="E2:E3">A2:A3*10</f><v>10</v></c>']) +
      row(3, [num("A3", 2), '<c r="C3"><f t="shared" si="0"/><v>4</v></c>', '<c r="E3"><v>20</v></c>']) +
      row(4, [num("A4", 3), '<c r="C4"><f t="shared" si="0"/><v>6</v></c>']),
    {},
    { calc: 'calcId="191029"' },
  ),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!C2": "2", "Sheet1!C3": "4", "Sheet1!C4": "6", "Sheet1!E2": "10", "Sheet1!E3": "20" } } });

add("values-kinds.xlsx", ["zip", "kinds", "excel"], "Every kind of value: numbers at the edge (1E+25, 18 digits, a double's largest that Excel takes), booleans, errors (#N/A, #DIV/0!), a formula's text result, an empty-string result, a cell with only a style.", "ok", () =>
  one(row(1, [
    num("A1", "1E+25"),
    num("B1", "0.30000000000000004"),
    num("C1", "123456789012345678"),
    num("D1", "1.79769313486231E+308"),
    '<c r="E1" t="b"><v>1</v></c>',
    '<c r="F1" t="b"><v>0</v></c>',
    '<c r="G1" t="e"><v>#N/A</v></c>',
    '<c r="J1" t="e"><v>#DIV/0!</v></c>',
    fx("K1", '"a"&"b"', "ab", { type: "str" }),
    fx("L1", '""', "", { type: "str" }),
    '<c r="M1" s="1"/>',
  ])),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!E1": "TRUE", "Sheet1!F1": "FALSE", "Sheet1!G1": "#N/A", "Sheet1!K1": "ab" } } });

const ERRORS = ["#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#SPILL!", "#CALC!", "#GETTING_DATA"];
add("error-values.xlsx", ["zip", "kinds"], "Every error a cell can hold, written as the file writes it (t=\"e\"): #NULL! #DIV/0! #VALUE! #REF! #NAME? #NUM! #N/A #SPILL! #CALC! #GETTING_DATA, one to a cell in a row: each shows as the file says (not as another language of Excel would). Excel itself takes #SPILL! and #CALC! only as the result of a formula, so it was not made to open this one.", "ok", () =>
  one(row(1, ERRORS.map((text, at) => `<c r="${String.fromCharCode(65 + at)}1" t="e"><v>${text}</v></c>`))),
  { expect: { sheets: ["Sheet1"], cells: Object.fromEntries(ERRORS.map((text, at) => [`Sheet1!${String.fromCharCode(65 + at)}1`, text])) } });

add("builtin-formats.xlsx", ["zip", "builtin", "excel"], "Number formats by their built-in id with no format code in the file: every id 0 to 58 on the number 1234.5678 (column B) and on the date 2026-12-15 08:30 (column C). Excel's answer is what each id means in a Chinese Excel (14 is yyyy/m/d, 27 to 36 and 50 to 58 are the Chinese dates).", "ok", () => {
  const xfs = Array.from({ length: 59 }, (_, id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0"${id ? ' applyNumberFormat="1"' : ""}/>`).join("");
  const styles = `${XML}<styleSheet xmlns="${MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="59">${xfs}</cellXfs></styleSheet>`;
  const rows = Array.from({ length: 59 }, (_, id) => row(id + 1, [num(`A${id + 1}`, id), num(`B${id + 1}`, "1234.5678", id), num(`C${id + 1}`, "46371.354166666664", id)])).join("");
  return one(rows, {}, { styles, calc: 'calcId="191029"' });
}, { expect: { sheets: ["Sheet1"], cells: { "Sheet1!B1": "1234.5678", "Sheet1!B2": "1235", "Sheet1!B3": "1234.57" } } });

add("date1904-synthetic.xlsx", ["zip", "date1904", "excel"], "workbookPr date1904=1: the serial 0 is 1904-01-01, and the same serial in the 1900 system is four years and a day earlier (1,462 days between the two).", "ok", () =>
  one(row(1, [num("A1", 0, 1), num("B1", 1, 1), num("C1", 45000, 1), num("D1", 44538.5, 8), num("E1", 0.5, 8)]), {}, { date1904: true }),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "1904/1/1", "Sheet1!B1": "1904/1/2" } } });

// ---------- files that are not what they say, and files made to hurt ----------
add("macro-stub.xlsm", ["zip", "macro"], "A macro-enabled workbook (the main part's content type says so) with a vbaProject.bin that holds a marker string and a workbook relationship to it: the cells are shown, that part is never opened.", "ok", () =>
  zip(book({
    mainType: CT.macroWorkbook,
    sheets: [sheet1(row(1, [inl("A1", "macro book"), num("B1", 1)]))],
    extraTypes: `<Override PartName="/xl/vbaProject.bin" ContentType="${CT.vba}"/>`,
    extraRels: '<Relationship Id="rId9" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>',
    extraFiles: [{ name: "xl/vbaProject.bin", data: Buffer.from("GALLERY-TEST-MARKER: a reader must never read this part (it stands for a VBA project)") }],
  })),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "macro book" } } });

add("external-links.xlsx", ["zip", "links"], "A formula over an external link (the cached 42 in externalLinks/, the link's target an external file), a workbook relationship to a web address (TargetMode External) and a connections part with a URL: the cached value is shown, nothing is followed, nothing is asked of the network.", "ok", () => {
  const link = `${XML}<externalLink xmlns="${MAIN}" xmlns:r="${REL}"><externalBook r:id="rId1"><sheetNames><sheetName val="Sheet1"/></sheetNames><sheetDataSet><sheetData sheetId="0"><row r="1"><cell r="A1"><v>42</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>`;
  const linkRels = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/externalLinkPath" Target="file:///other-book.xlsx" TargetMode="External"/></Relationships>`;
  return zip(book({
    sheets: [sheet1(row(1, [fx("A1", "[1]Sheet1!A1", 42)]))],
    extraTypes: `<Override PartName="/xl/externalLinks/externalLink1.xml" ContentType="${CT.externalLink}"/><Override PartName="/xl/connections.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.connections+xml"/>`,
    extraRels: `<Relationship Id="rId8" Type="${REL}/externalLink" Target="externalLinks/externalLink1.xml"/><Relationship Id="rId9" Type="${REL}/hyperlink" Target="http://example.invalid/never-fetched" TargetMode="External"/><Relationship Id="rId10" Type="${REL}/connections" Target="connections.xml"/>`,
    bookExtra: '<externalReferences><externalReference r:id="rId8"/></externalReferences>',
    extraFiles: [
      { name: "xl/externalLinks/externalLink1.xml", data: link },
      { name: "xl/externalLinks/_rels/externalLink1.xml.rels", data: linkRels },
      { name: "xl/connections.xml", data: `${XML}<connections xmlns="${MAIN}"><connection id="1" name="web" type="4"><webPr url="http://example.invalid/data"/></connection></connections>` },
    ],
  }));
}, { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "42" } } });

add("shared-string-past-the-table.xlsx", ["zip", "bad-ref"], "Cells that point at shared string 99 (the table has two), -1 and 'x': a grey placeholder with the reason in the cell bar, the rest of the sheet intact; the table's count attribute says 4294967295 (it is not trusted).", "ok", () =>
  one(row(1, [sst("A1", 0), sst("B1", 99), sst("C1", -1), '<c r="D1" t="s"><v>x</v></c>', sst("E1", 1)]), {}, { strings: stringTable(["zero", "one"], { count: 4294967295 }) }),
  { expect: { sheets: ["Sheet1"], cells: { "Sheet1!A1": "zero", "Sheet1!E1": "one" } } });

add("doctype-entities.xlsx", ["zip", "hostile"], "A sheet part that starts with a DOCTYPE declaring entities (the shape of a billion-laughs file, small): refused at once as a damaged workbook, an entity never expanded.", "corrupt", () =>
  zip(book({ sheets: [{ name: "Sheet1", xml: `${XML}<!DOCTYPE worksheet [<!ENTITY a "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>\n<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&b;&b;&b;</t></is></c></row></sheetData></worksheet>` }] })),
  { expect: { sheets: ["Sheet1"] } });

// The directory of a zip as its bytes say it (the declared sizes), for the sample whose sizes lie.
function directoryOf(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const out = [];
  for (let index = 0; index < count; index += 1) {
    const nameLength = buffer.readUInt16LE(at + 28);
    out.push({ name: buffer.toString("utf8", at + 46, at + 46 + nameLength), size: buffer.readUInt32LE(at + 24), packed: buffer.readUInt32LE(at + 20), local: buffer.readUInt32LE(at + 42) });
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return out;
}
function liarOf(buffer) {
  const entry = directoryOf(buffer).find((each) => each.name === "xl/worksheets/sheet1.xml");
  const start = entry.local + 30 + buffer.readUInt16LE(entry.local + 26) + buffer.readUInt16LE(entry.local + 28);
  return { size: entry.size, inflated: zlib.inflateRawSync(buffer.subarray(start, start + entry.packed)).length };
}
add("zip-liar.xlsx", ["zip", "hostile"], "A sheet part whose headers declare 1,024 bytes and that inflates to 16 MiB of zeros (a zip bomb, small): the reader stops at the declared size and says the file is damaged; it never holds the 16 MiB.", "corrupt", () =>
  zip(book({ sheets: [{ name: "Sheet1", xml: Buffer.alloc(16 * 1024 * 1024) }] }).map((each) => (each.name === "xl/worksheets/sheet1.xml" ? { ...each, lieSize: 1024 } : each))),
  {
    // not the bytes (zlib's output may differ): the entries' names and declared sizes, and what the lying one inflates to
    same: (made, committed) => {
      const names = (buffer) => directoryOf(buffer).map((each) => `${each.name}:${each.size}`).join();
      const a = liarOf(made);
      const b = liarOf(committed);
      return names(made) === names(committed) && a.size === b.size && a.inflated === b.inflated;
    },
  });

add("truncated.xlsx", ["zip", "damaged"], "A valid workbook cut 300 bytes short (a download that stopped): the end of the zip, with its directory, is missing: 'damaged', not a crash.", "corrupt", () => {
  const whole = zip(book({ sheets: [sheet1(row(1, [inl("A1", "cut")]))] }).map((each) => ({ ...each, method: "store" })));
  return whole.subarray(0, whole.length - 300);
});

add("empty.xlsx", ["damaged"], "No bytes at all (a file just created, or one whose save failed): 'this file is empty'.", "empty", () => Buffer.alloc(0));
add("text-renamed.xlsx", ["damaged"], "A text file with an .xlsx name (tab-separated lines): 'this is not an Excel workbook (it is text)', never opened as a table.", "text", () => Buffer.from("name\tqty\n苹果\t3\n梨\t5\n", "utf8"));
add("html-renamed.xlsx", ["damaged"], "An old-style Excel export (an HTML table with Excel's namespaces) saved with an .xlsx name: 'not a workbook (it is a web page)'.", "html", () =>
  Buffer.from('<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body><table><tr><td>名称</td><td>数量</td></tr><tr><td>苹果</td><td>3</td></tr></table></body></html>', "utf8"));

add("ole-workbook.xlsx", ["ole", "damaged"], "An OLE compound file with a Workbook stream, named .xlsx: an old .xls under a new name ('this is really an old Excel file (.xls)').", "xls", () =>
  oleFile([{ name: "Workbook", data: Buffer.from([0x09, 0x08, 0x10, 0x00, 0x00, 0x06, 0x05, 0x00]) }, { name: "\u0005SummaryInformation", data: Buffer.alloc(16) }]));
add("ole-encrypted.xlsx", ["ole", "damaged"], "An OLE compound file with EncryptionInfo and EncryptedPackage streams: a workbook with an open password ('this workbook has a password').", "encrypted", () =>
  oleFile([{ name: "EncryptionInfo", data: Buffer.from([0x04, 0x00, 0x04, 0x00, 0x40, 0x00, 0x00, 0x00]) }, { name: "EncryptedPackage", data: Buffer.alloc(64, 7) }, { name: "\u0006DataSpaces", data: Buffer.alloc(16) }]));
add("binary-workbook.xlsx", ["zip", "damaged"], "A zip whose workbook part is xl/workbook.bin (the binary .xlsb format) under an .xlsx name: 'this is a binary workbook (.xlsb)'.", "xlsb", () =>
  zip([
    { name: "[Content_Types].xml", data: `${XML}<Types xmlns="${TYPES}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.bin" ContentType="${CT.binaryWorkbook}"/></Types>` },
    { name: "_rels/.rels", data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.bin"/></Relationships>` },
    { name: "xl/workbook.bin", data: Buffer.from([0x83, 0x01, 0x00, 0x80, 0x01, 0x00]) },
  ]));

// The owner files: what Excel (~$name.xlsx) and WPS (.~name.xlsx) leave beside a workbook that is open: 165 bytes, not a zip.
const owner = () => {
  const bytes = Buffer.alloc(165, 0x20);
  const name = Buffer.from("Gallery", "latin1");
  bytes.writeUInt8(name.length, 0);
  name.copy(bytes, 1);
  Buffer.from("Gallery", "utf16le").copy(bytes, 56);
  bytes.fill(0, 70, 165);
  return bytes;
};
add("lock/~$report.xlsx", ["lock", "damaged"], "The owner file Excel leaves beside an open workbook (165 bytes, the user's name at the start, not a zip): the sidebar's scan skips it, never lists it as a workbook.", "not-a-workbook", owner);
add("lock/.~report.xlsx", ["lock", "damaged"], "The owner file WPS leaves beside an open workbook (the same shape, a dot and a tilde in front of the name): skipped by the scan too.", "not-a-workbook", owner);

/** Every sample, in the order of the list above. */
export const SAMPLES = Object.freeze(SAMPLE_LIST);

/** The sample with path `id` (under samples/), or undefined. */
export const sampleOf = (id) => SAMPLES.find((each) => each.file === id);

/** The committed bytes of a sample (a Buffer). */
export const readSample = (sample) => fs.readFileSync(path.join(SAMPLES_DIR, ...(typeof sample === "string" ? sample : sample.file).split("/")));

/** The samples that have trait `trait` (a key of TRAITS). */
export const samplesWith = (trait) => SAMPLES.filter((each) => each.traits.includes(trait));

/** The workbooks Excel wrote (excel/): their names, as the files in that folder are called. */
export const excelFiles = () => (fs.existsSync(EXCEL_DIR) ? fs.readdirSync(EXCEL_DIR).filter((name) => !name.startsWith(".")).sort() : []);

/** Excel's answer for a file of excel/ (`excel/<name>`) or of samples/ (`samples/<name>`), or null when it gave none. */
export function answerOf(relative) {
  const file = path.join(ANSWERS_DIR, `${relative}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

/**
 * Copies the samples (all, or those `pick` keeps) and every workbook of excel/ into `directory` (the samples under their own paths,
 * the workbooks directly), the bytes as they are; the list of the paths made (relative to `directory`). For a test that wants a
 * folder of them to register.
 */
export function materialize(directory, pick = () => true) {
  const made = [];
  for (const sample of SAMPLES.filter(pick)) {
    const target = path.join(directory, ...sample.file.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, readSample(sample));
    made.push(sample.file);
  }
  for (const name of excelFiles()) {
    if (!pick({ file: `excel/${name}`, traits: ["excel-made"] })) continue;
    fs.mkdirSync(directory, { recursive: true });
    fs.copyFileSync(path.join(EXCEL_DIR, name), path.join(directory, name));
    made.push(name);
  }
  return made;
}

// ---------- README.md's table ----------
const START = "<!-- samples:start -->";
const END = "<!-- samples:end -->";
const cell = (text) => text.replace(/\|/g, "\\|");

/** The table README.md holds between its two marks: one row per sample (file, a reader's outcome, traits, what it tests). */
export function readmeTable() {
  const rows = SAMPLES.map((each) => `| \`${each.file}\` | ${each.outcome} | ${each.traits.join(", ")} | ${cell(each.note)} |`);
  return ["| File (under samples/) | Outcome | Traits | What it tests |", "| --- | --- | --- | --- |", ...rows].join("\n");
}

/** README.md with its table made anew. */
export function readmeWithTable(text) {
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  if (from === -1 || to === -1 || to < from) throw new Error(`README.md needs ${START} and ${END} around the table`);
  return `${text.slice(0, from + START.length)}\n${readmeTable()}\n${text.slice(to)}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const readme = path.join(XLSX_DIR, "README.md");
  if (args.includes("--write")) {
    for (const sample of SAMPLES) {
      const target = path.join(SAMPLES_DIR, ...sample.file.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, sample.make());
    }
    console.log(`${SAMPLES.length} samples made under samples/`);
  }
  if (args.includes("--list-excel")) console.log(SAMPLES.filter((each) => each.traits.includes("excel")).map((each) => each.file).join(","));
  if (args.includes("--readme")) {
    fs.writeFileSync(readme, readmeWithTable(fs.readFileSync(readme, "utf8")));
    console.log("README.md's table written");
  }
  if (args.includes("--check") || args.length === 0) {
    const problems = [];
    for (const sample of SAMPLES) {
      const target = path.join(SAMPLES_DIR, ...sample.file.split("/"));
      if (!fs.existsSync(target)) problems.push(`${sample.file}: no file (node tests/fixtures/xlsx/index.mjs --write)`);
      else if (!sample.same(sample.make(), fs.readFileSync(target))) problems.push(`${sample.file}: not what make() says (node tests/fixtures/xlsx/index.mjs --write)`);
    }
    if (fs.existsSync(readme) && fs.readFileSync(readme, "utf8") !== readmeWithTable(fs.readFileSync(readme, "utf8"))) problems.push("README.md's table is out of date (--readme)");
    console.log(problems.length ? problems.join("\n") : `${SAMPLES.length} samples, all as intended`);
    process.exitCode = problems.length ? 1 : 0;
  }
}
