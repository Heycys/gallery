import { parseFormula } from "./parse.mjs";
import { FormulaError } from "./tokens.mjs";

// What the names in a formula stand for (docs/folders.md "Excel workbooks", "Its formulas"): the workbook's sheets, its defined names
// and its tables, as the reader read them (../workbook.mjs, ../tables.mjs), and `bind`, which says of a formula read (./parse.mjs)
// and of the cell it stands in what it reads: every area, or that this cannot be told. Nothing is calculated here. Never a guess:
// an area that may be read and is not listed would leave a wrong number standing, so whatever is not certain is `unclear`, and a
// formula that is unclear is taken to read everything.
//   - A sheet and a name are found whatever their case, a sheet's own name before the workbook's.
//   - A name that stands for cells is those cells, fixed; one whose addresses are not (relative ones, or of no sheet), whose text
//     cannot be read, or that is not there at all, is unclear. A name of a formula reads what the formula reads.
//   - A table's part is the area it is now (its rows, its columns' places); of "this row", the cell's own row.
//   - SUMIF, AVERAGEIF and LOOKUP read past the last range they are given: SUMIF(A1:A9,">0",B1) adds up B1:B9 (Excel's own way,
//     tried in Excel). Their last range is taken as large as the first.
//   - INDIRECT, OFFSET, CELL, a range whose corner is worked out (A1:INDEX(…)), one address over several sheets (Sheet1:Sheet3!A1)
//     and a function that is none of Excel's (a macro's: it may read any cell) are unclear.
//   - Another workbook's cells are none of this one's: nothing here changes them (`external`).
//   - NOW, TODAY, RAND and their like change by themselves (`volatile`): what a file keeps of them is of the day it was calculated.
//     SHEETS, SHEET and INFO("numfile") change with the workbook's sheets (one put in: src/server/sheet-add.mjs), of which no cell says
//     anything (`counts`).

/** The functions whose answer changes with no cell changed. */
export const VOLATILE = new Set(["NOW", "TODAY", "RAND", "RANDBETWEEN", "RANDARRAY", "OFFSET", "INDIRECT", "INFO", "CELL", "RTD", "SHEET", "SHEETS"]);
/** The functions whose answer a sheet put in changes, wherever they stand. */
const COUNTS = new Set(["SHEET", "SHEETS", "INFO"]);
/** The functions that read cells their arguments do not say. */
export const UNCLEAR = new Set(["INDIRECT", "OFFSET", "CELL", "EVALUATE", "CALL", "REGISTER.ID", "RTD"]);
/** The functions whose last range is as large as their first, however it is written. */
const STRETCHED = new Set(["SUMIF", "AVERAGEIF", "LOOKUP"]);
/** The functions that make one answer of each cell they are given: an array of them is as large as what they are given. */
const SAME_SIZE = new Set(["ABS", "AND", "CODE", "COUNTIF", "COUNTIFS", "DATE", "DAY", "EXACT", "FIND", "IF", "IFERROR", "IFNA", "INT", "ISBLANK", "ISERR", "ISERROR", "ISLOGICAL", "ISNA", "ISNUMBER", "ISTEXT", "LEFT", "LEN", "LOWER", "MATCH", "MID", "MOD", "MONTH", "N", "NOT", "OR", "RIGHT", "ROUND", "ROW", "COLUMN", "SEARCH", "SIGN", "SQRT", "SUBSTITUTE", "SUM", "TRIM", "TRUNC", "UPPER", "VALUE", "WEEKDAY", "YEAR"]);
/** A name of a name of a name … at most. */
const NAMES_DEEP = 16;

const folded = (name) => String(name).toLowerCase();

/** The parts of `ref` that are fixed as one number: 1 the first row, 2 the last, 4 the first column, 8 the last. */
export const fixedOf = (ref) => (ref.ar1 ? 1 : 0) | (ref.ar2 ? 2 : 0) | (ref.ac1 ? 4 : 0) | (ref.ac2 ? 8 : 0);
export const FIXED = 15;

