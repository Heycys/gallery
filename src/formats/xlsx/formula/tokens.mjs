import { COL_LAST, ROW_LAST, columnOf } from "../sheet.mjs";

// A formula's text as its tokens (docs/folders.md "Excel workbooks", "Its formulas"): the text a file keeps (no leading "=", commas
// between arguments, English names, the newer functions with their _xlfn. prefix), every token with where it stands (`at`, `end`), so
// that what reads it may write the text back with one address changed and every other character as it was (./move.mjs). What a token
// is, is said by its characters alone; what it means (which sheet, which name) is ./refs.mjs's.
//   num { v, text }            a number as written ("text": its digits are looked at where it is calculated with)
//   str { v }                  "…" with its doubled quotes read
//   err { v }                  #REF!, #N/A … in capitals
//   cell { r, c, ar, ac }      A1, $A$1: from 0, `ar` and `ac` whether its row and its column are fixed ($)
//   cols { c1, c2, ac1, ac2 }  A:C            rows { r1, r2, ar1, ar2 }  1:3
//   sheet { sheet, to, book }  Sheet1!, 'My sheet'!, Sheet1:Sheet3! (`to`), [1]Sheet1! (`book`): what follows belongs to it
//   func { name, raw }         SUM( : the name in capitals without its prefix, the "(" its own token after it
//   name { name }              a defined name, or TRUE and FALSE
//   table { table, spec }      Table1[[#This Row],[Qty]]: `spec` what stands in the outer brackets
//   op { op }                  + - * / ^ & = <> < > <= >= % : , ; ( ) { } @ #
// `gap` says that white space stands before a token (between two references it is an operator: the cells both hold).

/** The longest formula read (characters): Excel's own is 8,192, a file's a little longer by its prefixes. */
export const TEXT_LONGEST = 20_000;

/** A formula that is not one: `at` the character it stopped at, `reason` why ("character", "string", "bracket", "address", "end", "operand", "after", "arguments", "long", "deep"). */
export class FormulaError extends Error {
  constructor(reason, at, what = "") {
    super(`formula: ${reason} at ${at}${what ? ` (${what})` : ""}`);
    this.code = "formula";
    this.reason = reason;
    this.at = at;
    this.what = what;
  }
}

const AFTER = String.raw`(?![\p{L}\p{N}_.\\?(\[!$])`;
const CELL = new RegExp(String.raw`(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7})${AFTER}`, "yu");
const COLS = new RegExp(String.raw`(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})${AFTER}`, "yu");
const ROWS = new RegExp(String.raw`(\$?)([0-9]{1,7}):(\$?)([0-9]{1,7})${AFTER}`, "yu");
const NUMBER = /(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/y;
const NAME = /[\p{L}_\\][\p{L}\p{N}\p{M}_.\\?]*/yu;
const ERROR = /#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!|FIELD!|BLOCKED!|CONNECT!|BUSY!|UNKNOWN!|EXTERNAL!|PYTHON!|TIMEOUT!)/iy;
// a sheet's name without quotes: every character an operator is not (a program that does not quote a name Excel would)
const BARE = String.raw`[^\s'"!()\[\]{}+\-*/^&=<>,;:%@#$]+`;
const SHEET = new RegExp(String.raw`(\[[^\[\]!'"]*\])?(${BARE})?(?::(${BARE}))?!`, "yu");
const QUOTED = /'((?:[^']|'')*)'!/y;
const PREFIX = /^_XLFN\.(?:_XLWS\.)?/;

/** The name of a function as it is known: in capitals, without the prefix a file writes before a newer one. */
export const plainName = (raw) => raw.toUpperCase().replace(PREFIX, "");

