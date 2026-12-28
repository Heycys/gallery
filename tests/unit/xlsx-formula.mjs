import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { FormulaError, excelFunction, moveFormula, parseFormula, readTokens, sharedFormula } from "../../src/formats/xlsx/formula/index.mjs";
import { createContext } from "../../src/formats/xlsx/formula/context.mjs";
import { calculates } from "../../src/formats/xlsx/formula/functions.mjs";
import { addressOf } from "../../src/formats/xlsx/index.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { openWorkbook } from "../fixtures/xlsx/edit/calculator.mjs";
import { EXCEL_DIR, answerOf } from "../fixtures/xlsx/index.mjs";

// A formula of a workbook read (docs/folders.md "Excel workbooks", "Its formulas"; src/formats/xlsx/formula/): cut into its pieces and
// put together again letter by letter, read into a tree as Excel reads it, moved as Excel moves it when it is copied, and a shared
// formula's cells said as Excel says them; the workbook's names, tables and the way it wants to be calculated; what is no formula
// refused, and nothing else thrown whatever is written.

const EDIT = path.join(projectRoot, "tests", "fixtures", "xlsx", "edit");
const answers = JSON.parse(fs.readFileSync(path.join(EDIT, "answers", "calculations.json"), "utf8"));
const cases = JSON.parse(fs.readFileSync(path.join(EDIT, "answers", "functions.json"), "utf8")).cases;

// ---------- every formula there is an answer for: its pieces are its letters, and it stays as it is where it stands ----------
const written = [...new Set([...answers.groups.flatMap((group) => group.cases.map(([text]) => text)), ...cases.filter(([, , , type]) => type !== "refused").map(([, , text, , , stored]) => (stored ?? text).slice(1))])];
let moved = 0;
for (const text of written) {
  const tokens = readTokens(text);
  let at = 0;
  for (const token of tokens) {
    assert.match(text.slice(at, token.at), /^\s*$/, `${text}: nothing between its pieces but blanks`);
    at = token.end;
  }
  assert.match(text.slice(at), /^\s*$/, text);
  assert.equal(moveFormula(text, 0, 0), text);
  // Moved away it has as many addresses, and moved back it is what it was (a corner that went past the other one stays there).
  const { refs } = parseFormula(text);
  const far = moveFormula(text, 40, 30);
  if (far.split("#REF!").length !== text.split("#REF!").length) continue; // off the sheet's edge
  assert.equal(parseFormula(far).refs.length, refs.length, `${text}: as many addresses elsewhere (${far})`);
  if (!text.includes("$")) assert.equal(moveFormula(far, -40, -30), text);
  moved += 1;
}

