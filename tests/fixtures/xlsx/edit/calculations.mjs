// Usage: node tests/fixtures/xlsx/edit/calculations.mjs --write <folder> [--seed 1] [--formulas 2500] [--books 6] [--changes 6]
//        node tests/fixtures/xlsx/edit/calculations.mjs --check <folder>      (Gallery's calculator held to what Excel made of them)
//        node tests/fixtures/xlsx/edit/calculations.mjs --answers <folder> --excel <its version>      (answers/calculations.json)
//
// Formulas and workbooks for the calculator (src/formats/xlsx/formula/), given to Excel by make-calculations.ps1, which runs all three:
//   asked     lists of cases written here (ASKED), each beside a few cells of its own
//   random    formulas made at random over a sheet of numbers, texts, dates and errors (S) and a list to look up in (T)
//   books     random workbooks whose formulas read one another, and changes to them: Excel calculates the workbook as it is and as it is
//             after each change. What Gallery says after the change must be Excel's, and whatever it does not say it must own up to
//   copies    formulas copied by Excel from one cell to others: how their addresses read there
//   spills    arrays that spill, typed into Excel (spills.xlsx, cleaned of names: it writes what no other program does of them), and
//             changes that make them grow, shrink and run into something (answers/spills.json)
// The seed kept in git is 1. Another one asks Excel something new: --write, the script with -Only, --check.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addressOf, lettersOf } from "../../../../src/formats/xlsx/index.mjs";
import { book, esc, ws } from "../book.mjs";
import { zipBuffer } from "../zipwrite.mjs";
import { checkBook, checkCases, valuesOf } from "./calculator.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const at = (row, col) => `${lettersOf(col)}${row + 1}`;

// ---------- a workbook of { sheet: { address: value } } ----------
// A value: a number, a text, a boolean, { error }, or a formula { f, v (its result, if it has one) }, one of a shared formula
// { shared (its number), ref and f (its first cell's), v }.
const resultOf = (value) => {
  if (value === undefined || value === null) return ["", ""];
  if (typeof value === "number") return ["", `<v>${value}</v>`];
  if (typeof value === "boolean") return [' t="b"', `<v>${value ? 1 : 0}</v>`];
  if (typeof value === "string") return [' t="str"', `<v xml:space="preserve">${esc(value)}</v>`];
  return [' t="e"', `<v>${value.error}</v>`];
};
function cellXml(ref, value) {
  if (typeof value === "string") return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
  const isFormula = typeof value === "object" && (value.f !== undefined || value.shared !== undefined);
  const [type, result] = resultOf(isFormula ? value.v : value);
  if (!isFormula) return `<c r="${ref}"${type}>${result}</c>`;
  const shared = value.shared === undefined ? "" : ` t="shared"${value.ref ? ` ref="${value.ref}"` : ""} si="${value.shared}"`;
  return `<c r="${ref}"${type}><f${shared}>${esc(value.f ?? "")}</f>${result}</c>`;
}
// What more a workbook has: { rows: { sheet: { a row's number: its attributes } }, tails: { sheet: what follows its cells }, names: its defined names }.
export function workbookOf(sheets, { rows: said = {}, tails = {}, names = "" } = {}) {
  const made = Object.entries(sheets).map(([name, cells]) => {
    const rows = new Map();
    for (const [ref, value] of Object.entries(cells)) {
      if (value === null) continue;
      const place = addressOf(ref);
      if (!rows.has(place.row)) rows.set(place.row, []);
      rows.get(place.row).push([place.col, cellXml(ref, value)]);
    }
    const lines = [...rows].sort((a, b) => a[0] - b[0]).map(([row, cells]) => `<row r="${row + 1}"${said[name]?.[row + 1] ?? ""}>${cells.sort((a, b) => a[0] - b[0]).map((each) => each[1]).join("")}</row>`);
    return { name, xml: ws(lines.join(""), { tail: tails[name] ?? "" }) };
  });
  return zipBuffer(book({ sheets: made, bookExtra: names }));
}

// ---------- the cases asked ----------
const each = (list, make) => list.flatMap(make);
const quoted = (text) => `"${text.replace(/"/g, '""')}"`;
const NA = { error: "#N/A" };
const DIV = { error: "#DIV/0!" };
const LETTERS = "abcdefghij";
const WORDS = ["abc", "ab", "abcabc", "xabcx", "a*c", "a?c", "", "华东（一）", "华东", "（华东）", "ABC", "a~c", "a c", "10", "210", "产品10", "TRUE", "é", "AB-1", "ab.c", "a+c", "(abc)", "[ab]", "a\\c", "a^c", "x".repeat(300)];
const PATTERNS = ["*", "?", "??", "a*", "*c", "*b*", "a?c", "a~*c", "a~?c", "~~", "a~~c", "a~c", "?*", "*1*", "1?", "*10", "*华*", "*（*", "华东?一?", "（*）", "*E*", "a.c", "ab.?", "[*]", "(*)", "a\\*", "a+*", "a^*", "*-*", "* *", "x*", "**", "a**c", "~*", "*~**", "TRUE*", "*rue", "é*", "e*", "A*C"];
const DAYS = [0, 0.5, 1, 1.9, 2, 28, 31, 32, 58, 59, 60, 60.5, 61, 62, 92, 366, 367, 1462, 2958465, 2958465.9, 2958466, -0.1, -1];