// The end of a table's brackets from `from` (a "["): one past its "]"; a ' keeps the character after it from meaning anything.
function closing(text, from) {
  let depth = 0;
  for (let at = from; at < text.length; at += 1) {
    const char = text[at];
    if (char === "'") at += 1;
    else if (char === "[") depth += 1;
    else if (char === "]") {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
  }
  throw new FormulaError("bracket", from, "[");
}

const match = (pattern, text, at) => {
  pattern.lastIndex = at;
  return pattern.exec(text);
};

/** The sheet a quoted or a bare prefix names: { sheet, to, book } (`book` the external workbook's index or name, "" none). */
function sheetNamed(inner, quoted) {
  let name = inner;
  let book = "";
  // '[1]My sheet', 'C:\folder\[Book.xlsx]My sheet': what stands to the last ] is the other workbook
  const cut = name.lastIndexOf("]");
  if (cut >= 0 && name.lastIndexOf("[", cut) >= 0) {
    book = name.slice(0, cut + 1);
    name = name.slice(cut + 1);
  }
  if (book === "[0]") book = ""; // this workbook itself
  let to = null;
  if (quoted) {
    const colon = name.indexOf(":"); // no sheet's name holds one
    if (colon >= 0) [name, to] = [name.slice(0, colon), name.slice(colon + 1)];
  }
  return { sheet: name, to, book };
}

/** The tokens of formula `text` (above). Throws FormulaError. */
export function readTokens(text) {
  if (text.length > TEXT_LONGEST) throw new FormulaError("long", TEXT_LONGEST);
  const out = [];
  let at = 0;
  let gap = false;
  const put = (t, end, more) => {
    out.push({ t, at, end, gap, ...more });
    at = end;
    gap = false;
  };
  while (at < text.length) {
    const char = text[at];
    const code = text.charCodeAt(at);
    if (code === 32 || code === 10 || code === 13 || code === 9 || code === 160) {
      gap = true;
      at += 1;
      continue;
    }
    if (char === '"') {
      let end = at + 1;
      let v = "";
      for (;;) {
        const next = text.indexOf('"', end);
        if (next < 0) throw new FormulaError("string", at);
        v += text.slice(end, next);
        end = next + 1;
        if (text[end] !== '"') break;
        v += '"';
        end += 1;
      }
      put("str", end, { v });
      continue;
    }
    if (char === "#") {
      const found = match(ERROR, text, at);
      if (found) put("err", at + found[0].length, { v: found[0].toUpperCase() });
      else put("op", at + 1, { op: "#" });
      continue;
    }
    if (char === "'") {
      const found = match(QUOTED, text, at);
      if (!found) throw new FormulaError("string", at);
      put("sheet", at + found[0].length, sheetNamed(found[1].replace(/''/g, "'"), true));
      continue;
    }
    if (char === "[") {
      const found = match(SHEET, text, at);
      if (found && found[1]) {
        put("sheet", at + found[0].length, { sheet: found[2] ?? "", to: found[3] ?? null, book: found[1] === "[0]" ? "" : found[1] });
        continue;
      }
      const end = closing(text, at);
      put("table", end, { table: "", spec: text.slice(at + 1, end - 1) });
      continue;
    }
    if (char === "$" || /[\p{L}\p{N}_\\.]/u.test(String.fromCodePoint(text.codePointAt(at)))) {
      const sheet = match(SHEET, text, at);
      // Data!C2:Data!C4, C2:Data!C4: a range's corner before the colon, not the first of several sheets
      const corner = Boolean(sheet?.[3]) && ((out.at(-1)?.t === "sheet" && !gap) || match(CELL, text, at) !== null);
      if (sheet && sheet[2] && !corner) {
        put("sheet", at + sheet[0].length, { sheet: sheet[2], to: sheet[3] ?? null, book: "" });
        continue;
      }
      const cols = match(COLS, text, at);
      if (cols) {
        const c1 = columnOf(cols[2]);
        const c2 = columnOf(cols[4]);
        if (c1 <= COL_LAST && c2 <= COL_LAST) {
          put("cols", at + cols[0].length, { c1, c2, ac1: cols[1] !== "", ac2: cols[3] !== "" });
          continue;
        }
      }
      const cell = match(CELL, text, at);
      if (cell) {
        const c = columnOf(cell[2]);
        const r = Number(cell[4]) - 1;
        if (c <= COL_LAST && r >= 0 && r <= ROW_LAST) {
          put("cell", at + cell[0].length, { r, c, ar: cell[3] !== "", ac: cell[1] !== "" });
          continue;
        }
        if (cell[1] !== "" || cell[3] !== "") throw new FormulaError("address", at, cell[0]);
      }
      const rows = match(ROWS, text, at);
      if (rows) {
        const r1 = Number(rows[2]) - 1;
        const r2 = Number(rows[4]) - 1;
        if (r1 < 0 || r2 < 0 || r1 > ROW_LAST || r2 > ROW_LAST) throw new FormulaError("address", at, rows[0]);
        put("rows", at + rows[0].length, { r1, r2, ar1: rows[1] !== "", ar2: rows[3] !== "" });
        continue;
      }
      const number = match(NUMBER, text, at);
      if (number) {
        put("num", at + number[0].length, { v: Number(number[0]), text: number[0] });
        continue;
      }
      const name = match(NAME, text, at);
      if (!name) throw new FormulaError("character", at, char);
      const end = at + name[0].length;
      if (text[end] === "(") put("func", end, { name: plainName(name[0]), raw: name[0] });
      else if (text[end] === "[") {
        const close = closing(text, end);
        put("table", close, { table: name[0], spec: text.slice(end + 1, close - 1) });
      } else put("name", end, { name: name[0] });
      continue;
    }
    const two = text.slice(at, at + 2);
    if (two === "<>" || two === "<=" || two === ">=") {
      put("op", at + 2, { op: two });
      continue;
    }
    if ("+-*/^&=<>%:,;(){}@".includes(char)) {
      put("op", at + 1, { op: char });
      continue;
    }
    throw new FormulaError("character", at, char);
  }
  return out;
}

/**
 * What stands in a table reference's outer brackets, read: { rows (a Set of "all", "data", "headers", "totals", "this"; none said:
 * "data"), cols (null: every column, or [the first's name, the last's]), typed (written with @, as a person types it: a file says
 * [#This Row], and Excel reads the other in one as #REF!) }, or null when it is no reference of Excel's (three columns, one part of a
 * table Excel has no name for).
 */
export function readTableSpec(spec) {
  const rows = new Set();
  let cols = null;
  let typed = false;
  let unknown = false;
  const ITEM = { "#ALL": "all", "#DATA": "data", "#HEADERS": "headers", "#TOTALS": "totals", "#THIS ROW": "this" };
  const plain = (name) => name.replace(/'(.)/gs, "$1");
  const pieceOf = (text) => {
    const item = ITEM[text.trim().toUpperCase()];
    if (item) rows.add(item);
    else if (text.trim()[0] === "#") unknown = true; // a column whose name begins with # is written '#
    else return text;
    return null;
  };
  let rest = spec;
  if (rest === "") return { rows: new Set(["data"]), cols: null, typed };
  if (rest.trim()[0] === "@") {
    rows.add("this");
    typed = true;
    rest = rest.trim().slice(1);
    if (rest.trim() === "") return { rows, cols: null, typed };
  }
  if (rest.trim()[0] !== "[") {
    const name = pieceOf(rest);
    if (name !== null) cols = [plain(name), plain(name)];
  } else {
    let at = 0;
    let after = ",";
    let last = false; // the second column of a range has been read
    while (at < rest.length) {
      if (/\s/.test(rest[at])) {
        at += 1;
        continue;
      }
      if (rest[at] === "," || rest[at] === ":") {
        if (after !== "") return null;
        after = rest[at];
        at += 1;
        continue;
      }
      if (rest[at] !== "[" || after === "") return null;
      let end;
      try {
        end = closing(rest, at);
      } catch {
        return null;
      }
      const name = pieceOf(rest.slice(at + 1, end - 1));
      if (name !== null) {
        if (after === ":" && cols && !last) [cols, last] = [[cols[0], plain(name)], true];
        else if (cols) return null;
        else cols = [plain(name), plain(name)];
      } else if (after === ":") return null;
      after = "";
      at = end;
    }
    if (after !== "") return null;
  }
  if (unknown) return null;
  if (rows.size === 0) rows.add("data");
  return { rows, cols, typed };
}
