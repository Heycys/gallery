import { checkFormula } from "./check.mjs";
import { AREAS, GIVES_CELLS, ONLY_EXCEL, OUTSIDE, SPILLING, excelFunction, excelFunctions, takes } from "./names.mjs";
import { walk } from "./context.mjs";
import { extentOf, parseFormula } from "./parse.mjs";
import { FormulaError, readTableSpec, readTokens } from "./tokens.mjs";

// A formula as a person types it, and as a file writes it (docs/folders.md "Excel workbooks", "Its formulas"). Excel turns the one into
// the other when it saves; a file that holds the first is one Excel reads another way or does not open. fileFormula() makes the file's
// text of what was typed, or says where it stops and why; typedFormula() makes of a file's text what a person sees and changes.
//   - The signs of a Chinese input method outside quotes are the half-width ones: ，（）：“”　and the rest of them, digits and letters too.
//   - A newer function gets the prefix Excel wants (_xlfn.), a LET's names theirs; Table[@x] is Table[[#This Row],[x]], Table is
//     Table[], [@x] in a table's own cell that table's; a sheet, a name, a table, a column are written as the workbook has them.
//   - What the workbook does not have is said, not written: Excel would keep it as #NAME? or ask for a file.
//   - A formula somebody types goes over every cell of an area, wherever it stands; the plain formula of a file takes the one cell of
//     its own row or column where one value is wanted (./names.mjs `takes`: SUM(A1:A9*2) in a file is SUM(@A1:A9*2)). Where the two
//     are not the same number the formula is not taken: "spill" (its answer takes several cells) or "whole" (a part of it would).
//   - Not taken either: functions that spill, those that go outside the workbook, another workbook's cells, a program called with |.

const no = (reason, at, what) => {
  throw new FormulaError(reason, at, what);
};
const folded = (name) => String(name).toLowerCase();
const NAMED = /[\p{L}\p{N}\p{M}_.\\?]/u;

/** A sheet's name as a formula writes it. (No address and no word a formula reads otherwise stands without quotes.) */
export function sheetText(name) {
  const plain = /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) && !/^(?:[a-z]{1,3}\d+|r\d*c?\d*|c\d*|true|false)$/i.test(name);
  return plain ? name : `'${name.replace(/'/g, "''")}'`;
}

/** The functions a formula typed here may have, by their names: those fileFormula() refuses wherever they stand, or nearly so, left out. */
export const typedFunctions = () => excelFunctions().filter((name) => !OUTSIDE.has(name) && !ONLY_EXCEL.has(name) && !SPILLING.has(name) && !AREAS.has(name));

// ---------- the signs ----------

const SIGNS = new Map([..."　\t\u00a0\u2002\u2003\u2009\u202f"].map((char) => [char, " "]));
for (const char of "\u200b\ufeff\u2060") SIGNS.set(char, "");
for (let code = 0xff01; code <= 0xff5e; code += 1) SIGNS.set(String.fromCharCode(code), String.fromCharCode(code - 0xfee0));
const OPENING = /["“”＂]/;

/**
 * What was typed with its signs made half-width outside quotes, a sheet's brackets and a table's: { text, map (of each character of
 * `text` and of its end, where it stood) }.
 */
function halved(typed, sheets) {
  let text = "";
  const map = [];
  const put = (chars, at) => {
    for (const _ of chars) map.push(at);
    text += chars;
  };
  const names = [...sheets].sort((a, b) => b.length - a.length);
  let at = 0;
  while (at < typed.length) {
    const char = typed[at];
    if (OPENING.test(char)) {
      // a text: to its closing sign, the same kind that opened it
      const curly = char === "“" || char === "”";
      let end = at + 1;
      for (; end < typed.length; end += 1) {
        if (curly ? typed[end] === "”" || typed[end] === "“" : typed[end] === '"' || typed[end] === "＂") {
          if (curly || (typed[end + 1] !== '"' && typed[end + 1] !== "＂")) break;
          end += 1;
        }
      }
      if (end >= typed.length) no("string", at);
      put('"', at);
      for (let i = at + 1; i < end; i += 1) put(typed[i] === '"' && curly ? '""' : typed[i] === "＂" ? '"' : typed[i], i);
      put('"', end);
      at = end + 1;
      continue;
    }
    if (char === "'" || char === "‘" || char === "’") {
      // a sheet's name in quotes, its ! after it
      const found = /^['‘’]((?:[^'‘’]|'')*)['‘’](?=[!！])/.exec(typed.slice(at));
      if (!found) no("string", at);
      put("'", at);
      for (let i = 1; i < found[0].length - 1; i += 1) put(typed[at + i], at + i);
      put("'", at + found[0].length - 1);
      at += found[0].length;
      continue;
    }
    if (char === "[") {
      let deep = 0;
      let end = at;
      for (; end < typed.length; end += 1) {
        if (typed[end] === "'") end += 1;
        else if (typed[end] === "[") deep += 1;
        else if (typed[end] === "]" && (deep -= 1) === 0) break;
      }
      if (end >= typed.length) no("bracket", at, "]");
      for (; at <= end; at += 1) put(typed[at], at);
      continue;
    }
    // a sheet of this workbook whose name Excel would want in quotes
    if (text === "" || !NAMED.test(text.at(-1))) {
      const name = names.find((each) => /[!！]/.test(typed[at + each.length] ?? "") && folded(typed.slice(at, at + each.length)) === folded(each));
      if (name !== undefined) {
        put(sheetText(name), at);
        at += name.length;
        continue;
      }
    }
    put(SIGNS.get(char) ?? char, at);
    at += 1;
  }
  map.push(typed.length);
  return { text, map };
}