export const ASKED = [
  {
    cells: { D1: 1, D2: 2, D3: 3, E1: "a", E2: "b", E3: "c", F1: "5", F2: true, H1: NA, H2: DIV },
    cases: [
      // which error, when there is more than one thing wrong
      ...each(["0", "-1", "5", "H1", "H2"], (index) => [`VLOOKUP(9,D1:E3,${index},FALSE)`, `VLOOKUP(1,D1:E3,${index},FALSE)`, `VLOOKUP(0,D1:E3,${index})`, `HLOOKUP(9,D1:E3,${index},FALSE)`]),
      ...each(["H1:H2,NA()", "H2,NA()", "NA(),H2", "H1,H2", "H2,H1", 'H2,E1&""', "H2,H1+1", "H2+1,H1+1"], (list) => ["SUM", "MAX", "AND", "MEDIAN", "PRODUCT", "_xlfn.CONCAT", "CONCATENATE"].map((name) => `${name}(${list})`)),
      '_xlfn.TEXTJOIN(",",TRUE,H2,NA())', "_xlfn.TEXTJOIN(H1,TRUE,NA(),1/0)", "IF(H1,NA())", "H1+H2", "H2+H1", "COUNTIFS(D1:D2,1,E1:E3,1)",
      // texts where a yes or no is meant
      ...each(['""', '"TRUE"', '"true"', '" TRUE"', '"1"', '"x"', '"trueish"'], (text) => [`AND(${text},TRUE)`, `AND(${text},FALSE)`, `OR(${text},FALSE)`, `OR(${text})`, `NOT(${text})`, `IF(${text},1,2)`]),
      "AND(E1,E2)", "AND(,TRUE)", "OR(,)", "AND(G1,TRUE)", 'AND("","")', "AND(IFERROR(F3,0),TRUE)", "OR(VLOOKUP(3,D1:F3,3,FALSE),TRUE)",
      // a cell's text or blank through a function: still the cell's, or a value
      ...each(["IF(TRUE,F1)", 'IF(TRUE,F1&"")', "IFERROR(F1,0)", "CHOOSE(1,F1)", "INDEX(F1:F3,1)", "_xlfn.XLOOKUP(1,D1:D3,F1:F3)", "VLOOKUP(1,D1:F3,3,FALSE)", "_xlfn.IFS(TRUE,F1)", "_xlfn.IFNA(F1,0)", "(F1)", "+F1"], (value) => [`SUM(${value})`, `COUNT(${value})`, `COUNTA(${value})`]),
      ...each(["VLOOKUP(3,D1:F3,3,FALSE)", "IFERROR(F3,0)", "INDEX(F1:F3,3)", "IF(TRUE,F3)"], (value) => [`COUNT(${value})`, `COUNTA(${value})`, `AVERAGE(${value},4)`]),
      "SUM(F2,1)", "SUM(IF(TRUE,F2),1)", "SUM(IFERROR(F2,0),1)",
      // counts and places that are no whole numbers, or past the text
      ...each(["-0.5", "0.5", "1.9", "40000", "-1"], (n) => [`LEFT("abc",${n})`, `RIGHT("abc",${n})`, `MID("abc",1,${n})`, `MID("abc",${n},2)`, `REPLACE("abc",1,${n},"x")`, `REPLACE("abc",${n},1,"x")`, `REPT("abc",${n})`, `INDEX(D1:D3,${n})`, `DATE(2020,1,${n})`, `DATE(2020,${n},1)`, `EDATE(45000,${n})`, `ROUND(1234.567,${n})`, `TRUNC(1234.567,${n})`, `CHOOSE(${n},1,2)`, `WEEKDAY(45000,${n})`, `FIND("a","aa",${n})`, `SUBSTITUTE("aa","a","b",${n})`, `LARGE(D1:D3,${n})`, `SMALL(D1:D3,${n})`]),
      ...each(["PRODUCT(2,)", "MIN(,5)", "MAX(,-5)", "AVERAGE(,4)", "MEDIAN(,4)", "COUNT(,4)", "COUNTA(,4)", "PRODUCT(E1:E3)", "MIN(E1:E3)", "LARGE(D1:D3,2.9)", "SMALL(D1:D3,2.9)", "LARGE(D1:D3,3.5)"], (f) => [f]),
      // products of ranges of one cell, of a blank, of other sizes
      ...["D1:D1,D2:D2", "D1,D2", "D1:D1,G2:G2", "E1:E1,D2:D2", "G1:G1", "F2:F2", "D1:D3,D1:D3,F1:F3", "2,3", "D1:D3*2", "D1:D2,E1:E3", "D1:D2,H1:H3"].map((list) => `SUMPRODUCT(${list})`),
      ...['E1&"-",TRUE,E1:E3', '",",FALSE,G1:G3', '",",FALSE,G1', '",",TRUE,F1:F2,1.50', ",TRUE,E1:E3", '",",E1,E1:E3', '",","",E1:E3', '",",G1,E1:E3', '"-",,"a",,"b"'].map((list) => `_xlfn.TEXTJOIN(${list})`),
      ...["5.", ".5", "+5", "- 5", "(5)", "5-", "1,234.5", "12,34", "1e3", "A5", "第3", "USD5", "%5", "May5", "5a", "5 pm", "0x1F", "#5", "２", "Q3", "e5", "r2c2", "元5", ""].flatMap((text) => [`${quoted(text)}+0`, `VALUE(${quoted(text)})`]),
      "VALUE(TRUE)", "VALUE(G1)", "-F2", "TRUE+TRUE", "F1*2", "G1*2", 'G1&"x"', "ROUND(-2.5,0)", "INT(-2.5)", "MOD(-7,3)", "MOD(7,-3)", "EDATE(45000,TRUE)", "DATE(10000,1,1)", "DATE(-1,1,1)", "DATE(1899,1,1)", "DATE(126,1,1)", "DATE(1900,2,29)", "DATE(1900,2,30)",
      "0.1^(-400)", "POWER(-1E-200,-3)", "2^-3", "(1/3)^4", "(1/3)^-4", "2^0.5", "8^(1/3)", "SQRT(2)^2", "1-0.9-0.1", "(1-0.9-0.1)*1", "SUM(1,-0.9,-0.1)", "0.1+0.2=0.3",
    ],
  },
  {
    cells: { ...Object.fromEntries(WORDS.flatMap((word, i) => [[`D${i + 1}`, word], [`E${i + 1}`, i + 1]])), D27: 10, E27: 27, D28: 210, D29: true, D31: NA, E31: 31 },
    cases: [
      ...each(DAYS, (day) => ["YEAR(X)", "MONTH(X)", "DAY(X)", "WEEKDAY(X)", "WEEKDAY(X,2)", "WEEKDAY(X,3)", "WEEKDAY(X,14)", "_xlfn.DAYS(X,5)", "_xlfn.DAYS(45000,X)"].map((f) => f.replace("X", String(day)))),
      ...each(PATTERNS.map(quoted), (p) => [`COUNTIF(D1:D32,${p})`, `COUNTIF(D1:D32,"<>"&${p})`, `COUNTIF(D1:D25,"="&${p})`, `SUMIF(D1:D32,${p},E1:E32)`, `MATCH(${p},D1:D25,0)`, `VLOOKUP(${p},D1:E32,2,FALSE)`, `_xlfn.XLOOKUP(${p},D1:D32,E1:E32)`, `D1=${p}`]),
      'COUNTIF(D26,"x*")', 'MATCH("x*",D26:D26,0)', 'COUNTIFS(D1:D32,"a*",E1:E32,">2")',
    ],
  },
  {
    cells: { D1: LETTERS.repeat(30), D2: " 12 ", D3: "0123456789".repeat(100), E1: "  two  words ", E2: "x", F1: "a\nb", F2: "a\n b", F3: "x\na", F4: "ab", F5: "（a）", F6: "(a)", F7: "a－b", F8: "ａｂ", F9: "a—b", G1: 0.00062773057195718, G2: 0.00012345678901234567, G3: 1234567.89012345678, G4: 99999999999.99999, G5: 0.0001, G6: 0.1 + 0.2, G7: 999999999999999, G8: 0.00001, G9: 1e15 },
    cases: [
      ...["LEN(REPLACE(D2,3,4,D1))", "LEN(REPLACE(D2,3,2,D1))", "RIGHT(REPLACE(D2,3,4,D1&E1),8)", "RIGHT(REPLACE(D2,3,2,D1&E1),8)", "LEN(REPLACE(D2,3,4,LEFT(D1,200)))", 'LEN(SUBSTITUTE(D3,"0",D1))', "LEN(D3&D3&D3)", 'LEN(REPT("a",32767))', 'REPT("a",32768)'],
      ...each(["a*b", "a?b", "*b", "a*", "a\nb", "(a)", "（a）", "a-b", "ab", "(*", "a—b", "*)", "?a?"].map(quoted), (p) => [`COUNTIF(F1:F9,${p})`, `MATCH(${p},F1:F9,0)`, `_xlfn.XLOOKUP(${p},F1:F9,F1:F9)`]),
      ...each([" a \n b ", "a\tb", "\u00a0a\u00a0", "\u3000a", "a  \u00a0 b"].map(quoted), (text) => [`TRIM(${text})`, `LEN(TRIM(${text}))`]),
      ...Array.from({ length: 9 }, (_, i) => `G${i + 1}&""`),
    ],
  },
];

