// The rules a workbook sets for its cells (data validation), as Excel judges them (docs/folders.md "Editing a workbook"): the rules and
// the values each is asked of. make-rules.ps1 has a copy of Excel make rules.xlsx of them (the rules as Excel itself writes them, x14 ones
// too) and say of every value whether its rule lets it stand (Validation.Value: answers/rules.json); writtenBook() is a workbook written
// here, of what Excel's own dialog does not make (attributes left out, two rules on one cell, one rule on several areas), asked the same
// way. tests/unit/xlsx-rules.mjs holds Gallery's judging of the same files to the answers.
//   node tests/fixtures/xlsx/edit/rules.mjs --write <spec.json> <written.xlsx>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { book, fx, inl, num, row, ws } from "../book.mjs";
import { zipBuffer } from "../zipwrite.mjs";

// A value as the spec writes it: a number, a boolean, null (blank), { s: a text }, { f: a formula }, { e: an error }.
const s = (text) => ({ s: text });
const f = (formula) => ({ f: formula });
const e = (code) => ({ e: code });

/** Sheet 名单: what lists and limits point at, by address. */
export const DATA = {
  // A: a list of texts, one of them with a space before it, one twice
  A1: s("华东"), A2: s("Huabei"), A3: s("华南"), A4: s(" 西南"), A5: s("华东"), A6: s("ＡＢＣ"), A7: s("a*"), A8: s("Straße"),
  // B: numbers, a number as text, a date, a yes, an error
  B1: 1, B2: s("2"), B3: 46023, B4: true, B5: e("#N/A"), B6: 0.1, B7: s("TRUE"), B8: s("3.50"),
  // C: a list with blanks in it
  C1: s("甲"), C2: null, C3: s("乙"), C4: null,
  // D: nothing at all (D1:D3)
  // E: made by formulas
  E1: f('="小"&"计"'), E2: f("=1+1"), E3: f('=""'),
  // F: limits: a number, blank, a text of a number, a word, a yes, an error, a formula's number, an empty text
  F1: 5, F2: null, F3: s("5"), F4: s("上限"), F5: true, F6: 1, F7: f("=2+3"), F8: f('=""'), F9: 10,
  // H1:K1: a list in a row
  H1: s("红"), I1: s("黄"), J1: s("蓝"), K1: 7,
};
/** What these cells hold once the rules stand (Excel's dialog takes no limit that is an error as it is set). */
export const LATER = { F6: e("#N/A") };
/** The workbook's names. `then`: what the name is made to say once the rule stands (Excel's dialog takes no list of two columns). */
export const NAMES = [
  { name: "地区", refers: "=名单!$A$1:$A$8" },
  { name: "有空的", refers: "=名单!$C$1:$C$4" },
  { name: "全空的", refers: "=名单!$D$1:$D$3" },
  { name: "两列", refers: "=名单!$A$1:$A$3", then: "=名单!$A$1:$B$3" },
  { name: "上限", refers: "=名单!$F$1" },
  { name: "空上限", refers: "=名单!$F$2" },
  { name: "一格", refers: "=名单!$A$1" },
];

const TEXTS = [s("华东"), s(" 华东"), s("华东 "), s("Huabei"), s("huabei"), s("HUABEI"), s("华南"), s("西南"), s(" 西南"), s("华东,华南"), s("别处"), s("ABC"), s("ＡＢＣ"), s("abc"), s("a*"), s("ab"), s("*"), s("strasse"), s("STRASSE"), s(""), null, 1, true, e("#N/A")];
const NUMBERS = [1, s("1"), s("1.0"), s("01"), 2, s("2"), 0.1, s("0.1"), s("10%"), 2.5, s("2.5"), s("2.50"), 1000, s("1,000"), s("1000"), 46023, s("2026/1/1"), s("2026-01-01"), true, s("TRUE"), s("true"), e("#N/A"), s("#N/A"), 3.5, s("3.5"), s("3.50"), s(""), null];
const WHOLE = [1, 100, 0, 101, 5.5, 5.000000000000001, 100.00000000000001, 99.99999999999999, 1e15, -3, s("5"), s("abc"), true, false, e("#N/A"), s(""), null];
const AROUND = [4, 5, 6, 5.5, 4.999999999999999, 5.000000000000001, s("5"), s("6"), s("abc"), true, e("#DIV/0!"), s(""), null];
const DECIMAL = [0.1, 0.3, 0.30000000000000004, 0.3000000000000001, 0.300000000000001, 0.09999999999999999, 0.2, 0.31, 1, s("0.2"), true, null];
const DATES = [46022, 46023, 46023.5, 46386, 46387, 46387.5, 46388, 0, -1, 2958465, 2958466, 3000000, s("2026-06-01"), s("abc"), true, null];
const TIMES = [0, 0.375, 0.37499999, 0.5, 0.75, 0.7500001, 0.999, 1, 1.5, -0.5, 46023.5, s("12:00"), true, null];
const LENGTHS = [s("a"), s("ab"), s("abcd"), s("abcde"), s("中文"), s("中文五个字"), s("😀"), s("😀😀"), s("😀😀😀"), s("  "), s(" a "), s("a\nb"), 1, 12, 1234, 12345, 1.5, -12, -1234, 0.12, true, false, e("#N/A"), s(""), null, 46023, 1e20];