// ---------- what the workbook has ----------

/**
 * What a formula of the workbook may name: `sheets` (their names in order), `names` ([{ name, sheet, text }]) and `tables` (as
 * ./context.mjs has them), and the `place` ({ sheet, row, col }) the formula goes to.
 */
function known({ sheets = [], names = [], tables = [], place = { sheet: 0, row: 0, col: 0 } } = {}) {
  const inside = (table) => table.sheet === place.sheet && place.row >= table.area[0] && place.row <= table.area[2] && place.col >= table.area[1] && place.col <= table.area[3];
  return {
    place,
    sheets,
    sheet: (name) => sheets.findIndex((each) => folded(each) === folded(name)),
    name(name, sheet = place.sheet) {
      const same = names.filter((each) => folded(each.name) === folded(name));
      return same.find((each) => each.sheet === sheet) ?? same.find((each) => each.sheet === null || each.sheet === undefined) ?? null;
    },
    table: (name) => (name === "" ? tables.find(inside) : tables.find((each) => folded(each.name) === folded(name))) ?? null,
  };
}
const isLambda = (entry) => /^\s*(?:_xlfn\.)?LAMBDA\s*\(/i.test(entry?.text ?? "");

// ---------- one cell or several ----------

/** Whether `node` is cells as they stand, not what is worked out of them. */
const isCells = (node) => ["ref", "table", "name", "range", "isect", "spill", "union"].includes(node.k) || (node.k === "par" && isCells(node.a)) || (node.k === "fn" && GIVES_CELLS.has(node.name));

/**
 * Where a plain formula of a file takes one cell of an area that a formula as it is typed goes over: [node], outermost first; and
 * whether the whole answer is an area then. `tree` of parseFormula, in a workbook `book` (known(); none: what cannot be told is taken for an area).
 */
const ONE = 0; // of what may be more than one cell: nothing,
const AREA = 1; // an area,
const LIST = 2; // only {…}, which a plain formula goes over too: SUM(COUNTIF(A1:A9,{"a","b"})) is the sum of two
// In an argument that takes an area as it stands ("R"), inside a function that goes over one: what is worked out there goes over it still,
// what a function there takes does not. SUMPRODUCT(SUM(A1:A9*2)) is as it reads, SUMPRODUCT(SUM(ABS(A1:A9))) is SUM(ABS(@A1:A9)).
const HERE = "here";
function areasIn(tree, book) {
  const cut = [];
  const area = (table, node) => {
    if (!table) return AREA;
    const [top, left, bottom, right] = table.area;
    const at = (name) => table.columns.findIndex((each) => folded(each) === folded(name));
    const cols = node.cols ? Math.abs(at(node.cols[1]) - at(node.cols[0])) + 1 : right - left + 1;
    const sizes = { this: 1, headers: table.header, totals: table.totals, data: bottom - top + 1 - table.header - table.totals, all: bottom - top + 1 };
    const rows = [...node.rows].reduce((sum, part) => sum + sizes[part], 0);
    return rows * cols === 1 ? ONE : AREA;
  };
  const single = (node) => node.r1 === node.r2 && node.c1 === node.c2 && node.to === null;
  const ofName = (node, scope, deep) => {
    if (scope.has(folded(node.name))) return scope.get(folded(node.name));
    const entry = book?.name(node.name, node.sheet ? book.sheet(node.sheet) : undefined);
    if (!entry || deep > 8) return AREA;
    try {
      return look(parseFormula(entry.text ?? "").tree, "A", true, new Map(), deep + 1, []);
    } catch (error) {
      if (error instanceof FormulaError) return AREA;
      throw error;
    }
  };
  const literal = (node) => (node?.k === "num" ? node.v : null);
  const missing = (node) => !node || node.k === "none";

  // Whether the answer of `node` may be more than one cell. `takes`: what is taken where it stands; `over`: whether it is worked out
  // for every cell of an area there; `scope`: a LET's names. What is cut to one cell goes into `out`.
  function look(node, wanted, over, scope, deep, out) {
    const many = inner(node, wanted, over, scope, deep, out);
    if (many === AREA && wanted === "V" && !over) out.push(node);
    return many;
  }
  function inner(node, wanted, over, scope, deep, out) {
    const part = (each) => look(each, over ? "A" : "V", over, scope, deep, out);
    switch (node.k) {
      case "ref":
        return single(node) ? ONE : AREA;
      case "table":
        return area(book?.table(node.table), node);
      case "name":
        return ofName(node, scope, deep);
      case "array":
        return node.rows.length > 1 || node.rows[0].length > 1 ? LIST : ONE;
      case "range":
      case "isect":
      case "spill":
      case "union":
        return AREA;
      case "par":
        return inner(node.a, wanted, over, scope, deep, out);
      case "at":
        // where one cell is taken anyway a file has no mark for it
        node.plain = wanted === "V" && !over;
        look(node.a, "R", over, scope, deep, out);
        return ONE;
      case "un":
      case "pct":
        return gone(over, [part(node.a)]);
      case "bin":
        return gone(over, [part(node.a), part(node.b)]);
      case "call":
        for (const each of node.args) look(each, "R", over, scope, deep, out);
        return AREA;
      case "fn":
        return ofFunction(node, over, scope, deep, out);
      default:
        return ONE;
    }
  }
  // What is made of each of `parts`: as many as the most of them, where every cell is gone over.
  const gone = (over, parts) => (over ? Math.min(...parts.filter(Boolean), ...(parts.some(Boolean) ? [] : [ONE])) : parts.includes(LIST) ? LIST : ONE);
  function ofFunction(node, over, scope, deep, out) {
    const { name, args } = node;
    if (name === "LET") {
      const names = new Map(scope);
      for (let at = 0; at + 1 < args.length; at += 2) {
        if (args[at].k === "name") names.set(folded(args[at].name), look(args[at + 1], "A", over, names, deep, out));
      }
      return args.length % 2 === 1 ? look(args.at(-1), over ? "A" : "R", over, names, deep, out) : AREA;
    }
    if (name === "SINGLE") {
      for (const each of args) look(each, "R", over, scope, deep, out);
      return ONE;
    }
    if (name === "ANCHORARRAY") return AREA;
    let lifted = ONE;
    const many = args.map((each, at) => {
      if (each.k === "none") return ONE;
      const letter = takes(name, at);
      const wants = letter.toUpperCase();
      const goes = wants === "A" || (over === true && letter === wants);
      const got = look(each, goes && wants !== "N" ? "A" : wants, goes && wants === "R" ? HERE : goes, scope, deep, out);
      if (got === ONE) return got;
      if (wants === "V" && (name === "INDIRECT" || name === "OFFSET")) out.push(each); // (cells of several places: only an array formula has them)
      if (wants === "V" && goes) lifted ||= got;
      else if (wants === "V" && got === LIST) {
        // {…} where one value is wanted: gone over, but not by what gives cells back
        if (letter !== wants || GIVES_CELLS.has(name)) out.push(each);
        else lifted ||= LIST;
      } else if (wants === "E" && !isCells(each)) {
        if (!goes) out.push(each);
        lifted ||= got;
      } else if (wants === "N" && (name === "ROW" || name === "COLUMN")) {
        // the number of each row of an area; in a plain formula the first one's
        if (!over) out.push(node);
        else lifted ||= got;
      }
      return got;
    });
    if (SPILLING.has(name) || AREAS.has(name)) return AREA;
    if (lifted) return lifted;
    const any = (from, step = 1) => Math.max(...many.filter((_, at) => at >= from && (at - from) % step === 0), ONE);
    switch (name) {
      case "IF":
      case "CHOOSE":
        return any(1);
      case "IFERROR":
      case "IFNA":
        return any(0);
      case "IFS":
        return any(1, 2);
      case "SWITCH":
        return any(2, 2) || (args.length % 2 === 0 ? many.at(-1) : ONE);
      case "INDEX": {
        if (!many[0]) return ONE;
        const line = args[0].k === "ref" && (args[0].r1 === args[0].r2 || args[0].c1 === args[0].c2);
        const all = (each) => missing(each) || literal(each) === 0;
        return (line ? all(args[1]) && all(args[2]) : all(args[1]) || all(args[2])) ? AREA : ONE;
      }
      case "OFFSET": {
        if (missing(args[3]) && missing(args[4])) return many[0];
        return [3, 4].every((at) => literal(args[at]) === 1 || (missing(args[at]) && !many[0])) ? ONE : AREA;
      }
      case "XLOOKUP":
        return !many[2] || (args[2].k === "ref" && (args[2].r1 === args[2].r2 || args[2].c1 === args[2].c2)) || (args[2].k === "table" && args[2].cols && args[2].cols[0] === args[2].cols[1]) ? ONE : AREA;
      case "INDIRECT": {
        // an address made of pieces is one cell's unless one of them has a colon in it
        let colon = false;
        walk(args[0], (each) => (colon ||= each.k === "str" && each.v.includes(":")));
        if (args[0].k !== "str") return colon ? AREA : ONE;
        try {
          return look(parseFormula(args[0].v).tree, "A", true, scope, deep + 1, []);
        } catch {
          return colon ? AREA : ONE;
        }
      }
      default:
        return ONE;
    }
  }
  const whole = look(tree, "A", true, new Map(), 0, []) !== ONE;
  look(tree, "V", false, new Map(), 0, cut);
  return { cut, whole };
}

// ---------- what is typed → what a file writes ----------

const columnText = (name) => name.replace(/[[\]#']/g, "'$&");
// A table's part as a file writes it.
function tableText(name, { rows, cols }) {
  const parts = ["all", "headers", "data", "totals", "this"].filter((part) => rows.has(part) && !(part === "data" && rows.size === 1)).map((part) => ({ all: "#All", headers: "#Headers", data: "#Data", totals: "#Totals", this: "#This Row" })[part]);
  const [first, last] = cols ? cols.map(columnText) : [];
  if (!cols) return parts.length > 1 ? `${name}[[${parts.join("],[")}]]` : `${name}[${parts[0] ?? ""}]`;
  if (parts.length === 0 && first === last) return `${name}[${first}]`;
  return `${name}[${[...parts.map((part) => `[${part}]`), first === last ? `[${first}]` : `[${first}]:[${last}]`].join(",")}]`;
}

/**
 * What a file writes for the formula somebody typed: `typed` without its leading "=", in a workbook of `sheets`, `names`, `tables`, in
 * cell `place` (known()). → the file's text. Throws FormulaError: `at` is where in `typed` it stops, `reason` one of ./check.mjs's, or
 * "function" (none of Excel's), "outside", "only" (Excel's, and not for here), "column", "spill", "whole".
 */
export function fileFormula(typed, workbook) {
  const book = known(workbook);
  let map = null;
  try {
    const { text, map: places } = halved(typed, book.sheets);
    map = places;
    return written(text, book);
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    throw new FormulaError(error.reason, map ? map[Math.min(error.at, map.length - 1)] : error.at, error.what);
  }
}

function written(text, book) {
  const bar = readBars(text);
  if (bar >= 0) no("program", bar, "|");
  const tokens = readTokens(text);
  tokens.forEach((token, index) => {
    const next = tokens[index + 1];
    if (token.t === "name" && next?.t === "op" && next.op === "(" && next.gap && excelFunction(token.name.toUpperCase())) no("apart", token.at, token.name);
  });
  const { tree } = parseFormula(text, tokens);
  const edits = []; // { at, end, text }: what is written another way
  const change = (at, end, into) => {
    if (text.slice(at, end) !== into) edits.push({ at, end, text: into });
  };

  const sheetOf = (node) => {
    if (node.book !== "") no("book", node.from, node.book);
    if (node.sheet === null) return;
    const names = [node.sheet, ...(node.to === null ? [] : [node.to])].map((name) => {
      const at = book.sheet(name);
      if (at < 0) no("sheet", node.from, name);
      return book.sheets[at];
    });
    const plain = names.map(sheetText);
    change(node.from, node.at, names.length === 1 ? `${plain[0]}!` : plain.some((name) => name[0] === "'") ? `'${names.map((name) => name.replace(/'/g, "''")).join(":")}'!` : `${plain.join(":")}!`);
  };

  function look(node, scope) {
    switch (node.k) {
      case "ref":
        sheetOf(node);
        change(node.at, node.end, text.slice(node.at, node.end).toUpperCase());
        return;
      case "bool":
      case "err":
        change(node.at, node.end, text.slice(node.at, node.end).toUpperCase());
        return;
      case "name": {
        sheetOf(node);
        const own = node.sheet === null ? scope.get(folded(node.name)) : undefined;
        if (own !== undefined) return change(node.at, node.end, `_xlpm.${own}`);
        const table = node.sheet === null ? book.table(node.name) : null;
        const entry = book.name(node.name, node.sheet === null ? undefined : book.sheet(node.sheet));
        if (entry) return change(node.at, node.end, entry.name);
        if (table) return change(node.at, node.end, `${table.name}[]`);
        return no(/^\$?[a-z]{1,3}\$?\d+$/i.test(node.name) ? "address" : "name", node.at, node.name);
      }
      case "table": {
        const table = book.table(node.table);
        if (!table) no("table", node.at, node.table === "" ? text.slice(node.at, node.end) : node.table);
        const cols = node.cols?.map((name) => {
          const found = table.columns.find((each) => folded(each) === folded(name.trim())) ?? table.columns.find((each) => folded(each) === folded(name));
          if (found === undefined) no("column", node.at, name.trim());
          if (/[@\r\n]/.test(found)) no("only", node.at, found);
          return found;
        });
        node.table = table.name;
        node.cols = cols ?? null;
        return change(node.at, node.end, tableText(table.name, { rows: node.rows, cols }));
      }
      case "fn":
        return ofFunction(node, scope);
      case "call":
        return no("only", node.at, "LAMBDA");
      case "spill": {
        const [at, end] = extentOf(node);
        look(node.a, scope);
        change(at, at, "_xlfn.ANCHORARRAY(");
        return change(end - 1, end, ")");
      }
      default:
        if (node.a) look(node.a, scope);
        if (node.b) look(node.b, scope);
        for (const each of node.list ?? []) look(each, scope);
    }
  }
  function ofFunction(node, scope) {
    const { name, args, at, end } = node;
    if (OUTSIDE.has(name)) no("outside", at, name);
    if (ONLY_EXCEL.has(name)) no("only", at, name);
    if (SPILLING.has(name)) no("spill", at, name);
    const its = excelFunction(name);
    if (!its) {
      const entry = name === "SINGLE" ? null : book.name(node.raw);
      if (!isLambda(entry)) no("function", at, node.raw);
      change(at, end, entry.name);
      for (const each of args) look(each, scope);
      return;
    }
    const { min, max, step = 1 } = its;
    if (args.length < min || args.length > max || (args.length - min) % step !== 0) no("arguments", at, name);
    change(at, end, `${its.prefix ?? ""}${name}`);
    if (name !== "LET") {
      for (const each of args) look(each, scope);
      return;
    }
    const names = new Map(scope);
    for (let index = 0; index + 1 < args.length; index += 2) {
      const own = args[index];
      if (own.k !== "name" || own.sheet !== null || names.get(folded(own.name)) !== scope.get(folded(own.name)) || /[.?\\]/.test(own.name)) no("let", extentOf(own)[0], text.slice(...extentOf(own)));
      look(args[index + 1], names);
      names.set(folded(own.name), own.name);
      change(own.at, own.end, `_xlpm.${own.name}`);
    }
    look(args.at(-1), names);
  }
  look(tree, new Map());

  const { cut, whole } = areasIn(tree, book);
  if (whole) no("spill", 0);
  if (cut.length) no("whole", extentOf(cut[0])[0], text.slice(...extentOf(cut[0])));
  singled(tree, book, change);

  edits.sort((a, b) => a.at - b.at || a.end - b.end);
  let out = "";
  let from = 0;
  for (const edit of edits) {
    out += text.slice(from, edit.at) + edit.text;
    from = edit.end;
  }
  out = (out + text.slice(from)).trim();
  try {
    checkFormula(out, { isName: (name) => book.name(name) !== null, isLambda: (name) => isLambda(book.name(name)) });
  } catch (error) {
    if (error instanceof FormulaError) throw new FormulaError(error.reason, placeIn(error.at, edits, text), error.what);
    throw error;
  }
  return out;
}

// Where character `at` of the text the edits made stood before them.
function placeIn(at, edits, text) {
  let moved = 0;
  for (const edit of edits) {
    if (edit.at + moved > at) break;
    if (edit.at + moved + edit.text.length > at) return edit.at;
    moved += edit.text.length - (edit.end - edit.at);
  }
  return Math.max(0, Math.min(text.length, at - moved));
}

// A | outside quotes and brackets: a program called by a formula. The tokens would take it for a part of a name.
function readBars(text) {
  const plain = text.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|\[[^\]]*\]/g, (found) => " ".repeat(found.length));
  return plain.indexOf("|");
}

// Each @ somebody typed: nothing where one cell is all there is, _xlfn.SINGLE(…) where an area stands after it.
function singled(tree, book, change) {
  const go = (node) => {
    if (node.k === "at") {
      const { whole } = areasIn(node.a, book);
      if (whole && !isCells(node.a)) no("only", node.at, "@");
      if (whole && !node.plain) {
        change(node.at, node.at + 1, "_xlfn.SINGLE(");
        change(node.end, node.end, ")");
      } else change(node.at, node.at + 1, "");
    }
    for (const each of [node.a, node.b, ...(node.args ?? []), ...(node.list ?? [])]) if (each) go(each);
  };
  go(tree);
}

// ---------- what a file writes → what a person sees ----------

const PLAIN_COLUMN = /^[\p{L}\p{N}_ .\u3000-\u303f\uff01-\uff5e]+$/u;
/**
 * A file's formula `text` as Excel shows it, without its "=": the prefixes gone, Table[@x] for its own row's cell, A1#, and @ where one
 * cell of an area is taken (never in an `array` formula, which goes over them). As it stands where it cannot be read. The workbook (as
 * fileFormula's) makes more of the areas known.
 */
export function typedFormula(text, workbook = null, { array = false } = {}) {
  let tree;
  try {
    ({ tree } = parseFormula(text));
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    return text.replace(/_xl(?:fn|ws|udf|pm)\./g, "");
  }
  const edits = [];
  const change = (at, end, into) => edits.push({ at, end, text: into });
  const { cut } = array ? { cut: [] } : areasIn(tree, workbook ? known(workbook) : null);
  // of a name whose cells are not known, or a function, nothing is said
  const inside = (node) => (node.k === "par" ? inside(node.a) : node);
  for (const node of cut.map(inside)) if (["ref", "table", "array", "spill", "range"].includes(node.k) || (node.k === "name" && workbook)) change(extentOf(node)[0], extentOf(node)[0], "@");
  const go = (node) => {
    if (node.k === "name" && /^_xlpm\./i.test(node.name)) change(node.at, node.at + 6, "");
    if (node.k === "table") {
      const read = readTableSpec(text.slice(node.at + node.table.length + 1, node.end - 1));
      if (read && !read.typed) change(node.at, node.end, shownTable(node.table, read));
    }
    if (node.k === "fn") {
      const { at, end, close, name, raw, args } = node;
      const marked = /^_xl(?:fn|ws|udf)\./i.test(raw);
      if (marked && name === "SINGLE" && args.length === 1) {
        change(at, end + 1, "@");
        change(close - 1, close, "");
      } else if (marked && name === "ANCHORARRAY" && args.length === 1) {
        change(at, end + 1, "");
        change(close - 1, close, "#");
      } else if (marked) change(at, end, raw.replace(/^_xl(?:fn|ws|udf)\.(?:_xlws\.)?/i, ""));
    }
    for (const each of [node.a, node.b, ...(node.args ?? []), ...(node.list ?? [])]) if (each) go(each);
  };
  go(tree);
  edits.sort((a, b) => a.at - b.at || a.end - b.end);
  let out = "";
  let from = 0;
  for (const edit of edits) {
    if (edit.at < from) continue;
    out += text.slice(from, edit.at) + edit.text;
    from = edit.end;
  }
  return out + text.slice(from);
}
function shownTable(name, { rows, cols }) {
  if (!rows.has("this") || rows.size > 1) return cols === null && rows.has("data") && rows.size === 1 ? name || "[]" : tableText(name, { rows, cols });
  if (!cols) return `${name}[@]`;
  const [first, last] = cols;
  if (first !== last) return `${name}[@[${columnText(first)}]:[${columnText(last)}]]`;
  return PLAIN_COLUMN.test(first) && !/ /.test(first) ? `${name}[@${first}]` : `${name}[@[${columnText(first)}]]`;
}