// ---------- formulas at random ----------
export const random = (seed) => {
  let now = (seed * 6151 + 7) % 2147483647;
  return () => (now = (now * 48271) % 2147483647) / 2147483647;
};
const VOCABULARY = ["abc", "ABC", "Abc", "b", "a", "z9", "A5", "x1", "10", "007", " 12 ", "3.5", "50%", "", "a b", "a-b", "产品2", "华东", "华东（一）", "2026-12-27", "TRUE", "é", "1e3", "-4", "苹果", "apple", "Apple", "pear", "~x", "a*", "?", "·", "，", "  two  words ", "May", "1/2", "12:30", "￥5", "$5", "第3季度", "三", "0", "0.10"];
// The columns of sheet S: what stands in each. The others hold anything.
const COLUMN = { number: 3, text: 4, date: 5, small: 6, yes: 7 };
const KIND_OF = { 3: "number", 4: "text", 5: "date", 6: "small", 7: "yes" };
const LAST = 12;
const SHARED = 13; // the column of the shared formulas
const ROWS = 40;

/** What makes formulas of numbers `next()`: formula(above, kind), one that reads only the rows above row `above`; value(col), a cell's. */
export function createMaker(next) {
  const upTo = (n) => Math.floor(next() * n);
  const pick = (list) => list[upTo(list.length)];
  const chance = (p) => next() < p;
  let above = ROWS;
  let deep = 0;
  const nested = (plain, made, share) => () => {
    deep += 1;
    try {
      return deep > 3 || chance(share) ? pick(plain)() : pick(made)();
    } finally {
      deep -= 1;
    }
  };
  const number = () => pick([() => upTo(20) - 5, () => upTo(1000) / 10, () => (upTo(20000) - 10000) / 100, () => 0.1 * upTo(30), () => upTo(100) / 7, () => upTo(1e6) * 1000 + upTo(1000), () => next() * 10 ** (upTo(12) - 5), () => 0, () => 1, () => -upTo(9)])();
  const cell = (kind) => `${pick(["", "", "$"])}${lettersOf(COLUMN[kind] ?? pick([3, 4, 6, 7, 8, 9, 10, 11, 12]))}${pick(["", "$"])}${upTo(above) + 1}`;
  const range = (kind, rows = 1 + upTo(12)) => {
    const high = Math.min(rows, above);
    const col = COLUMN[kind] ?? 9 + upTo(3);
    const row = upTo(above - high + 1);
    return `${at(row, col)}:${at(row + high - 1, kind === "any" ? Math.min(LAST, col + upTo(3)) : col)}`;
  };
  const literal = () => pick([() => String(upTo(20)), () => String(upTo(1000) / 10), () => String(upTo(100) / 100), () => "0", () => "1"])();
  const NUMBERS = [];
  const TEXTS = [];
  const YESNO = [];
  const N = nested([() => cell("number"), () => cell("number"), literal, () => cell("small"), () => cell(chance(0.15) ? "any" : "number")], NUMBERS, 0.45);
  const S = nested([() => cell("text"), () => cell("text"), () => quoted(pick(VOCABULARY)), () => cell(chance(0.3) ? "any" : "text"), () => cell("small")], TEXTS, 0.5);
  const B = nested([() => cell("yes"), () => `${N()}${pick(["=", "<>", "<", ">", "<=", ">="])}${N()}`, () => (chance(0.2) ? cell("any") : "TRUE")], YESNO, 0.3);
  const any = () => pick([N, S, B, () => cell("any")])();
  const whole = (from = 0, to = 6) => pick([() => String(from + upTo(to - from + 1)), () => String(from + upTo(to - from + 1)), () => cell("small"), () => (chance(0.1) ? N() : "1")])();
  const date = () => pick([() => cell("date"), () => cell("date"), () => `DATE(${2000 + upTo(40)},${upTo(16) - 1},${upTo(40) - 3})`, () => `EDATE(${cell("date")},${upTo(30) - 15})`])();
  const criterion = () => pick([
    () => cell("small"), () => cell("text"), () => `"${pick([">", "<", ">=", "<=", "=", "<>", ""])}${pick([upTo(15), upTo(100) / 10, "a", "abc", "东", "", "50%", "0", "a*", "*b", "?"])}"`, () => `"${pick([">", "<", "<>"])}"&${cell("small")}`,
    () => String(upTo(15)), () => quoted(pick(VOCABULARY)), () => cell("any"), () => pick(["TRUE", "FALSE"]),
  ])();
  const some = (make, least, most) => Array.from({ length: least + upTo(most - least + 1) }, make).join(",");
  const several = () => some(() => pick([() => range("number"), () => range("any"), N, N, () => range("small"), () => (chance(0.2) ? S() : N()), () => range("number")])(), 1, 3);
  const high = () => 3 + upTo(30);

  NUMBERS.push(
    () => `${N()}${pick(["+", "-", "*", "/", "+", "-"])}${N()}`, () => `(${N()}${pick(["+", "-", "*", "/"])}${N()})`, () => `-${N()}`, () => `${N()}%`, () => `${N()}^${pick(["2", "3", "0.5", "-1", "0", N()])}`,
    ...["SUM", "AVERAGE", "MIN", "MAX", "PRODUCT", "MEDIAN", "COUNT", "COUNTA"].map((name) => () => `${name}(${several()})`),
    () => `COUNTBLANK(${range(pick(["any", "text", "number"]))})`,
    () => `${pick(["LARGE", "SMALL"])}(${range(pick(["number", "any"]))},${whole(1, 5)})`,
    () => ((h) => `SUMPRODUCT(${range("number", h)},${range("number", h)})`)(1 + upTo(12)),
    () => ((h) => `SUMPRODUCT((${range("small", h)}${pick([">", "=", "<"])}${upTo(12)})*${range("number", h)})`)(2 + upTo(9)),
    () => ((h) => `SUMPRODUCT(--(${range("text", h)}=${S()}),${range("any", h)})`)(2 + upTo(9)),
    () => ((h) => `${pick(["SUMIF", "AVERAGEIF"])}(${range(pick(["small", "text", "any", "number", "yes"]), h)},${criterion()}${chance(0.7) ? `,${range(pick(["number", "any", "small"]), chance(0.8) ? h : 1 + upTo(5))}` : ""})`)(high()),
    () => ((h) => `${pick(["SUMIFS", "AVERAGEIFS"])}(${range(pick(["number", "any"]), h)},${range("small", h)},${criterion()},${range(pick(["text", "any", "yes"]), h)},${criterion()})`)(high()),
    () => `COUNTIF(${range(pick(["small", "text", "any", "number", "yes"]), high())},${criterion()})`,
    () => ((h) => `COUNTIFS(${range(pick(["small", "any"]), h)},${criterion()},${range(pick(["text", "any"]), h)},${criterion()})`)(high()),
    () => `IF(${B()},${N()},${N()})`, () => `IF(${B()},${N()})`, () => `_xlfn.IFS(${B()},${N()},${B()},${N()},TRUE,${N()})`, () => `IFERROR(${N()},${N()})`, () => `_xlfn.IFNA(${N()},${N()})`, () => `CHOOSE(${whole(1, 3)},${N()},${N()},${N()})`,
    () => `VLOOKUP(${pick([() => cell("small"), () => String(upTo(120)), N])()},T!$A$1:$F$40,${whole(1, 6)}${pick(["", ",FALSE", ",0", ",TRUE", ",1", ","])})`,
    () => `VLOOKUP(${pick([() => `"k${upTo(50)}"`, S])()},T!B:F,${whole(1, 5)}${pick(["", ",FALSE", ",0"])})`,
    () => `HLOOKUP(${pick(["T!A1", "T!C1", "T!D1", N()])},T!$A$1:$F$40,${whole(1, 6)},FALSE)`,
    () => `_xlfn.XLOOKUP(${pick([() => String(upTo(120)), () => `"k${10 + upTo(40)}"`, () => cell("small"), S])()},T!${pick(["A1:A40,T!C1:C40", "B1:B40,T!D1:D40", "D:D,T!E:E"])}${pick(["", `,${any()}`])})`,
    () => `INDEX(${pick(["T!A1:F40", range("any"), "T!C1:C40", "T!A2:F2"])},${whole(0, 8)}${pick(["", `,${whole(0, 5)}`])})`,
    () => `MATCH(${pick([() => String(upTo(120)), S, () => cell("small"), N])()},${pick(["T!A1:A40", "T!F1:F40", "T!D1:D40", "T!B:B", range("text", 20), range("small", 20), range("any", 9)])}${pick(["", ",0", ",0", ",1", ",-1"])})`,
    ...["ROUND", "ROUNDUP", "ROUNDDOWN"].map((name) => () => `${name}(${N()},${pick(["0", "1", "2", "-1", "-2", whole(-2, 4)])})`),
    () => `INT(${N()})`, () => `TRUNC(${N()}${pick(["", ",1", ",-1"])})`, () => `ABS(${N()})`, () => `MOD(${N()},${N()})`, () => `SQRT(${N()})`, () => `POWER(${N()},${pick(["2", "0.5", "3", N()])})`, () => `SIGN(${N()})`,
    () => `LEN(${S()})`, () => `FIND(${S()},${S()}${pick(["", ",1", ",2", `,${whole(0, 4)}`])})`, () => `VALUE(${S()})`,
    () => `ROW(${pick(["", cell("any"), range("any")])})`, () => `COLUMN(${pick(["", cell("any")])})`, () => `ROWS(${range("any")})`, () => `COLUMNS(${range("any")})`,
    date, () => `${pick(["YEAR", "MONTH", "DAY"])}(${pick([date, date, date, N])()})`, () => `WEEKDAY(${date()}${pick(["", ",2", ",3", ",1", ",11", ",16", `,${whole(0, 5)}`])})`, () => `EOMONTH(${date()},${whole(-3, 14)})`, () => `_xlfn.DAYS(${date()},${date()})`, () => `${date()}-${date()}`,
  );
  TEXTS.push(
    () => `${S()}&${any()}`, () => `${S()}&${N()}`, () => `LEFT(${S()}${pick(["", `,${whole(0, 4)}`])})`, () => `RIGHT(${S()}${pick(["", `,${whole(0, 4)}`])})`, () => `MID(${S()},${whole(0, 4)},${whole(0, 5)})`,
    () => `TRIM(${S()})`, () => `UPPER(${S()})`, () => `LOWER(${S()})`, () => `CONCATENATE(${some(any, 1, 3)})`, () => `_xlfn.CONCAT(${pick([range("any", 4), S()])},${any()})`,
    () => `_xlfn.TEXTJOIN(${pick(['","', '"-"', S()])},${pick(["TRUE", "FALSE", "1", B()])},${pick([range("any", 5), range("text", 5), S()])},${any()})`,
    () => `SUBSTITUTE(${S()},${pick(['"a"', '"b"', S()])},${pick(['"zz"', S()])}${pick(["", ",1", ",2"])})`, () => `REPLACE(${S()},${whole(0, 4)},${whole(0, 4)},${S()})`, () => `REPT(${S()},${whole(0, 4)})`,
    () => `IF(${B()},${S()},${S()})`, () => `IFERROR(${S()},${S()})`, () => `VLOOKUP("k${10 + upTo(29)}",T!B1:D40,3,FALSE)`, () => `INDEX(${range("text", 8)},${whole(1, 9)})`, () => `SUBSTITUTE("aaaa","aa","b",${1 + upTo(3)})`,
  );
  YESNO.push(
    () => `AND(${some(() => pick([B, B, () => range("yes"), () => range("any", 3)])(), 1, 3)})`, () => `OR(${some(() => pick([B, B, () => range("yes"), () => range("any", 3), S])(), 1, 3)})`, () => `NOT(${B()})`,
    () => `${any()}${pick(["=", "<>", "<", ">", "<=", ">="])}${any()}`, () => `${S()}${pick(["=", "<>", "<", ">"])}${S()}`,
    ...["ISBLANK", "ISNUMBER", "ISTEXT", "ISERROR", "ISNA", "ISERR", "ISLOGICAL"].map((name) => () => `${name}(${any()})`), () => `EXACT(${S()},${S()})`, () => `ISNUMBER(FIND(${S()},${S()}))`,
  );
  const OF = { number: () => pick(NUMBERS)(), text: () => pick(TEXTS)(), date, small: () => `MOD(INT(${N()}),9)`, yes: () => pick(YESNO)(), any: () => pick([...NUMBERS, ...NUMBERS, ...TEXTS, ...YESNO])() };
  const VALUE = { number: () => (chance(0.08) ? null : number()), text: () => (chance(0.1) ? null : pick(VOCABULARY)), date: () => 44000 + upTo(3000) + (chance(0.1) ? next() : 0), small: () => upTo(12), yes: () => chance(0.5) };
  const loose = () => pick([number, number, () => pick(VOCABULARY), () => chance(0.5), () => null, () => (chance(0.2) ? pick([NA, DIV, { error: "#VALUE!" }]) : number())])();
  return {
    upTo,
    pick,
    chance,
    number,
    value: (col) => (VALUE[KIND_OF[col]] ?? loose)(),
    formula(row, kind = "any") {
      above = row;
      deep = 0;
      let made = OF[kind]();
      while (made.length > 700) made = OF[kind]();
      return made;
    },
  };
}

