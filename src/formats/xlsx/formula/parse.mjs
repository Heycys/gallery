import { COL_LAST, ROW_LAST } from "../sheet.mjs";
import { FormulaError, readTableSpec, readTokens } from "./tokens.mjs";

// A formula read into a tree (docs/folders.md "Excel workbooks", "Its formulas"), with Excel's precedence: the reference operators
// first (: then the space of an intersection), a sign before a number, %, ^, * /, + -, &, the comparisons; every one of them from
// the left (2^3^2 is 64, -2^2 is 4). Reading says nothing about what can be calculated: what is no part of Gallery's calculator (an
// array constant, a union, a spilled range) is a node as any other, so that its references are still found.
//   num { v, text }  str { v }  bool { v }  err { v }  none (an argument left out)
//   ref { sheet, to, book, r1, c1, r2, c2, ar1, ac1, ar2, ac2, whole }   a cell or a range as written, from 0 (a1:b2 is one node); `at`
//                    and `end` are its address alone (no sheet before it); `whole` "cols" or "rows"; `sheet` null: its own
//   name { name, sheet, to, book }        table { table, rows, cols, typed }
//   par { a }  un { op, a }  pct { a }  bin { op, a, b }  fn { name, raw, args }  call { a, args } (LAMBDA(x,x)(1): what a is, called)
//   range { a, b } (a1:INDEX(…))  isect { a, b }  union { list }  spill { a } (A1#)  at { a } (@A1:A9)  array { rows }
// Every node says where it stands: `at` and `end`; a fn's are its name's and `close` one past its ")", and one of a sheet has `from`,
// where the sheet's name begins (extentOf: all of it).
// parseFormula(text) → { tree, refs, names, tables, calls, ranges }: the ref, name and table nodes in the order of the text, the names
// of its functions (a Set), and whether it holds a range node.

/** Brackets, signs and operators one inside another, at most (Excel's own: 64 functions). */
const DEEP = 200;
const ARGS_MOST = 255;
const LEVELS = [new Set(["=", "<>", "<", ">", "<=", ">="]), new Set(["&"]), new Set(["+", "-"]), new Set(["*", "/"]), new Set(["^"])];
const STARTS = new Set(["cell", "cols", "rows", "sheet", "func", "name", "table"]);

/** Where node `node` stands in the text, all of it: [its first character, one past its last]. */
export const extentOf = (node) => [node.from ?? node.at, node.close ?? node.end];
const joined = (k, a, b) => ({ k, at: extentOf(a)[0], end: extentOf(b)[1], a, b });