/**
 * The names of a workbook: `sheets` (their names, in the workbook's order), `names` ([{ name, sheet (null: the workbook's), text }]),
 * `tables` ([{ name, sheet, area: [top, left, bottom, right], header, totals (rows of each: 0 or 1), columns: [names] }]) and
 * `builtin(name)`, whether a function is one of Excel's.
 */
export function createContext({ sheets, names = [], tables = [], builtin = () => true }) {
  const bySheet = new Map();
  sheets.forEach((name, at) => {
    const key = folded(name);
    if (!bySheet.has(key)) bySheet.set(key, at);
  });
  const byName = new Map(); // "name" the workbook's, "3\u0001name" sheet 3's
  for (const each of names) {
    const key = each.sheet === null || each.sheet === undefined ? folded(each.name) : `${each.sheet}\u0001${folded(each.name)}`;
    if (!byName.has(key)) byName.set(key, { text: each.text, sheet: each.sheet ?? null, read: null });
  }
  const byTable = new Map();
  for (const table of tables) {
    const key = folded(table.name);
    if (!byTable.has(key)) byTable.set(key, { ...table, at: new Map(table.columns.map((name, at) => [folded(name), at])) });
  }

  const sheetOf = (name) => bySheet.get(folded(name)) ?? -1;
  const nameOf = (name, sheet) => byName.get(`${sheet}\u0001${folded(name)}`) ?? byName.get(folded(name)) ?? null;

  // What a name's text reads: { reads, unclear, volatile, counts, external, is (the one thing it stands for: a ref node or a literal, or null) }.
  function readName(entry, deep) {
    if (entry.read) return entry.read;
    // unclear until it is read to its end: names that say one another are never taken for what is known of them so far
    const read = { reads: [], unclear: "name", volatile: false, counts: false, external: false, is: null };
    entry.read = read;
    if (deep > NAMES_DEEP) return read;
    let parsed;
    try {
      parsed = parseFormula(entry.text ?? ""); // a macro's name has none: not a formula
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      return read;
    }
    if (parsed.refs.some((ref) => ref.book === "" && (ref.sheet === null || fixedOf(ref) !== FIXED))) return read;
    if (parsed.tables.some((node) => node.rows.has("this") || node.table === "")) return read;
    const bound = bind(parsed, { sheet: entry.sheet ?? -1, row: 0, col: 0 }, deep + 1);
    Object.assign(read, { reads: bound.reads, unclear: bound.unclear, volatile: bound.volatile, counts: bound.counts, external: bound.external });
    let tree = parsed.tree;
    while (tree.k === "par") tree = tree.a;
    if (!read.unclear && !read.external) {
      if (areaNode(tree)) read.is = areaNode(tree);
      else if (tree.k === "num" || tree.k === "str" || tree.k === "bool") read.is = tree;
    }
    return read;
  }

  // The area a table's node stands for in `place`: a ref node, or a word why it cannot be told.
  function tableArea(node, place) {
    if (node.typed) return "table"; // Table[@x] is a person's word: a file says Table[[#This Row],[x]], and Excel reads the other as #REF!
    let table = node.table === "" ? null : byTable.get(folded(node.table));
    if (node.table === "") table = [...byTable.values()].find((each) => each.sheet === place.sheet && place.row >= each.area[0] && place.row <= each.area[2] && place.col >= each.area[1] && place.col <= each.area[3]);
    if (!table) return "table";
    const [top, left, bottom, right] = table.area;
    let c1 = left;
    let c2 = right;
    if (node.cols) {
      const from = table.at.get(folded(node.cols[0]));
      const to = table.at.get(folded(node.cols[1]));
      if (from === undefined || to === undefined) return "table";
      c1 = left + Math.min(from, to);
      c2 = left + Math.max(from, to);
    }
    if (c2 > right) return "table";
    const fixed = { sheet: null, to: null, book: "", whole: null, ranged: true, s: table.sheet, c1, c2, ac1: true, ac2: true };
    if (node.rows.has("this")) {
      if (node.rows.size > 1) return "table";
      return { k: "ref", ...fixed, r1: place.row, r2: place.row, ar1: false, ar2: false, ofTable: [top + table.header, bottom - table.totals] };
    }
    const data = [top + table.header, bottom - table.totals];
    let rows = [Infinity, -Infinity];
    const add = (from, to) => (rows = [Math.min(rows[0], from), Math.max(rows[1], to)]);
    if (node.rows.has("all")) add(top, bottom);
    if (node.rows.has("data")) add(...data);
    if (node.rows.has("headers")) {
      if (!table.header) return "table";
      add(top, top);
    }
    if (node.rows.has("totals")) {
      if (!table.totals) return "table";
      add(bottom, bottom);
    }
    if (rows[1] < rows[0]) return "table"; // a table of no rows
    return { k: "ref", ...fixed, r1: rows[0], r2: rows[1], ar1: true, ar2: true };
  }

  /**
   * What formula `parsed` (parseFormula's) in cell `place` ({ sheet, row, col }) reads: { reads: [{ s, r1, c1, r2, c2, fixed }] (areas
   * as this cell sees them, corners as written; `fixed` of fixedOf: a shared formula's other cells are moved by it), unclear (null,
   * or why: "sheet", "sheets", "name", "table", "range", "function"), volatile, counts (the workbook's sheets, volatile too), external }. The nodes get what they stand for: a ref
   * `s` (its sheet's index), a name and a table `is` (a ref node or a literal, or null): areaNode() reads it.
   */
  function bind(parsed, place, deep = 0) {
    const reads = [];
    let unclear = null;
    let volatile = false;
    let counts = false;
    let external = false;
    const vague = (why) => (unclear ??= why);
    const add = (ref) => reads.push({ s: ref.s, r1: ref.r1, c1: ref.c1, r2: ref.r2, c2: ref.c2, fixed: fixedOf(ref) });
    for (const ref of parsed.refs) {
      if (ref.book !== "") {
        ref.s = -1;
        external = true;
        continue;
      }
      ref.s = ref.sheet === null ? place.sheet : sheetOf(ref.sheet);
      if (ref.to !== null) vague("sheets");
      else if (ref.s < 0) vague("sheet");
      else add(ref);
    }
    for (const node of parsed.names) {
      node.is = null;
      if (node.book !== "") {
        external = true;
        continue;
      }
      if (/^_xlpm\./i.test(node.name)) continue; // a LET's or a LAMBDA's own name: it stands for what is written beside it
      let sheet = place.sheet;
      if (node.sheet !== null && node.sheet !== "") {
        sheet = sheetOf(node.sheet);
        if (sheet < 0) {
          vague("sheet");
          continue;
        }
      }
      const entry = nameOf(node.name, sheet);
      if (!entry) {
        vague("name"); // a table's name alone too: a file writes its rows Table[], and Table is #NAME? to Excel
        continue;
      }
      const read = readName(entry, deep);
      reads.push(...read.reads);
      if (read.unclear) vague(read.unclear);
      volatile ||= read.volatile;
      counts ||= read.counts;
      external ||= read.external;
      node.is = read.is;
    }
    for (const node of parsed.tables) {
      const area = tableArea(node, place);
      node.is = typeof area === "string" ? null : area;
      if (node.is) add(node.is);
      else vague(area);
    }
    for (const name of parsed.calls) {
      if (VOLATILE.has(name)) volatile = true;
      if (COUNTS.has(name)) counts = true;
      if (UNCLEAR.has(name)) vague("function");
      else if (!builtin(name)) {
        const entry = nameOf(name, place.sheet); // a name that is a LAMBDA, called
        if (!entry) {
          vague("function");
          continue;
        }
        const read = readName(entry, deep);
        reads.push(...read.reads);
        if (read.unclear) vague(read.unclear);
        volatile ||= read.volatile;
        counts ||= read.counts;
        external ||= read.external;
      }
    }
    if (parsed.ranges || [...parsed.calls].some((name) => STRETCHED.has(name))) {
      walk(parsed.tree, (node) => {
        if (node.k === "range") {
          const area = areaNode(node);
          if (area) add(area);
          else vague("range");
        } else if (node.k === "fn" && STRETCHED.has(node.name) && node.args.length === 3 && node.args[2].k !== "none") {
          const size = sizeOf(node.args[node.name === "LOOKUP" ? 1 : 0]);
          const last = areaNode(node.args[2]);
          if (!last || !size) {
            // a range worked out: any size, anywhere (an array written out reads no cell)
            if (node.args[2].k !== "array") vague("range");
            return;
          }
          const [down, over] = size;
          const length = Math.max(down, over);
          if (node.name === "LOOKUP") {
            add(stretched(last, length, Math.abs(last.c2 - last.c1)));
            add(stretched(last, Math.abs(last.r2 - last.r1), length));
          } else add(stretched(last, down, over));
        }
      });
    }
    return { reads, unclear, volatile, counts, external };
  }

  return { sheetOf, bind, sheets: sheets.length };
}