const LIST = { type: 3 };
const typed = (type, operator, f1, f2) => ({ type, operator, f1, ...(f2 === undefined ? {} : { f2 }) });
const [BETWEEN, OUTSIDE, EQUAL, OTHER, ABOVE, BELOW, FROM, UPTO] = [1, 2, 3, 4, 5, 6, 7, 8];
const [WHOLE_T, DECIMAL_T, DATE_T, TIME_T, LENGTH_T, CUSTOM_T] = [1, 2, 4, 5, 6, 7];

/** The rules, each a row of sheet 规则: { id, type, operator, f1, f2, blank (false: "ignore blank" off), style, quiet (no error message), values }. */
export const RULES = [
  // ---------- lists written out ----------
  { id: "written", ...LIST, f1: "华东,Huabei, 华南 ,别 处", values: [...TEXTS.slice(0, 11), s("别 处"), s(" 华南 "), s("华南 "), s(""), null, 1, true] },
  { id: "written-numbers", ...LIST, f1: "1,2.5,10%,1000,2026/1/1,TRUE,#N/A,3.50", values: NUMBERS },
  { id: "written-gaps", ...LIST, f1: "是,,否,", values: [s("是"), s("否"), s("别的"), s(""), s(" "), null, 0] },
  { id: "written-not-blank", ...LIST, f1: "是,否", blank: false, values: [s("是"), s("别的"), s(""), null] },
  { id: "written-quotes", ...LIST, f1: '5",6",a&b,<c>', values: [s('5"'), s("5"), s("a&b"), s("<c>"), s('6""')] },
  { id: "written-one", ...LIST, f1: "只有一个", values: [s("只有一个"), s("只有"), null] },
  // ---------- lists of cells ----------
  { id: "area", ...LIST, f1: "=名单!$A$1:$A$8", values: TEXTS },
  { id: "area-numbers", ...LIST, f1: "=名单!$B$1:$B$8", values: NUMBERS },
  { id: "area-blanks", ...LIST, f1: "=名单!$C$1:$C$4", values: [s("甲"), s("乙"), s("丙"), s(""), null, 0] },
  { id: "area-blanks-kept", ...LIST, f1: "=名单!$C$1:$C$4", blank: false, values: [s("甲"), s("乙"), s("丙"), s(""), null, 0] },
  { id: "area-empty", ...LIST, f1: "=名单!$D$1:$D$3", values: [s("甲"), s(""), null, 0] },
  { id: "area-empty-kept", ...LIST, f1: "=名单!$D$1:$D$3", blank: false, values: [s("甲"), s(""), null, 0] },
  { id: "area-formulas", ...LIST, f1: "=名单!$E$1:$E$3", values: [s("小计"), 2, s("2"), s(""), s("别的"), null] },
  { id: "area-row", ...LIST, f1: "=名单!$H$1:$K$1", values: [s("红"), s("蓝"), 7, s("7"), s("绿")] },
  { id: "area-column", ...LIST, f1: "=名单!$A:$A", values: [s("华东"), s("别处"), s("huabei"), null] },
  { id: "area-cell", ...LIST, f1: "=名单!$A$1", values: [s("华东"), s("别处")] },
  { id: "area-same-sheet", ...LIST, f1: "=$A$1:$A$3", values: [s("written"), s("WRITTEN-GAPS"), s("别处")] },
  { id: "name", ...LIST, f1: "=地区", values: TEXTS },
  { id: "name-blanks", ...LIST, f1: "=有空的", values: [s("甲"), s("乙"), s("丙"), s(""), null, 0, 5] },
  { id: "name-blanks-kept", ...LIST, f1: "=有空的", blank: false, values: [s("甲"), s("乙"), s("丙"), s(""), null, 0] },
  { id: "name-empty", ...LIST, f1: "=全空的", values: [s("甲"), s(""), null, 0] },
  { id: "name-two-columns", ...LIST, f1: "=两列", values: [s("华东"), s("Huabei"), 1, s("2"), 46023, s("别处")] },
  { id: "name-cell", ...LIST, f1: "=一格", values: [s("华东"), s("别处")] },
  // ---------- numbers ----------
  { id: "whole-between", ...typed(WHOLE_T, BETWEEN, "1", "100"), values: WHOLE },
  { id: "whole-between-not-blank", ...typed(WHOLE_T, BETWEEN, "1", "100"), blank: false, values: [5, s(""), null] },
  { id: "whole-outside", ...typed(WHOLE_T, OUTSIDE, "1", "100"), values: WHOLE },
  { id: "whole-equal", ...typed(WHOLE_T, EQUAL, "5"), values: AROUND },
  { id: "whole-other", ...typed(WHOLE_T, OTHER, "5"), values: AROUND },
  { id: "whole-above", ...typed(WHOLE_T, ABOVE, "5"), values: AROUND },
  { id: "whole-below", ...typed(WHOLE_T, BELOW, "5"), values: AROUND },
  { id: "whole-from", ...typed(WHOLE_T, FROM, "5"), values: AROUND },
  { id: "whole-upto", ...typed(WHOLE_T, UPTO, "5"), values: AROUND },
  { id: "whole-negative", ...typed(WHOLE_T, BETWEEN, "-10", "-1"), values: [-5, -1, 0, -10.5, -11] },
  { id: "decimal-between", ...typed(DECIMAL_T, BETWEEN, "0.1", "0.3"), values: DECIMAL },
  { id: "decimal-equal", ...typed(DECIMAL_T, EQUAL, "0.3"), values: DECIMAL },
  { id: "decimal-other", ...typed(DECIMAL_T, OTHER, "0.3"), values: DECIMAL },
  { id: "decimal-above", ...typed(DECIMAL_T, ABOVE, "0.3"), values: DECIMAL },
  { id: "decimal-upto", ...typed(DECIMAL_T, UPTO, "0.3"), values: DECIMAL },
  // ---------- limits in cells ----------
  { id: "limit-cell", ...typed(WHOLE_T, UPTO, "=名单!$F$1"), values: AROUND },
  { id: "limit-blank", ...typed(WHOLE_T, UPTO, "=名单!$F$2"), values: [0, 5, -5, 5.5, s("abc"), null] },
  { id: "limit-blank-kept", ...typed(WHOLE_T, UPTO, "=名单!$F$2"), blank: false, values: [0, 5, -5, 5.5, s("abc"), null] },
  { id: "limit-text-number", ...typed(WHOLE_T, UPTO, "=名单!$F$3"), values: [0, 5, 6, 5.5, s("5"), null] },
  { id: "limit-word", ...typed(WHOLE_T, UPTO, "=名单!$F$4"), values: [0, 5, 6, 5.5, null] },
  { id: "limit-yes", ...typed(WHOLE_T, UPTO, "=名单!$F$5"), values: [0, 1, 2, null] },
  { id: "limit-word-from", ...typed(WHOLE_T, FROM, "=名单!$F$4"), values: [0, 5, 5.5, true, null] },
  { id: "limit-word-equal", ...typed(WHOLE_T, OTHER, "=名单!$F$3"), values: [0, 5, null] },
  { id: "limit-word-between", ...typed(DECIMAL_T, BETWEEN, "=名单!$F$1", "=名单!$F$4"), values: [0, 5, 6, true, null] },
  { id: "limit-yes-from", ...typed(DECIMAL_T, FROM, "=名单!$F$5"), values: [0, 5, true, false, null] },
  { id: "limit-error", ...typed(WHOLE_T, UPTO, "=名单!$F$6"), values: [0, 5, null] },
  { id: "limit-formula", ...typed(WHOLE_T, UPTO, "=名单!$F$7"), values: [0, 5, 6, null] },
  { id: "limit-empty-text", ...typed(WHOLE_T, UPTO, "=名单!$F$8"), values: [0, 5, null] },
  { id: "limit-name", ...typed(DECIMAL_T, UPTO, "=上限"), values: [0, 5, 5.1, null] },
  { id: "limit-name-blank", ...typed(DECIMAL_T, UPTO, "=空上限"), values: [0, 5, -1, s("abc"), null] },
  { id: "limit-one-blank", ...typed(DECIMAL_T, BETWEEN, "=名单!$F$1", "=名单!$F$2"), values: [0, 3, 5, 7, -1, s("abc"), null] },
  { id: "limit-one-blank-kept", ...typed(DECIMAL_T, BETWEEN, "=名单!$F$1", "=名单!$F$2"), blank: false, values: [0, 3, 5, 7, -1, null] },
  { id: "limits-turned", ...typed(WHOLE_T, BETWEEN, "=名单!$F$9", "=名单!$F$1"), values: [4, 5, 7, 10, 11, null] },
  { id: "limits-turned-outside", ...typed(WHOLE_T, OUTSIDE, "=名单!$F$9", "=名单!$F$1"), values: [4, 5, 7, 10, 11, null] },
  // ---------- dates and times ----------
  { id: "date-between", ...typed(DATE_T, BETWEEN, "46023", "46387"), values: DATES },
  { id: "date-other", ...typed(DATE_T, OTHER, "46023"), values: DATES },
  { id: "date-from", ...typed(DATE_T, FROM, "46023"), values: DATES },
  { id: "date-below", ...typed(DATE_T, BELOW, "46023"), values: DATES },
  { id: "time-between", ...typed(TIME_T, BETWEEN, "0.375", "0.75"), values: TIMES },
  { id: "time-from", ...typed(TIME_T, FROM, "0.375"), values: TIMES },
  { id: "time-other", ...typed(TIME_T, OTHER, "0.5"), values: TIMES },
  // ---------- lengths ----------
  { id: "length-between", ...typed(LENGTH_T, BETWEEN, "2", "4"), values: LENGTHS },
  { id: "length-upto", ...typed(LENGTH_T, UPTO, "5"), values: LENGTHS },
  { id: "length-from", ...typed(LENGTH_T, FROM, "1"), values: LENGTHS },
  { id: "length-not-blank", ...typed(LENGTH_T, UPTO, "5"), blank: false, values: [s("a"), s(""), null] },
  // (each value beside its own limit in the row below: how many characters a number is)
  { id: "length-of", ...typed(LENGTH_T, EQUAL, "=B$ROW+1"), values: [0.333333333333333, 0.1 + 0.2, 1 / 3, 1e15, 123456789012, 1e20, 1.5e-7, -0.5, 1234.5, 0.0001, 46023.5], below: [17, 3, 17, 16, 12, 5, 7, 4, 6, 6, 7] },
  // ---------- formulas, styles, quiet ones ----------
  { id: "custom", type: CUSTOM_T, f1: "=LEN(B$ROW)>2", values: [s("abc"), s("a")] },
  { id: "list-indirect", ...LIST, f1: '=INDIRECT("名单!A1:A3")', values: [s("华东"), s("别处")] },
  { id: "list-offset", ...LIST, f1: "=OFFSET(名单!$A$1,0,0,2,1)", values: [s("华东"), s("别处")] },
  { id: "limit-worked-out", ...typed(WHOLE_T, UPTO, "=名单!$F$1+1"), values: [6, 7] },
  { id: "warning", ...LIST, f1: "是,否", style: 2, title: "请确认", error: "一般只填是或否", promptTitle: "填写说明", prompt: "是 或 否", values: [s("是"), s("别的")] },
  { id: "information", ...typed(WHOLE_T, BETWEEN, "1", "100"), style: 3, values: [5, 500] },
  { id: "quiet", ...LIST, f1: "是,否", quiet: true, values: [s("是"), s("别的")] },
  { id: "quiet-hint", ...LIST, f1: "是,否", hidden: true, noPrompt: true, promptTitle: "不显示", prompt: "这句不该出现", values: [s("是"), s("别的")] },
];

