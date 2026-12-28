import { GIVES_CELLS, excelFunction, isExcels, takes } from "./names.mjs";
import { extentOf, parseFormula } from "./parse.mjs";
import { FormulaError, readTableSpec, readTokens } from "./tokens.mjs";

// Whether a file may hold a formula (docs/folders.md "Excel workbooks", "Its formulas"): Excel does not open a workbook with one it does
// not take, not even the rest of it, so none is written that this does not let through. What Excel takes was asked of it, formula by
// formula, each in a file of its own (tests/fixtures/xlsx/edit/written.mjs, answers/written.json); where that leaves a doubt, the answer
// is no. It says nothing about what a formula comes to: one with a sheet that is not there opens, as #REF!.
//   - how many arguments (names.json), and cells where Excel takes nothing else: COUNTIF(5,1), ROW(5), SUM((A1,2)), A1:5
//   - R, C and R1C1 are addresses written another way, not names; a text in a formula has 255 characters at most; a number is a double
//     Excel can hold; the rows of {…} are as long as one another; no tab, no space of another width between the pieces
//   - Table[@[x]] and A1# are how a person writes them: a file says Table[[#This Row],[x]] and ANCHORARRAY(A1)
//   - [1]Sheet!A1 only where the workbook lists such a file (`books`); a program called with | never
//   - the names of a LET and a LAMBDA with the mark a file gives them (_xlpm.), each once

/** The errors a formula may say as they are; the newer ones (#SPILL!, #CALC!) are only ever an answer. */
const ERRORS = new Set(["#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#GETTING_DATA"]);
const TEXT_LONGEST = 255;
const FUNCTIONS_DEEP = 65;
/** What Excel keeps of one formula at most, in bytes of its own form: a little less, as the size here is a careful guess. */
const KEPT_MOST = 16_000;
/** Functions of the macro sheets of long ago, which a cell cannot call (all of these asked). */
const MACROS = new Set(["CALL", "REGISTER.ID", "EVALUATE", "GET.CELL", "GET.WORKBOOK", "EXEC", "FILES", "ALERT", "HALT", "RETURN", "SET.VALUE", "ARGUMENT", "RESULT", "SELECTION", "ACTIVE.CELL", "CALLER", "ERROR", "ECHO", "RUN", "FOPEN", "R", "C", "RC"]);
/** An address written as row and column (R1C1), its row or its column or both said by where the cell is. */
const BY_NUMBER = /^(?:r\d*|c\d*|r\d*c\d*|r\d+c\d+.*)$/i;
const PARAMETER = /^_xlpm\./i;
const no = (reason, at, what) => {
  throw new FormulaError(reason, at, what);
};

/**
 * Formula `text` (no leading "=", as a file writes it) held to what Excel opens: parseFormula's answer, or a FormulaError with where it
 * stands and why (the reasons of ./tokens.mjs, and "arguments", "cells", "number", "literal", "error", "rows", "blank", "name",
 * "sheet", "table", "spilled", "book", "program", "prefix", "let", "macro"). `books`: the other workbooks it may name ("[1]"), `isName(name)`: whether that is one of the workbook's
 * names (one that is no LAMBDA cannot be called), `isLambda(name)`.
 */