const LAST = { r: 1048575, c: 16383 };
// How far area `ref` goes past its first row or column: to the sheet's end where a corner is fixed and the other is not (its size is
// then another one in every cell of a shared formula).
const stretch = (ref, way) => (ref[`a${way}1`] !== ref[`a${way}2`] ? LAST[way] : Math.abs(ref[`${way}2`] - ref[`${way}1`]));
// How far what `node` makes goes past its first row and column at most, or null when that cannot be told: an area's own size; of a
// calculation over areas (LOOKUP(1,0/(A1:A9="x"),B1:B9)) the largest of them, where nothing in it makes an array of another size.
function sizeOf(node) {
  let size = [0, 0];
  walk(node, (each) => {
    if (!size) return;
    const area = areaNode(each);
    if (area) size = [Math.max(size[0], stretch(area, "r")), Math.max(size[1], stretch(area, "c"))];
    else if (each.k === "array") size = [Math.max(size[0], each.rows.length - 1), Math.max(size[1], ...each.rows.map((row) => row.length - 1))];
    else if (!["num", "str", "bool", "err", "none", "par", "un", "bin", "pct"].includes(each.k) && !(each.k === "fn" && SAME_SIZE.has(each.name)) && !(each.k === "name" && each.is)) size = null;
  });
  return size;
}
// Area `ref` from its first cell, `down` rows and `over` columns more.
function stretched(ref, down, over) {
  const r1 = Math.min(ref.r1, ref.r2);
  const c1 = Math.min(ref.c1, ref.c2);
  const mixed = ref.ar1 !== ref.ar2 || ref.ac1 !== ref.ac2;
  const long = (from, by, last) => (from + by > last ? { to: last, end: true } : { to: from + by, end: false });
  const r = long(mixed ? 0 : r1, mixed ? LAST.r : down, LAST.r);
  const c = long(mixed ? 0 : c1, mixed ? LAST.c : over, LAST.c);
  // to the sheet's end: from its first row or column too, and fixed, so that no cell of a shared formula sees less
  return { s: ref.s, r1: r.end ? 0 : r1, r2: r.to, c1: c.end ? 0 : c1, c2: c.to, ar1: r.end || mixed || ref.ar1, ar2: r.end || mixed || ref.ar2, ac1: c.end || mixed || ref.ac1, ac2: c.end || mixed || ref.ac2 };
}

/** The area node `node` stands for, however it is said (an address, a name or a table's part once bound, in brackets, Sheet1!A1:Sheet1!B2): a ref node, or null. */
export function areaNode(node) {
  switch (node.k) {
    case "ref":
      return node.to === null && node.book === "" && node.s >= 0 ? node : null;
    case "par":
      return areaNode(node.a);
    case "name":
    case "table":
      return node.is && node.is.k === "ref" ? node.is : null;
    case "range": {
      if (node.a.k !== "ref" || node.b.k !== "ref") return null;
      const a = areaNode(node.a);
      const b = areaNode(node.b);
      if (!a || !b || a.s !== b.s || a.ranged || b.ranged) return null;
      return { ...a, r2: b.r1, c2: b.c1, ar2: b.ar1, ac2: b.ac1, ranged: true };
    }
    default:
      return null;
  }
}

/** fn(node) of every node of `tree`, whatever its depth. */
export function walk(tree, fn) {
  const left = [tree];
  while (left.length) {
    const node = left.pop();
    fn(node);
    if (node.a) left.push(node.a);
    if (node.b) left.push(node.b);
    if (node.args) left.push(...node.args);
    if (node.list) left.push(...node.list);
  }
}