// The sheets of a workbook: values alone (`from` ROWS), or from row `from` on formulas among them, each of cells above it.
function sheetsOf(maker, from) {
  const S = {};
  const T = {};
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 3; col <= LAST; col += 1) {
      const value = row >= from && maker.chance(0.5) ? { f: maker.formula(row, KIND_OF[col]) } : maker.value(col);
      if (value !== null) S[at(row, col)] = value;
    }
    T[at(row, 0)] = row * 3 + (row > 20 ? 5 : 0);
    T[at(row, 1)] = `k${String(row).padStart(2, "0")}`;
    T[at(row, 2)] = row > 0 && from < ROWS && maker.chance(0.2) ? { f: `S!${at(maker.upTo(10), 3)}*2` } : maker.number();
    T[at(row, 3)] = maker.pick(["东", "西", "North", "south", "a", "A"]);
    T[at(row, 4)] = maker.upTo(50);
    T[at(row, 5)] = 100 - 2 * row;
  }
  return { S, T };
}
/** A workbook at random, `sheets`, and `changes` changes to it: { sheets, changes: [{ "S!D3": value or { f } or null }] }. */
export function randomBook(maker, changes) {
  const sheets = sheetsOf(maker, 10);
  for (let row = 12, shared = 0; row < 36; row += 8, shared += 1) {
    let f = maker.formula(row);
    while (f.includes("T!")) f = maker.formula(row); // Excel opens no workbook whose shared formula reads another sheet
    for (let down = 0; down < 6; down += 1) sheets.S[at(row + down, SHARED)] = down ? { shared } : { shared, ref: `${at(row, SHARED)}:${at(row + 5, SHARED)}`, f };
  }
  return {
    sheets,
    changes: Array.from({ length: changes }, () => {
      const changed = new Map();
      for (let left = 1 + maker.upTo(3); left > 0; left -= 1) {
        const sheet = maker.chance(0.12) ? "T" : "S";
        const row = maker.upTo(maker.chance(0.7) ? 12 : ROWS);
        const col = sheet === "T" ? maker.pick([0, 1, 2, 4]) : 3 + maker.upTo(10);
        if (sheet === "S" && row >= 10 && maker.chance(0.5)) changed.set(`${sheet}!${at(row, col)}`, { f: maker.formula(row, KIND_OF[col]) });
        else changed.set(`${sheet}!${at(row, col)}`, sheet === "S" ? (maker.chance(0.15) ? null : maker.value(col)) : col === 1 ? `k${maker.upTo(60)}` : maker.upTo(120));
      }
      return Object.fromEntries(changed);
    }),
  };
}
/** `sheets` with a change made in them. */
export const changedSheets = (sheets, changed) => {
  const out = Object.fromEntries(Object.entries(sheets).map(([name, cells]) => [name, { ...cells }]));
  for (const [place, value] of Object.entries(changed)) {
    const [sheet, ref] = place.split("!");
    if (value === null) delete out[sheet][ref];
    else out[sheet][ref] = value;
  }
  return out;
};