/** The rows of sheet 规则: each rule's, and the row of its limits where it has one: { rule, row (from 1), values, limits }. */
export function rowsOf() {
  const out = [];
  let at = 1;
  for (const rule of RULES) {
    out.push({ rule, row: at });
    at += rule.below ? 2 : 1;
  }
  return out;
}
const specified = () => rowsOf().map(({ rule, row: at }) => ({ blank: true, style: 1, quiet: false, ...rule, row: at, f1: rule.f1.replace("$ROW+1", String(at + 1)).replace("$ROW", String(at)), ...(rule.f2 ? { f2: rule.f2 } : {}) }));

/** The workbook of rules no dialog of Excel's makes. The cells its rules are asked of: WRITTEN_CELLS. */
export function writtenBook() {
  const dv = (attributes, f1 = "", f2 = "") => `<dataValidation ${attributes}>${f1 ? `<formula1>${f1}</formula1>` : ""}${f2 ? `<formula2>${f2}</formula2>` : ""}</dataValidation>`;
  const rules = [
    dv('type="whole" showErrorMessage="1" sqref="A1:A3"', "1", "100"), // no operator: between; no allowBlank
    dv('type="list" sqref="B1:B2"', '"是,否"'), // no showErrorMessage
    dv('sqref="C1" showInputMessage="1" promptTitle="只有提示" prompt="说明"'), // no type
    // several areas, a limit that moves with the cell: written as the first area's first cell has it, or the top left one of all?
    dv('type="whole" operator="lessThanOrEqual" allowBlank="1" showErrorMessage="1" sqref="E5:E6 D2:D3"', "S5"),
    dv('type="whole" operator="lessThanOrEqual" allowBlank="1" showErrorMessage="1" sqref="F9:F10"', "XFD1048576"), // round the edge
    // two rules on one cell
    dv('type="whole" showErrorMessage="1" sqref="H1:H2"', "1", "10"),
    dv('type="whole" showErrorMessage="1" sqref="H2:H3"', "50", "60"),
    dv('type="list" allowBlank="1" showErrorMessage="1" sqref="J1:J3"', '"a, b ,c"'),
    dv('type="list" allowBlank="1" showErrorMessage="1" sqref="K1:K3"', "$G$5:$G$6"),
    dv('type="decimal" operator="equal" allowBlank="1" showErrorMessage="1" sqref="L1:L2"', "5%"),
    dv('type="decimal" operator="lessThan" allowBlank="1" showErrorMessage="1" sqref="M1:M2"', '"5"'),
    dv('type="decimal" allowBlank="1" showErrorMessage="1" sqref="N1:N2"', "-(1+1)", "2*3"),
    dv('type="list" allowBlank="1" showErrorMessage="1" sqref="O1:O2"', "#REF!"),
    dv('type="whole" allowBlank="1" showErrorMessage="1" operator="greaterThan" sqref="P1:P2"', "没有的名字"),
    dv('type="list" showDropDown="1" allowBlank="1" showErrorMessage="1" sqref="Q1:Q3"', "R$2:R$4"), // a list that moves with the cell's column
  ];
  const cells = {
    1: [num("A1", 5), inl("B1", "别的"), num("H1", 5), inl("J1", "b"), num("K1", 100), num("L1", 0.05), num("M1", 4), num("N1", 0), inl("O1", "a"), num("P1", 1), num("Q1", 1), num("XFD1", 5)],
    2: [num("A2", 101), num("D2", 50), num("H2", 5), inl("J2", " b "), num("K2", 7), num("L2", 5), num("M2", 6), num("N2", 7), inl("O2", "b"), num("P2", 2), num("Q2", 2), num("R2", 1)],
    3: [num("D3", 50), num("H3", 5), inl("J3", "a"), inl("K3", "甲"), inl("Q3", "a"), num("R3", 1)],
    5: [num("E5", 50), num("G5", 100), num("S5", 100)],
    6: [num("E6", 50), fx("G6", '"甲"', "甲", { type: "str" }), num("S6", 100)],
    8: [num("T8", 1)],
    9: [num("F9", 1), num("T9", 1)],
    10: [num("F10", 1)],
  };
  const order = (cell) => [...cell.replace(/^<c r="([A-Z]+).*/, "$1")].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
  const rows = Object.entries(cells).map(([at, list]) => row(Number(at), [...list].sort((a, b) => order(a) - order(b)))).join("");
  return zipBuffer(book({ sheets: [{ name: "写的", xml: ws(rows, { tail: `<dataValidations count="${rules.length}">${rules.join("")}</dataValidations>` }) }] }));
}
export const WRITTEN_CELLS = ["A1", "A2", "A3", "B1", "C1", "D2", "D3", "E5", "E6", "F9", "F10", "H1", "H2", "H3", "J1", "J2", "J3", "K1", "K2", "K3", "L1", "L2", "M1", "M2", "N1", "N2", "O1", "O2", "P1", "P2", "Q1", "Q2", "Q3"];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , flag, spec, written] = process.argv;
  if (flag !== "--write" || !spec || !written) throw new Error("usage: node rules.mjs --write <spec.json> <written.xlsx>");
  fs.writeFileSync(spec, JSON.stringify({ data: DATA, later: LATER, names: NAMES, rules: specified(), writtenCells: WRITTEN_CELLS }));
  fs.writeFileSync(written, writtenBook());
}