// ---------- copied: as Excel copied it, to the sheet's last cell and off its edges ----------
// Excel puts a formula together anew where an address of it is lost: a blank moved, a range that is gone as one cell of nothing.
const settled = (text) => text.replace(/_xlfn\.SINGLE\(#REF!\)/g, "#REF!").replace(/ /g, text.includes("#REF!") ? "" : " ");
const from = addressOf(answers.copies.from);
let copied = 0;
for (const [text, places] of answers.copies.list) {
  for (const [ref, said] of Object.entries(places)) {
    const to = addressOf(ref);
    assert.equal(settled(moveFormula(text, to.row - from.row, to.col - from.col)), settled(said), `${text} copied to ${ref}`);
    copied += 1;
  }
}
assert.equal(moveFormula(`"A1"&A1&'A1 b'!A1&A1.B`, 1, 1), `"A1"&B2&'A1 b'!B2&A1.B`, "an address in a text, in a sheet's name, in a name is none");
assert.equal(moveFormula("LOG10(A1)+Sales[Q1]+Rate2027", 1, 1), "LOG10(B2)+Sales[Q1]+Rate2027");
assert.equal(moveFormula("SUM(B$5:B3)", 3, 0), "SUM(B$5:B6)");
assert.equal(moveFormula("1+", 1, 1), null, "what is no formula is not moved");

// ---------- a shared formula's cells ----------
let children = 0;
for (const [file, bytes] of [["formulas.xlsx", fs.readFileSync(path.join(EXCEL_DIR, "formulas.xlsx"))], ["base.xlsx", fs.readFileSync(path.join(EDIT, "base.xlsx"))]]) {
  const answer = file === "base.xlsx" ? JSON.parse(fs.readFileSync(path.join(EDIT, "answers", "00-same.json"), "utf8")) : answerOf(`excel/${file}`);
  const book = await openWorkbook(bytes);
  book.sheets.forEach(({ name, store }) => {
    const said = new Map((answer.sheets.find((sheet) => sheet.name === name)?.cells ?? []).filter((cell) => cell.f).map((cell) => [cell.a, cell.f]));
    const at = new Map();
    store.each(0, 1 << 20, (cell) => {
      if (cell.formula?.type === "shared") at.set(`${cell.row},${cell.col}`, cell.formula.text);
      if (cell.formula?.type !== "child") return;
      const { anchor } = cell.formula;
      const address = [...said.keys()].find((ref) => addressOf(ref).row === cell.row && addressOf(ref).col === cell.col);
      assert.equal(`=${sharedFormula(at.get(`${anchor.row},${anchor.col}`), anchor, cell)}`, said.get(address), `${file} ${name}!${address}`);
      children += 1;
    });
  });
}
assert.ok(children > 10, "the shared formulas of the corpus");
assert.equal(sharedFormula("A1+B$1", { row: 5, col: 5 }, { row: 3, col: 4 }), "XFD1048575+A$1", "a shared formula's address goes round the sheet's end");
for (const [text, rows, cols, expected] of [
  ["A1+$A1+A$1+$A$1", 1, 1, "B2+$A2+B$1+$A$1"],
  ["SUM(B2:C3,D:D,4:4,$E:$E)", 2, 1, "SUM(C4:D5,E:E,6:6,$E:$E)"],
  ["LOG10(A1)&\"A1\"&'A1 B2'!A1&'it''s A1'!A1", 0, 1, "LOG10(B1)&\"A1\"&'A1 B2'!B1&'it''s A1'!B1"],
  ["Sheet1!A1+Sheet2:Sheet3!A1+[1]S!A1", 1, 0, "Sheet1!A2+Sheet2:Sheet3!A2+[1]S!A2"],
  ["T[A1]+T[[#This Row],[B2]]+Rate1+x.A1+_A1", 5, 5, "T[A1]+T[[#This Row],[B2]]+Rate1+x.A1+_A1"],
  ["1E5+A1E+1.5e3+TRUE+ABCD1+XFE1", 1, 0, "1E5+A1E+1.5e3+TRUE+ABCD1+XFE1"],
  ["#N/A+#REF!+IF(A1=\"\"\"\",B1#,@C1)", 1, 0, "#N/A+#REF!+IF(A2=\"\"\"\",B2#,@C2)"],
  ["销售!A1+数量+金额A1", 1, 1, "销售!B2+数量+金额A1"],
  ["A1", -1, 0, "A1048576"],
  ["A1", 0, -1, "XFD1"],
  ["A1048576", 1, 0, "A1"],
  ["$A$1", -1, -1, "$A$1"],
]) assert.equal(moveFormula(text, rows, cols, { wrap: true }), expected, `${text} by ${rows}, ${cols}`);

// ---------- read as Excel reads it ----------
const tree = (text) => {
  const say = (node) => {
    switch (node.k) {
      case "bin":
        return `(${say(node.a)}${node.op}${say(node.b)})`;
      case "un":
        return `(${node.op}${say(node.a)})`;
      case "pct":
        return `(${say(node.a)}%)`;
      case "par":
        return say(node.a);
      case "fn":
        return `${node.name}[${node.args.map(say).join(";")}]`;
      case "none":
        return "_";
      default:
        return node.k === "num" || node.k === "str" || node.k === "bool" || node.k === "err" ? String(node.v) : node.k;
    }
  };
  return say(parseFormula(text).tree);
};
for (const [text, said] of [
  ["-2^2", "((-2)^2)"], ["2^3^2", "((2^3)^2)"], ["-A1%", "(-(ref%))"], ["1+2*3-4/5", "((1+(2*3))-(4/5))"], ['"a"&1+2', "(a&(1+2))"], ["1=2&3", "(1=(2&3))"], ["1<2<3", "((1<2)<3)"], ["--1", "(-(-1))"], ["2*-3", "(2*(-3))"],
  ["IF(,1,)", "IF[_;1;_]"], ["TRUE()", "TRUE[]"], ["_xlfn.XLOOKUP(1,A1:A2,B1:B2)", "XLOOKUP[1;ref;ref]"], ["_xlfn._xlws.SORT(A1:A3)", "SORT[ref]"], ["1.5E-3+.5", "(0.0015+0.5)"], ["#N/A", "#N/A"], ["Rate*2", "(name*2)"], ["Sales[Qty]", "table"], ["A1:INDEX(B1:B3,2)", "range"], ["Data!C2:Data!C4", "range"], ["C2:Data!C4", "range"], ["Data!C2:C4", "ref"], ["Q1:Q4!A1", "range"], ["一月:三月!A1", "ref"],
]) assert.equal(tree(text), said, text);
for (const [text, sheet, book, area] of [["'O''Neil 2'!$B2", "O'Neil 2", "", [1, 1, 1, 1]], ["[1]Data!A1", "Data", "[1]", [0, 0, 0, 0]], ["销售!A:B", "销售", "", [0, 0, 1048575, 1]], ["[0]Data!A1", "Data", "", [0, 0, 0, 0]], ["Data!2:3", "Data", "", [1, 0, 2, 16383]]]) {
  const [ref] = parseFormula(text).refs;
  assert.deepEqual([ref.sheet, ref.book, [ref.r1, ref.c1, ref.r2, ref.c2]], [sheet, book, area], text);
}
{
  const { tables } = parseFormula("SUM(Sales[[#This Row],[a]:[b '] c]])+Sales[[#Headers],[#Data],[x]]+Sales[]");
  assert.deepEqual(tables.map(({ table, rows, cols }) => [table, [...rows], cols]), [["Sales", ["this"], ["a", "b ] c"]], ["Sales", ["headers", "data"], ["x", "x"]], ["Sales", ["data"], null]]);
}

// ---------- what is no formula ----------
for (const text of ["", " ", "1+", "=1", "SUM(", "SUM(A1", "A1)", '"abc', "'a!A1", "1 2 3)", "{1,2", "{A1}", "A1:", "*2", "#NOPE!", "Sales[", "()", `${"(".repeat(300)}1${")".repeat(300)}`, `${"1+".repeat(40_000)}1`]) {
  assert.throws(() => parseFormula(text), FormulaError, JSON.stringify(text.slice(0, 30)));
}
let seed = 77;
const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const PIECES = ["A1", "$B$2", ":", "(", ")", ",", '"', "'", "!", "[", "]", "{", "}", ";", " ", "+", "-", "%", "^", "&", "=", "<", ">", "SUM(", "1", ".5", "E3", "#REF!", "#", "Sales", "[#All]", "@", "销售", "TRUE", "_xlfn.", "\n", "~", "1E+", "[1]"];
let refused = 0;
for (let n = 0; n < 20_000; n += 1) {
  const text = Array.from({ length: 1 + Math.floor(next() * 12) }, () => PIECES[Math.floor(next() * PIECES.length)]).join("");
  try {
    parseFormula(text);
    assert.equal(moveFormula(text, 0, 0), text);
  } catch (error) {
    assert.ok(error instanceof FormulaError, `${JSON.stringify(text)}: ${error?.stack}`);
    refused += 1;
  }
}

// ---------- the workbook's own names, tables and calculation; Excel's functions ----------
{
  const book = await openWorkbook(fs.readFileSync(path.join(EDIT, "base.xlsx")));
  assert.deepEqual(book.names, [{ name: "Rate", sheet: null, text: "销售!$O$2" }], "a print area and its like are left out");
  assert.deepEqual(book.calc, { mode: "auto", id: "191029", iterate: false, asShown: false });
  const reads = (text) => book.depends.context.bind(parseFormula(text), { sheet: 0, row: 3, col: 9 });
  const areas = (text) => reads(text).reads.map(({ s, r1, c1, r2, c2 }) => [s, r1, c1, r2, c2]);
  assert.deepEqual(areas("SUM(SalesTable[数量])+Rate"), [[0, 1, 14, 1, 14], [0, 1, 2, 10, 2]]);
  assert.deepEqual(areas("SalesTable[[#This Row],[数量]]"), [[0, 3, 2, 3, 2]]);
  assert.deepEqual(areas("SalesTable[[#Totals],[金额]]"), [[0, 11, 4, 11, 4]]);
  assert.equal(reads("SalesTable[没有这一列]").unclear, "table");
  assert.equal(reads("NoSuchName+1").unclear, "name");
  assert.equal(reads("MYMACRO(A1)").unclear, "function", "a macro may read any cell");
  assert.equal(reads("TEXT(A1,0)").unclear, null, "Excel's own reads what it is given");
  assert.equal(reads('IFERROR(__xludf.DUMMYFUNCTION("query(…)"),"x")').unclear, null, "what Google Sheets leaves of its own functions reads nothing");
}
{
  const { bind } = createContext({ sheets: ["S"], names: [{ name: "Macro", sheet: null, text: null }, { name: "Bad", sheet: null, text: "1+" }, { name: "Loop", sheet: null, text: "Loop+1" }, { name: "One", sheet: null, text: "Two+S!$A$1" }, { name: "Two", sheet: null, text: "One+1" }, { name: "Own", sheet: 0, text: "S!$B$2" }, { name: "Over", sheet: null, text: "Own*S!$C$3" }], tables: [], builtin: () => false });
  const unclear = (text, sheet = 0) => bind(parseFormula(text), { sheet, row: 0, col: 0 }).unclear;
  assert.deepEqual([unclear("Macro+1"), unclear("Macro(1)"), unclear("Bad"), unclear("Loop"), unclear("own*2")], ["name", "name", "name", "name", null], "a macro's name, one that is no formula, one of itself");
  assert.deepEqual([unclear("Two"), unclear("One")], ["name", "name"], "two that say one another, whichever is read first");
}
assert.deepEqual([excelFunction("XLOOKUP")?.prefix, excelFunction("SUM")?.max, excelFunction("NOSUCH"), excelFunction("constructor")], ["_xlfn.", 255, null, null]);
assert.ok(["SUM", "VLOOKUP", "_XLFN"].map(calculates).join() === "true,true,false");

console.log(`Checked formulas read: ${written.length} of them put together again letter by letter, ${moved} moved away, ${copied} copies of ${answers.copies.list.length} formulas moved as Excel moves them, ${children} cells of shared formulas, the order of the operators, sheets, tables and other workbooks, ${refused} of 20000 heaps of pieces refused and nothing else thrown.`);