// ---------- copies ----------
const COPIED_FROM = "E20";
const COPIED = [
  "A1", "$A$1", "A$1+$A1", "SUM(A1:B2)", "SUM(A$1:A1)", "SUM($A1:B$3)", "SUM(A:A)", "SUM($A:C)", "SUM(1:1)", "SUM(1:$3)", "T!A1", "'a b'!$A1+'a b'!A$1", "SUM(T!A1:B2)", '"A1"&A1', 'IF(A1="B2",B2,SUM({1,2}))', "-A1%", "A1 + B1", "SUM( A1 , B1 )",
  "LOG10(A1)", "XFD1048576", "A1048576", "XFC1", "SUM(A1:INDEX(B1:B9,3))", "SUM((A1,B1))", "A1:A1", "SUM(T!$A:$B)", "SUM(A1:A3 A2:C2)", "SUM(E1:E19)", "SUM(E$1:E19)", "Rate*A1", "SUM(T!$C$3:C3)", "A1:A3", "TRUE+A1", "SUM(D20,F20)", "1E3+E3", "SUM(A19:E19)-SUM($A19:$D$19)",
];
const COPIED_TO = ["A1", "D19", "F21", "E1", "A20", "XFD20", "E1048576", "XFD1048576", "J400"];
const copiesSheet = (down) => ({ [at(19, 4)]: { f: COPIED[down] } });

