import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { FormulaError, calculate, checkFormula, excelFunction, fileFormula, formatOfFormula, moveFormula, parseFormula, readTokens, typedFormula, typedFunctions } from "../../src/formats/xlsx/formula/index.mjs";
import { sameResult } from "../../src/formats/xlsx/formula/values.mjs";
import { addressOf } from "../../src/formats/xlsx/index.mjs";
import { openWorkbook } from "../fixtures/xlsx/edit/calculator.mjs";
import { FORMATS } from "../fixtures/xlsx/edit/formats.mjs";
import { TYPED } from "../fixtures/xlsx/edit/typed.mjs";

// Formulas somebody types (docs/folders.md "Excel workbooks", "Its formulas"), held to what Excel said of them (tests/fixtures/xlsx/edit):
// none it does not open a file with is let through (check.mjs), what is written means what was typed (typed.mjs), and what Gallery then
// calculates of it is Excel's number.

const EDIT = path.join(import.meta.dirname, "..", "fixtures", "xlsx", "edit");
const answerOf = (name) => JSON.parse(fs.readFileSync(path.join(EDIT, "answers", `${name}.json`), "utf8"));
const reasonOf = (work) => {
  try {
    return { gave: work() };
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    return { why: error.reason, at: error.at, what: error.what };
  }
};

// ---------- what a file may hold ----------
const isName = (name) => /^(rate)$/i.test(name);
// What Excel takes from a file and Gallery does not write: signs of other alphabets, numbers at the very edge, very long and very deep ones.
const CAREFUL = new Set(["1+\u30002", "\u0663+1", "\uff11+1", "\u{1f600}", "2.3E-308", "2.2250738585072014E-308", "1E-308", "R1048577C1", "R2000000C1", "SUM(销售!SalesTable[数量])", "[0]!Rate", "NoSuchProgQ|Topic!Item", "NoSuchProgQ|Topic!'It em'", "销售!NOSUCH(1)", "Book!NOSUCH(1)", "1**2", "_xlfn.LET(_xlpm.x,1)"]);
const written = { taken: 0, refused: 0, careful: 0 };
for (const [, formula, said] of answerOf("written").cases) {
  const { why } = reasonOf(() => checkFormula(formula, { isName }));
  const short = JSON.stringify(formula.slice(0, 80));
  if (said?.refused) assert.ok(why, `${short}: Excel does not open a file with it`);
  if (said?.refused) written.refused += 1;
  else if (why === undefined) written.taken += 1;
  else {
    assert.ok(CAREFUL.has(formula) || (formula.length > 300 && ["deep", "long"].includes(why)), `${short}: Excel takes it, refused for ${why}`);
    written.careful += 1;
  }
}
assert.ok(written.refused > 200 && written.taken > 650 && written.careful <= 21, JSON.stringify(written));
assert.equal(reasonOf(() => checkFormula("[1]销售!A1")).why, "book");
assert.equal(reasonOf(() => checkFormula("[1]销售!A1*2", { books: new Set(["[1]"]) })).why, undefined, "a workbook the file lists");