/** Formula `text` (no leading "=") read (above), of its `tokens` where they are read already. Throws FormulaError. */
export function parseFormula(text, tokens = readTokens(text)) {
  const refs = [];
  const names = [];
  const tables = [];
  const calls = new Set();
  let next = 0;
  let depth = 0;
  let ranges = false;

  const is = (op) => tokens[next]?.t === "op" && tokens[next].op === op;
  const placeOf = () => tokens[next]?.at ?? text.length;
  const expect = (op) => {
    if (!is(op)) throw new FormulaError(tokens[next] ? (op === ")" ? "bracket" : "after") : "bracket", placeOf(), op);
    next += 1;
  };
  const deeper = (read) => {
    depth += 1;
    if (depth > DEEP) throw new FormulaError("deep", placeOf());
    const node = read();
    depth -= 1;
    return node;
  };

  const level = (n) => {
    if (n === LEVELS.length) return signed();
    let left = level(n + 1);
    while (tokens[next]?.t === "op" && LEVELS[n].has(tokens[next].op)) {
      const { op } = tokens[next];
      next += 1;
      const right = level(n + 1);
      left = { k: "bin", at: extentOf(left)[0], end: extentOf(right)[1], op, a: left, b: right };
    }
    return left;
  };
  const signed = () => {
    if (is("-") || is("+")) {
      const { op, at } = tokens[next];
      next += 1;
      return deeper(() => {
        const a = signed();
        return { k: "un", at, end: extentOf(a)[1], op, a };
      });
    }
    let node = crossed();
    while (is("%")) {
      next += 1;
      node = { k: "pct", at: extentOf(node)[0], end: tokens[next - 1].end, a: node };
    }
    return node;
  };
  // Two references with only a space between them: the cells both hold.
  const crossed = () => {
    let node = ranged();
    while (tokens[next]?.gap && (STARTS.has(tokens[next].t) || is("(") || is("@"))) node = joined("isect", node, ranged());
    return node;
  };
  const ranged = () => {
    let node = spilled();
    while (is(":")) {
      next += 1;
      const to = spilled();
      if (node.k === "ref" && to.k === "ref" && node.r1 === node.r2 && node.c1 === node.c2 && to.r1 === to.r2 && to.c1 === to.c2 && !node.ranged && !to.ranged && to.sheet === null && node.to === null) {
        // a1:b2, one range: its two corners as they are written (put in order where it is worked with)
        refs.pop();
        node.end = to.end;
        node.r2 = to.r1;
        node.c2 = to.c1;
        node.ar2 = to.ar1;
        node.ac2 = to.ac1;
        node.ranged = true;
      } else {
        ranges = true;
        node = joined("range", node, to);
      }
    }
    return node;
  };
  const spilled = () => {
    let node = atom();
    while (is("#") && !tokens[next].gap) {
      next += 1;
      node = { k: "spill", at: extentOf(node)[0], end: tokens[next - 1].end, a: node };
    }
    return node;
  };

  // What a sheet's name stands before: an address, a name, or a reference that is no more.
  const ofSheet = (token) => {
    const after = tokens[next];
    if (!after || after.gap || !["cell", "cols", "rows", "name", "err", "func"].includes(after.t)) throw new FormulaError("operand", after?.at ?? text.length, "sheet");
    if (after.t === "func") throw new FormulaError("operand", after.at, after.raw); // Book!Macro(): a workbook's own code
    const node = atom();
    if (node.k === "err") return node;
    node.from = token.at;
    node.sheet = token.sheet;
    node.to = token.to;
    node.book = token.book;
    return node;
  };
  const address = (more) => {
    const node = { k: "ref", sheet: null, to: null, book: "", whole: null, ranged: false, ...more };
    refs.push(node);
    return node;
  };
  // What stands in a function's brackets, the "(" next; one left out is a "none".
  const given = (at, raw) => {
    expect("(");
    return deeper(() => {
      const list = [];
      if (is(")")) {
        next += 1;
        return list;
      }
      for (;;) {
        list.push(is(",") || is(")") ? { k: "none", at: placeOf(), end: placeOf() } : level(0));
        if (list.length > ARGS_MOST) throw new FormulaError("arguments", at, raw);
        if (is(",")) {
          next += 1;
          continue;
        }
        expect(")");
        return list;
      }
    });
  };
  const atom = () => {
    const token = tokens[next];
    if (!token) throw new FormulaError("end", text.length);
    next += 1;
    const { at, end } = token;
    switch (token.t) {
      case "num":
        return { k: "num", at, end, v: token.v, text: token.text };
      case "str":
        return { k: "str", at, end, v: token.v };
      case "err": {
        // #REF!A1: a sheet that is no more, its address still written after it
        if (token.v === "#REF!" && tokens[next] && !tokens[next].gap && ["cell", "cols", "rows", "name", "err"].includes(tokens[next].t)) {
          next += 1;
          if (is(":") && tokens[next + 1]?.t === "cell") next += 2;
        }
        return { k: "err", at, end, v: token.v };
      }
      case "sheet":
        return ofSheet(token);
      case "cell":
        return address({ at, end, r1: token.r, c1: token.c, r2: token.r, c2: token.c, ar1: token.ar, ac1: token.ac, ar2: token.ar, ac2: token.ac });
      case "cols":
        return address({ at, end, r1: 0, r2: ROW_LAST, ar1: true, ar2: true, c1: token.c1, c2: token.c2, ac1: token.ac1, ac2: token.ac2, whole: "cols", ranged: true });
      case "rows":
        return address({ at, end, c1: 0, c2: COL_LAST, ac1: true, ac2: true, r1: token.r1, r2: token.r2, ar1: token.ar1, ar2: token.ar2, whole: "rows", ranged: true });
      case "name": {
        if (/^(?:true|false)$/i.test(token.name)) return { k: "bool", at, end, v: token.name.length === 4 };
        const node = { k: "name", at, end, name: token.name, sheet: null, to: null, book: "" };
        names.push(node);
        return node;
      }
      case "table": {
        const read = readTableSpec(token.spec);
        if (!read) throw new FormulaError("bracket", at, token.spec);
        const node = { k: "table", at, end, table: token.table, rows: read.rows, cols: read.cols, typed: read.typed };
        tables.push(node);
        return node;
      }
      case "func": {
        calls.add(token.name);
        const args = given(at, token.raw);
        let node = { k: "fn", at, end, close: tokens[next - 1].end, name: token.name, raw: token.raw, args };
        while (is("(") && !tokens[next].gap) {
          const more = given(at, token.raw);
          node = { k: "call", at, end: tokens[next - 1].end, a: node, args: more };
        }
        return node;
      }
      default:
    }
    switch (token.op) {
      case "(":
        return deeper(() => {
          const a = level(0);
          if (!is(",")) {
            expect(")");
            return { k: "par", at, end: tokens[next - 1].end, a };
          }
          const list = [a];
          while (is(",")) {
            next += 1;
            list.push(level(0));
          }
          expect(")");
          return { k: "union", at, end: tokens[next - 1].end, list };
        });
      case "@":
        return deeper(() => {
          const a = crossed(); // @A1:A9 is one of the nine, not @A1 and what lies between
          return { k: "at", at, end: extentOf(a)[1], a };
        });
      case "{": {
        const rows = [[]];
        for (;;) {
          let sign = 1;
          if (is("-") || is("+")) {
            sign = is("-") ? -1 : 1;
            next += 1;
          }
          const item = atom();
          if (!["num", "str", "bool", "err"].includes(item.k)) throw new FormulaError("operand", item.at ?? at, "{");
          rows[rows.length - 1].push(item.k === "num" ? sign * item.v : item.k === "err" ? { error: item.v } : item.v);
          if (is("}")) {
            next += 1;
            return { k: "array", at, end: tokens[next - 1].end, rows };
          }
          if (is(";")) rows.push([]);
          else if (!is(",")) throw new FormulaError("bracket", placeOf(), "}");
          next += 1;
        }
      }
      default:
        throw new FormulaError("operand", at, token.op);
    }
  };

  if (tokens.length === 0) throw new FormulaError("end", text.length);
  let tree = level(0);
  if (is(",")) {
    const list = [tree];
    while (is(",")) {
      next += 1;
      list.push(level(0));
    }
    tree = { k: "union", at: extentOf(list[0])[0], end: extentOf(list.at(-1))[1], list };
  }
  if (next < tokens.length) throw new FormulaError(is(")") ? "bracket" : "after", placeOf(), text.slice(tokens[next].at, tokens[next].end));
  return { tree, refs, names, tables, calls, ranges };
}