// ---------- arrays that spill ----------
// G2 and P2 cannot spill as they stand (#SPILL!); T3 may grow into V1's array, which stands. Null: cleared.
export const SPILLS = {
  cells: {
    A1: 1, A2: 2, A3: 3, A4: 4, A5: 5, A6: 6, B1: 3, D1: "=SEQUENCE(B1)", D8: "x", E1: "=SUM(D1:D20)", E2: "=D5", E3: '=D8&"!"', E4: "=J1*A1", E5: "=SUM(J1:J3,A1)", E6: "=SUM(J1:J4,A1)",
    G4: "stop", G2: "=A2:A4+0", H1: "=G2", H2: "=COUNTA(G2:G9)", H3: "=G3", J1: 7, J2: 8, J3: 9, K1: "=SUM(D1#)", L1: "=A1:A2*2", M1: "=TRANSPOSE(A5:A6)", N3: "=N1+M1",
    P2: "=SEQUENCE(1,A6)", S2: '=A1&"block"', R9: "=R2", V1: "=SEQUENCE(4)+100", T3: "=SEQUENCE(1,B1-1)", X1: "=V3+1", X2: "=SUM(V1:V4)", X3: "=T3+U3",
  },
  changes: [["B1", 5], ["B1", 10], ["B1", 1], ["B1", 2], ["G4", null], ["A2", 50], ["A1", 4], ["S2", null], ["D8", null], ["A6", 2], ["J2", 1], ["J2", null], ["G4", 5]],
};