// ---------- what is typed ----------
const base = await openWorkbook(fs.readFileSync(path.join(EDIT, "base.xlsx")));
const never = { pause: () => null, now: () => 0 };
const workbookAt = (ref, sheet = 0) => ({ sheets: base.sheets.map(({ name }) => name), names: base.names, tables: base.tables, place: { sheet, ...addressOf(ref) } });
const typed = { taken: 0, calculated: 0, spill: 0, refused: 0, careful: 0 };
{
  const { cases } = answerOf("typed");
  assert.deepEqual(cases.map(([at, text]) => [at, text]), TYPED, "answers/typed.json answers every formula of typed.mjs, in its order");
  // Excel takes them and the plain formula of a file says the same: not written all the same, for a function that spills is in them, an
  // array where Gallery does not know what is made of it, or a bracket that is missing (Excel puts it in; Gallery says where).
  const SPARED = new Set(["INDEX(C2:D9,2)", "SUM(K2#*2)", "SUM(FILTER(C2:C9,C2:C9>5))", "(C2,D2)", "SUM(N(OFFSET(C2,{0,1},0)))", "TYPE({1,2})", "SUM(C2:C4", "SUMPRODUCT(IFERROR(ABS({1,2}),1))"]);
  for (const [ref, text, value, way, plain] of cases) {
    const { gave, why } = reasonOf(() => fileFormula(text, workbookAt(ref)));
    if (gave === undefined) {
      typed[value?.refused ? "refused" : way === "spill" ? "spill" : "careful"] += 1;
      if (way === "same" && plain === undefined && !["function", "name"].includes(why)) assert.ok(SPARED.has(text) || text.includes('INDIRECT("C"&ROW('), `=${text}: Excel takes it, refused for ${why}`);
      continue;
    }
    typed.taken += 1;
    assert.ok(!value?.refused && way !== "spill", `=${text} written as ${gave}: Excel ${value?.refused ? "refuses it" : "spills it"}`);
    assert.equal(plain, undefined, `=${text} written as ${gave}: another number than typed`);
    assert.equal(reasonOf(() => checkFormula(gave, { isName })).why, undefined, gave);
    // what a person sees of it is typed again as the same
    const shown = typedFormula(gave, workbookAt(ref));
    assert.equal(fileFormula(shown, workbookAt(ref)), gave, `=${text} → ${gave} → =${shown}`);
    // and Gallery's number is Excel's
    const { row, col } = addressOf(ref);
    const got = await calculate({ book: base, changed: [{ sheet: 0, row, col, formula: gave }], ...never });
    const own = got.values.find((each) => each.sheet === 0 && each.row === row && each.col === col);
    if (!own) continue;
    assert.ok(sameResult(own.value, value ?? 0), `=${gave}: ${JSON.stringify(own.value)}, Excel ${JSON.stringify(value)}`);
    typed.calculated += 1;
  }
}
assert.ok(typed.taken > 300 && typed.calculated > 100 && typed.spill > 300 && typed.careful > 100, JSON.stringify(typed));