export function checkFormula(text, { books = null, isName = () => false, isLambda = () => false } = {}) {
  const tokens = readTokens(text);
  let size = 0;
  let from = 0;
  for (const token of tokens) {
    const between = text.slice(from, token.at);
    const odd = /[^ \n\r]/.exec(between);
    if (odd) no("blank", from + odd.index, odd[0]);
    from = token.end;
    size += SIZES[token.t] ?? 1;
    if (token.t === "sheet") checkSheet(token, text, books);
    else if (token.t === "str") {
      if (token.v.length > TEXT_LONGEST) no("literal", token.at);
      size += 2 * token.v.length;
    } else if (token.t === "err" && !ERRORS.has(token.v)) no("error", token.at, token.v);
    else if (token.t === "num") checkNumber(token);
    else if (token.t === "table") checkTable(token);
  }
  const odd = /[^ \n\r]/.exec(text.slice(from));
  if (odd) no("blank", from + odd.index, odd[0]);
  if (size > KEPT_MOST) no("long", text.length);

  const parsed = parseFormula(text, tokens);
  // #REF!A1: a sheet that is no more is written #REF! alone
  for (const token of tokens) {
    if (token.t === "err" && token.v === "#REF!" && text[token.end] !== undefined && /[\p{L}\p{N}$#]/u.test(text[token.end])) no("error", token.at, token.v);
  }
  look(parsed.tree, false, 0);
  return parsed;

  // `cells`: only cells may stand there. Not deeper than the parser's own limit.
  function look(node, cells, deep) {
    if (cells && !mayBeCells(node)) no("cells", extentOf(node)[0], text.slice(...extentOf(node)));
    switch (node.k) {
      case "name":
        if (node.sheet === null && !PARAMETER.test(node.name) && BY_NUMBER.test(node.name)) no("name", node.at, node.name);
        if (node.sheet !== null && BY_NUMBER.test(node.name)) no("name", node.at, node.name);
        return;
      case "spill":
        return no("spilled", extentOf(node)[0], text.slice(...extentOf(node)));
      case "array":
        if (node.rows.some((row) => row.length !== node.rows[0].length)) no("rows", node.at);
        if (/[-+]\s/.test(text.slice(node.at, node.end).replace(/"(?:[^"]|"")*"/g, "0"))) no("blank", node.at, " ");
        return;
      case "range":
      case "isect":
        look(node.a, true, deep);
        look(node.b, true, deep);
        return;
      case "union":
        for (const each of node.list) look(each, true, deep);
        return;
      case "bin":
        look(node.a, false, deep);
        look(node.b, false, deep);
        return;
      case "par":
      case "at":
        look(node.a, cells, deep);
        return;
      case "un":
      case "pct":
        look(node.a, false, deep);
        return;
      case "call":
        if (node.a.k !== "call" && !(node.a.k === "fn" && node.a.name === "LAMBDA")) no("after", extentOf(node.a)[1], "(");
        look(node.a, false, deep);
        for (const each of node.args) look(each, false, deep);
        return;
      case "fn":
        return called(node, deep);
      default:
    }
  }

  function called(node, deep) {
    if (deep >= FUNCTIONS_DEEP) no("deep", node.at, node.raw);
    const { name, args, at } = node;
    const known = excelFunction(name);
    const marked = /^_xl(?:fn|ws|udf)\./i.test(node.raw);
    if (MACROS.has(name) && !(marked && known)) no("macro", at, node.raw);
    // a newer one Excel knows by its whole name alone (SORT and FILTER: it opens the others as #NAME?)
    if (!marked && known?.prefix?.includes("_xlws.")) no("prefix", at, node.raw);
    if (!isExcels(name) && !PARAMETER.test(node.raw) && isName(name) && !isLambda(name)) no("macro", at, node.raw);
    // SORT(…) and the rest without their mark are functions Excel does not know: it counts nothing of them
    if (known && (marked || !known.prefix)) {
      const { min, max, step = 1 } = known;
      if (args.length < min || args.length > max || (args.length - min) % step !== 0) no("arguments", at, name);
      if (name === "LET" || name === "LAMBDA") named(node);
      args.forEach((each, index) => look(each, takes(name, index) === "N", deep + 1));
      return;
    }
    if (name === "SINGLE" || name === "ANCHORARRAY") {
      if (marked && args.length !== 1) no("arguments", at, name);
      args.forEach((each) => look(each, marked && name === "ANCHORARRAY", deep + 1));
      return;
    }
    for (const each of args) look(each, false, deep + 1);
  }

  function named(node) {
    const names = node.name === "LET" ? node.args.filter((_, index) => index % 2 === 0 && index < node.args.length - 1) : node.args.slice(0, -1);
    const seen = new Set();
    for (const each of names) {
      const name = each.k === "name" && each.sheet === null && PARAMETER.test(each.name) ? each.name.toLowerCase() : null;
      if (name === null || seen.has(name)) no("let", extentOf(each)[0], text.slice(...extentOf(each)));
      seen.add(name);
    }
  }
}

// What a piece takes of KEPT_MOST: an address of its sheet and with two corners is the longest.
const SIZES = { num: 9, str: 3, err: 2, cell: 9, cols: 15, rows: 15, sheet: 6, func: 5, name: 7, table: 15, op: 1 };

/** Whether node `node` may stand where Excel takes cells and nothing else. */
function mayBeCells(node) {
  if (node.k === "par" || node.k === "at") return mayBeCells(node.a);
  if (node.k === "fn") return GIVES_CELLS.has(node.name) || !isExcels(node.name);
  if (node.k === "err") return node.v === "#REF!";
  return ["ref", "name", "table", "range", "isect", "union", "spill", "call"].includes(node.k);
}

function checkNumber({ at, text, v }) {
  const nothing = !/[1-9]/.test(text.replace(/[eE].*$/, ""));
  const power = Number(/[eE]([+-]?\d+)$/.exec(text)?.[1] ?? 0);
  if (v >= 1e308 || Math.abs(power) > 307 || (!nothing && v < 1e-307)) no("number", at, text);
}

function checkSheet(token, text, books) {
  const said = text.slice(token.at, token.end - 1);
  if (token.sheet.includes("|") || token.book.includes("|")) no("program", token.at, said);
  if (/^\[\d+\]$/.test(token.book) && !books?.has(token.book)) no("book", token.at, token.book);
  if (token.sheet === "" && token.book === "") no("sheet", token.at, said);
  for (const name of [token.sheet, token.to ?? "A"]) {
    if (/[[\]*?/\\:]/.test(name) || (said[0] !== "'" && name !== "" && (!/^[\p{L}\p{N}_.\\·。]+$/u.test(name) || /^(?:true|false)$/i.test(name)))) no("sheet", token.at, name);
  }
}

// The parts of a table Excel takes together: its headers with its rows, its rows with its totals.
const TOGETHER = new Set(["data,headers", "data,totals"]);
function checkTable({ at, table, spec }) {
  const read = readTableSpec(spec);
  const said = `${table}[${spec}]`;
  if (!read) no("table", at, said);
  if (read.typed && /^\s*@\s*\[/.test(spec)) no("table", at, said);
  if (read.rows.size > 1 && !TOGETHER.has([...read.rows].sort().join(","))) no("table", at, said);
  if (/\]\s+:|:\s+\[/.test(spec)) no("table", at, said);
}