// ---------- the files Excel is given, and what it made of them ----------
export function specOf({ seed = 1, formulas = 2500, books = 6, changes = 6 } = {}) {
  const next = random(seed);
  const maker = createMaker(next);
  const cases = Array.from({ length: formulas }, () => maker.formula(ROWS));
  return { seed, groups: [...ASKED.map(({ cells, cases: list }) => ({ sheets: { S: cells }, cases: list })), { sheets: sheetsOf(maker, ROWS), cases }], books: Array.from({ length: books }, () => randomBook(maker, changes)) };
}
/** The workbook that asks a group of cases: its sheets with a formula a row in S's column A, `cases` a formula or [formula, its result]. */
export const withCases = ({ sheets, cases }) => ({ ...sheets, S: { ...sheets.S, ...Object.fromEntries(cases.map((f, i) => [`A${i + 1}`, Array.isArray(f) ? { f: f[0], v: f[1] } : { f }])) } });

function write(folder, spec) {
  fs.mkdirSync(path.join(folder, "in"), { recursive: true });
  fs.mkdirSync(path.join(folder, "out"), { recursive: true });
  const files = new Map();
  spec.groups.forEach((group, i) => files.set(`group-${i}.xlsx`, workbookOf(withCases(group))));
  spec.books.forEach(({ sheets, changes }, i) => {
    files.set(`book-${i}.xlsx`, workbookOf(sheets));
    changes.forEach((changed, k) => files.set(`book-${i}-${k}.xlsx`, workbookOf(changedSheets(sheets, changed))));
  });
  COPIED.forEach((_, i) => files.set(`copies-${i}.xlsx`, workbookOf({ S: copiesSheet(i), T: { A1: 1 }, "a b": { A1: 2 } })));
  for (const [name, bytes] of files) fs.writeFileSync(path.join(folder, "in", name), bytes);
  fs.writeFileSync(path.join(folder, "spec.json"), JSON.stringify({ ...spec, copies: { from: COPIED_FROM, to: COPIED_TO }, spills: { cells: Object.entries(SPILLS.cells), changes: SPILLS.changes } }));
  fs.writeFileSync(path.join(folder, "list.txt"), [...files.keys()].join("\r\n"));
  return files.size;
}