// ---------- a file's own text ----------
const H3 = workbookAt("H3");
const X30 = workbookAt("X30");
for (const [text, file, shown = text] of [
  ["ＳＵＭ（C2：C4，“（甲），：”，‘销售’！D2）", 'SUM(C2:C4,"（甲），：",销售!D2)', 'SUM(C2:C4,"（甲），：",销售!D2)'],
  ["IF(C2>=1，“是”，\"否：，\")", 'IF(C2>=1,"是","否：，")', 'IF(C2>=1,"是","否：，")'],
  ["“他说\"好\"”&1", '"他说""好"""&1', '"他说""好"""&1'],
  ["concat(c2,ifna(c3,0))", "_xlfn.CONCAT(C2,_xlfn.IFNA(C3,0))", "CONCAT(C2,IFNA(C3,0))"],
  ["xlookup(1,c2:c4,d2:d4)", "_xlfn.XLOOKUP(1,C2:C4,D2:D4)", "XLOOKUP(1,C2:C4,D2:D4)"],
  ["let(税率,rate,税率*C2)", "_xlfn.LET(_xlpm.税率,Rate,_xlpm.税率*C2)", "LET(税率,Rate,税率*C2)"],
  ["salestable[@数量]*2", "SalesTable[[#This Row],[数量]]*2", "SalesTable[@数量]*2"],
  ["SUM(SalesTable[@[数量]:[单价]])", "SUM(SalesTable[[#This Row],[数量]:[单价]])"],
  ["sum(salestable)", "SUM(SalesTable[])", "SUM(SalesTable)"],
  ["K2#+0", null],
  ["SUM(K2#)", "SUM(_xlfn.ANCHORARRAY(K2))"],
  ["SUM(@C2:C4)", "SUM(_xlfn.SINGLE(C2:C4))"],
  ["ABS(@C2:C4)", "ABS(C2:C4)"],
  ["  c2 +\n1 ", "C2 +\n1", "C2 +\n1"],
  ["'销售'!c2", "销售!C2", "销售!C2"],
  ["-$c2%", "-$C2%", "-$C2%"],
]) {
  const { gave } = reasonOf(() => fileFormula(text, H3));
  assert.equal(gave ?? null, file, `=${text}`);
  if (file !== null) assert.equal(typedFormula(file, H3), shown, `${file} shown`);
}
{
  // a table's own cell: [@数量], and the sheets whose names want quotes
  const own = workbookAt("G3");
  assert.equal(fileFormula("[@数量]*2", { ...own, place: { sheet: 0, row: 2, col: 4 } }), "SalesTable[[#This Row],[数量]]*2");
  const book = { sheets: ["一月 数据", "O'Neil", "A1", "2026", "汇总"], names: [{ name: "税率", sheet: null, text: "'一月 数据'!$A$1" }, { name: "税率", sheet: 4, text: "汇总!$B$1" }], tables: [], place: { sheet: 0, row: 0, col: 9 } };
  for (const [text, file] of [["一月 数据！A1", "'一月 数据'!A1"], ["o'neil!a1", "'O''Neil'!A1"], ["'O''Neil'!A1", "'O''Neil'!A1"], ["2026!B2", "'2026'!B2"], ["A1!B2", "'A1'!B2"], ["汇总!B2+税率", "汇总!B2+税率"], ["SUM(汇总！A：A)", "SUM(汇总!A:A)"]]) assert.equal(reasonOf(() => fileFormula(text, book)).gave, file, `=${text}`);
}

// ---------- a mistake is said where it stands, in the words as they were typed ----------
for (const [text, why, at, what] of [
  ["SUM(C2:C4", "bracket", 9, ")"],
  ["（C2＋1", "bracket", 5, ")"],
  ["C2+", "end", 3],
  ["C2，，C3", "operand", 3, ","],
  ["1+NoName", "name", 2, "NoName"],
  ["SUM（C2，NOSUCH（1））", "function", 7, "NOSUCH"],
  ["ROUND(C2)", "arguments", 0, "ROUND"],
  ["1+VLOOKUP(1,C2:D4)", "arguments", 2, "VLOOKUP"],
  ["COUNTIF(5,1)", "cells", 8, "5"],
  ["“没有完", "string", 0],
  ["不在!A1", "sheet", 0, "不在"],
  ["SUM('没有 的'!A1)", "sheet", 4, "没有 的"],
  ["[Book.xlsx]S!A1", "book", 0, "[Book.xlsx]"],
  ["SUM(Nope[数量])", "table", 4, "Nope"],
  ["SUM(SalesTable[没有])", "column", 4, "没有"],
  ["[@数量]", "table", 0, "[@数量]"],
  ["UNIQUE(C2:C4)", "spill", 0, "UNIQUE"],
  ["C2:C4*2", "spill", 0, undefined],
  ["SUM(1,C2:C4*2)", "whole", 6, "C2:C4"],
  ["WEBSERVICE(\"x\")", "outside", 0, "WEBSERVICE"],
  ["LAMBDA(x,x)(1)", "only", 0, "LAMBDA"],
  ["cmd|'/c a'!A1", "program", 3, "|"],
  ["1E400", "number", 0, "1E400"],
  ["C2:C1048577", "address", 3, "C1048577"],
  ["SUM (C2)", "apart", 0, "SUM"],
  ["LET(x,1,x,2,x)", "let", 8, "x"],
]) {
  const said = reasonOf(() => fileFormula(text, X30));
  assert.deepEqual([said.why, said.at, said.what || undefined], [why, at, what], `=${text}: ${JSON.stringify(said)}`);
}