/** What Excel saved in `folder`: the cases with their results, the books with theirs and what each change made of them. */
async function answersOf(folder) {
  const spec = JSON.parse(fs.readFileSync(path.join(folder, "spec.json"), "utf8"));
  const values = (name) => valuesOf(fs.readFileSync(path.join(folder, "out", name)));
  const groups = [];
  for (const [i, { sheets, cases }] of spec.groups.entries()) {
    const said = await values(`group-${i}.xlsx`);
    groups.push({ sheets, cases: cases.map((f, k) => [f, said.S[`A${k + 1}`]?.value ?? null]) });
  }
  const books = [];
  for (const [i, { sheets, changes }] of spec.books.entries()) {
    const before = await values(`book-${i}.xlsx`);
    const full = Object.fromEntries(Object.entries(sheets).map(([name, cells]) => [name, Object.fromEntries(Object.entries(cells).map(([ref, value]) => [ref, value?.f !== undefined || value?.shared !== undefined ? { ...value, v: before[name][ref].value } : value]))]));
    const made = [];
    for (const [k, changed] of changes.entries()) {
      const after = await values(`book-${i}-${k}.xlsx`);
      const results = {};
      for (const [name, cells] of Object.entries(changedSheets(full, changed))) {
        for (const [ref, value] of Object.entries(cells)) {
          if (value?.f === undefined && value?.shared === undefined) continue;
          const now = after[name][ref].value;
          if (value.v === undefined || JSON.stringify(now) !== JSON.stringify(value.v)) results[`${name}!${ref}`] = now;
        }
      }
      made.push({ changed, results });
    }
    books.push({ sheets: full, changes: made });
  }
  const copies = [];
  for (const [i, text] of COPIED.entries()) {
    const file = path.join(folder, "out", `copies-${i}.xlsx`);
    if (!fs.existsSync(file)) continue;
    const said = await values(`copies-${i}.xlsx`);
    copies.push([said.S[COPIED_FROM]?.formula ?? text, Object.fromEntries(COPIED_TO.map((ref) => [ref, said.S[ref]?.formula ?? null]))]);
  }
  return { seed: spec.seed, groups, books, copies: { from: COPIED_FROM, list: copies } };
}

/** What Excel made of SPILLS: { changes: [{ changed, results }] } (the results of the cells that held one before). */
async function spillsOf(folder) {
  const read = async (name) => (await valuesOf(fs.readFileSync(path.join(folder, "out", name)))).S;
  const before = await read("spills.xlsx");
  const changes = [];
  for (const [k, [ref, value]] of SPILLS.changes.entries()) {
    const after = await read(`spills-${k}.xlsx`);
    const results = {};
    for (const [at, cell] of Object.entries(before)) {
      const now = after[at]?.value ?? null;
      if (at !== ref && JSON.stringify(now) !== JSON.stringify(cell.value)) results[`S!${at}`] = now;
    }
    changes.push({ changed: { [`S!${ref}`]: value }, results });
  }
  return { changes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const said = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const numberOf = (name, usual) => Number(said(name) ?? usual);
  if (said("--write")) console.log(`${write(said("--write"), specOf({ seed: numberOf("--seed", 1), formulas: numberOf("--formulas", 2500), books: numberOf("--books", 6), changes: numberOf("--changes", 6) }))} workbooks`);
  else if (said("--check")) {
    const { groups, books } = await answersOf(said("--check"));
    let wrong = 0;
    const say = (kind, tally, list) => {
      wrong += list.length;
      console.log(`${kind}: ${JSON.stringify(tally)}`);
      for (const line of list.slice(0, 40)) console.log(`  ${line}`);
    };
    for (const group of groups) {
      const { tally, wrong: list } = await checkCases(workbookOf(withCases(group)));
      say(`${group.cases.length} formulas`, tally, list);
    }
    for (const each of books) {
      const { tally, wrong: list } = await checkBook(workbookOf(each.sheets), each.changes);
      say(`a workbook, ${each.changes.length} changes`, tally, list);
    }
    const { tally, wrong: list } = await checkBook(fs.readFileSync(path.join(said("--check"), "out", "spills.xlsx")), (await spillsOf(said("--check"))).changes);
    say("arrays that spill", tally, list);
    process.exitCode = wrong ? 1 : 0;
  } else if (said("--answers")) {
    const answers = await answersOf(said("--answers"));
    const lines = (list) => list.map((each) => `  ${JSON.stringify(each)}`).join(",\n");
    const text = `{"excel":${JSON.stringify(said("--excel") ?? "")},"seed":${answers.seed},"groups":[\n${answers.groups.map(({ sheets, cases }) => `{"sheets":${JSON.stringify(sheets)},"cases":[\n${lines(cases)}\n]}`).join(",\n")}\n],"books":[\n${answers.books.map(({ sheets, changes }) => `{"sheets":${JSON.stringify(sheets)},"changes":[\n${lines(changes)}\n]}`).join(",\n")}\n],"copies":{"from":${JSON.stringify(answers.copies.from)},"list":[\n${lines(answers.copies.list)}\n]}}\n`;
    fs.writeFileSync(path.join(here, "answers", "calculations.json"), text);
    const spills = await spillsOf(said("--answers"));
    fs.writeFileSync(path.join(here, "answers", "spills.json"), `{"excel":${JSON.stringify(said("--excel") ?? "")},"changes":[\n${lines(spills.changes)}\n]}\n`);
    console.log(`answers/calculations.json: ${Math.round(text.length / 1024)} KB, ${answers.groups.reduce((sum, group) => sum + group.cases.length, 0)} formulas, ${answers.books.length} workbooks, ${answers.copies.list.length} copied formulas`);
  } else throw new Error("--write <folder>, --check <folder> or --answers <folder>");
}