// ---------- nothing else is ever thrown, and nothing let through that a file may not hold ----------
{
  let seed = 29;
  const random = () => ((seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) / 4_294_967_296);
  const PIECES = ["C2", "C2:C4", "$A$1", "SUM(", "IF(", "ABS(", ")", ")", "(", ",", "，", "：", ":", "+", "-", "*", "/", "&", "%", "^", "=", "<", ">", "\"a\"", "“b”", "\"", "1", "2.5", "1e9", "销售!", "透视!C2", "SalesTable[数量]", "SalesTable[@数量]", "SalesTable", "[", "]", "Rate", "@", "#", "{1,2}", "{", "}", ";", " ", "　", "TRUE", "#N/A", "LET(x,", "x", "|", "'", "FILTER(", "NOSUCH(", "!", "\n", "\u0000", "\ud800", "XLOOKUP("];
  let taken = 0;
  for (let run = 0; run < 40_000; run += 1) {
    const text = Array.from({ length: 1 + Math.floor(random() * 9) }, () => PIECES[Math.floor(random() * PIECES.length)]).join("");
    const { gave, why } = reasonOf(() => fileFormula(text, run % 2 ? H3 : X30));
    if (gave === undefined) {
      assert.ok(why);
      continue;
    }
    taken += 1;
    checkFormula(gave, { isName });
    assert.equal(fileFormula(typedFormula(gave, H3), run % 2 ? H3 : X30), gave, `${JSON.stringify(text)} → ${gave} → ${typedFormula(gave, H3)}`);
  }
  assert.ok(taken > 1_000, `${taken}`);
}

// ---------- the format a formula brings ----------
{
  const { cells, cases } = answerOf("formats");
  assert.deepEqual(cases.map(([formula]) => formula), FORMATS);
  const OWN = { 14: "yyyy/m/d", 22: "yyyy/m/d h:mm", 18: "h:mm AM/PM", 8: "\u00a5#,##0.00;[红色]\u00a5-#,##0.00", 9: "0%" };
  const formatAt = (row, col) => {
    const code = cells[`${"ABCDEFGHIJ"[col]}${row + 1}`];
    return code ? { code } : null;
  };
  for (const [formula, said] of cases) {
    const got = formatOfFormula(parseFormula(formula).tree, formatAt);
    assert.equal(got ? OWN[got.id] ?? got.code : "", formula === "A8" ? "" : said, `=${formula}`); // (a text's format is not passed on)
  }
}

// ---------- the functions offered ----------
{
  const names = typedFunctions();
  assert.ok(names.length > 400 && ["SUM", "VLOOKUP", "XLOOKUP", "TEXTJOIN", "IFS"].every((name) => names.includes(name)) && !["FILTER", "WEBSERVICE", "LAMBDA", "TRANSPOSE"].some((name) => names.includes(name)));
  for (const name of names) {
    const { min } = excelFunction(name);
    const { why } = reasonOf(() => fileFormula(`${name}(${Array(min).fill("C2").join(",")})`, X30));
    assert.ok(why === undefined || (name === "LET" && why === "let"), `${name} is offered, and refused for ${why}`);
  }
}
assert.equal(moveFormula(fileFormula("SUM(C2:C4，$C$2，销售！D2)", X30), 3, 1), "SUM(D5:D7,$C$2,销售!E5)");
assert.equal(readTokens("1").length, 1);
console.log(`Checked formulas as they are typed and written: ${written.refused} Excel does not open a file with refused, ${written.taken} let through, ${written.careful} it would take refused all the same; of ${TYPED.length} typed, ${typed.taken} written with the meaning they have typed (${typed.calculated} calculated, each Excel's), ${typed.spill} that spill and ${typed.careful} a file would say otherwise refused; signs, sheets, tables and names as the workbook has them, a mistake where it stands, 40000 heaps of pieces, ${FORMATS.length} formats.`);
