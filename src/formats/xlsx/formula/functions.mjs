import { COL_LAST, ROW_LAST } from "../sheet.mjs";
import { areaNode, walk } from "./context.mjs";
import { defineMore } from "./functions-more.mjs";
import { GIVES_CELLS, excelFunction } from "./names.mjs";
import { ERROR, TEXT_MOST, at15, compare, criterion, cut, equal, errorOf, finite, isError, isPattern, numberIn, pattern, plainText, sameText, snapped, textMade, toBool, toNumber, toText, unknown } from "./values.mjs";

// One formula worked out (docs/folders.md "Excel workbooks", "Its formulas"): evaluate(tree, cx), the tree of ./parse.mjs with its
// names bound (./context.mjs). The operators and the functions of FUNCTIONS, each only in the cases tried in Excel; everything else
// throws { unknown: why } (./values.mjs), and so does a case outside those: an array, a spilled range, a union, a wildcard, two
// different errors at once where which one Excel says was not tried. `cx` is the cell and its workbook (./calculate.mjs):
//   sheet, row, col      the cell; `down`, `over` how far it is from the cell whose text it is (a shared formula's)
//   read(s, r, c)        a cell's value; scan(area, fn) fn(value) of each cell of an area that is not blank, row by row
//   used(s)              { rows, cols } of a sheet's cells; date1904
//   totalled             the cells SUBTOTAL goes over (./subtotal.mjs)
//   spend(steps)         told of the work as it is done (a node, a cell looked at; a long text is several): it throws { unknown: "time" }
//                        once the formula has had its time, wherever it is then. Whatever goes over many cells, or works at one long,
//                        says so: read and scan do, and raw() of every node (one worked out twice in each of forty nested ones too)
// A range in the place of one value is the cell of it in the formula's row or column, as Excel reads a formula that is no array's.

/** The cells one formula goes over at most. */
const CELLS_MOST = 2_000_000;
const JOINED_MOST = 100_000;
/** What working at a text once more takes, in steps. */
const weightOf = (value) => (typeof value === "string" ? value.length >> 2 : 0);

class Area {
  constructor(s, r1, c1, r2, c2, made = false) {
    this.s = s;
    this.r1 = r1;
    this.c1 = c1;
    this.r2 = r2;
    this.c2 = c2;
    this.made = made; // a row or a column of INDEX: no single cell is picked from it
  }
  get rows() {
    return this.r2 - this.r1 + 1;
  }
  get cols() {
    return this.c2 - this.c1 + 1;
  }
  cell(row, col) {
    return new Area(this.s, this.r1 + row, this.c1 + col, this.r1 + row, this.c1 + col);
  }
}

/** The value of formula `tree` in cell `cx`: a value, or an error; a blank is 0. Throws { unknown }. */
export function evaluate(tree, cx) {
  try {
    let top = tree;
    while (top.k === "un" && top.op === "+") top = top.a;
    // The formula's last + or -: what the rounding leaves of two numbers that cancel is 0 (only there, never inside).
    if (top.k === "bin" && (top.op === "+" || top.op === "-")) {
      const a = toNumber(scalar(top.a, cx));
      const b = toNumber(scalar(top.b, cx));
      return snapped(a, finite(top.op === "+" ? a + b : a - b));
    }
    const value = scalar(top, cx);
    if (typeof value === "string") return textMade(value);
    return value === null ? 0 : value;
  } catch (thrown) {
    if (isError(thrown)) return thrown;
    throw thrown;
  }
}

/** The names of the functions Gallery calculates. */
export const calculates = (name) => FUNCTIONS.has(name);

// ---------- nodes ----------

const movedTo = (at, fixed, by, last) => {
  const to = fixed ? at : at + by;
  if (to < 0 || to > last) throw unknown("edge");
  return to;
};
// The area an address node stands for in this cell.
function areaOf(ref, cx) {
  const r1 = movedTo(ref.r1, ref.ar1, cx.down, ROW_LAST);
  const r2 = movedTo(ref.r2, ref.ar2, cx.down, ROW_LAST);
  const c1 = movedTo(ref.c1, ref.ac1, cx.over, COL_LAST);
  const c2 = movedTo(ref.c2, ref.ac2, cx.over, COL_LAST);
  if (ref.ofTable && (r1 < ref.ofTable[0] || r1 > ref.ofTable[1])) throw unknown("table");
  return new Area(ref.s, Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2));
}

// What a node is: a value, or the area it stands for (its cells not read yet). An error is thrown.
function raw(node, cx) {
  cx.spend(1);
  switch (node.k) {
    case "num":
      if (node.text.replace(/[eE].*$/, "").replace(".", "").replace(/^0+/, "").length > 15 || !Number.isFinite(node.v) || (node.v === 0 && /^[^eE]*[1-9]/.test(node.text))) throw unknown("digits");
      return node.v;
    case "str":
      if (/_x[0-9A-Fa-f]{4}_/.test(node.v)) throw unknown("escape");
      return node.v;
    case "bool":
      return node.v;
    case "err":
      throw errorOf(node.v);
    case "none":
      return null;
    case "par":
      return raw(node.a, cx);
    case "ref":
    case "range":
    case "table":
    case "name": {
      if (node.k === "name" && node.is && node.is.k !== "ref") return raw(node.is, cx);
      const area = areaNode(node);
      if (!area) throw unknown(node.k === "ref" ? "sheet" : node.k);
      return areaOf(area, cx);
    }
    case "un": {
      const value = scalar(node.a, cx);
      return node.op === "+" ? value : -toNumber(value) || 0;
    }
    case "pct":
      return finite(toNumber(scalar(node.a, cx)) / 100);
    case "bin":
      return operate(node.op, scalar(node.a, cx), () => scalar(node.b, cx));
    case "fn": {
      const known = FUNCTIONS.get(node.name);
      if (!known) throw unknown(node.name);
      if (node.args.length < known.least || node.args.length > known.most) throw unknown("arguments");
      if (node.raw.length !== node.name.length + known.prefix) throw unknown("prefix"); // CONCAT without its _xlfn. is #NAME? to Excel
      return known.work(node.args, cx);
    }
    default:
      throw unknown(node.k); // an array, a union, an intersection, a spilled range
  }
}

// The one value a node is; of a range, the cell in this formula's row or column.
const scalar = (node, cx) => valueOf(raw(node, cx), cx);
function valueOf(got, cx) {
  if (!(got instanceof Area)) return got;
  let [r, c] = [got.r1, got.c1];
  if (got.r1 !== got.r2 || got.c1 !== got.c2) {
    if (cx.within || got.made) throw unknown("array");
    if (got.c1 === got.c2 && cx.row >= got.r1 && cx.row <= got.r2) r = cx.row;
    else if (got.r1 === got.r2 && cx.col >= got.c1 && cx.col <= got.c2) c = cx.col;
    else throw unknown("array");
  }
  const value = cx.read(got.s, r, c);
  if (isError(value)) throw value;
  return value;
}

/** `a` op b(): the first one's error before the second is looked at, as Excel does. */
function operate(op, a, second) {
  switch (op) {
    case "&": {
      const text = toText(a);
      return textMade(text + toText(second()));
    }
    case "=":
      return equal(a, second());
    case "<>":
      return !equal(a, second());
    case "<":
      return compare(a, second()) < 0;
    case ">":
      return compare(a, second()) > 0;
    case "<=":
      return compare(a, second()) <= 0;
    case ">=":
      return compare(a, second()) >= 0;
    default: {
      const x = toNumber(a);
      const y = toNumber(second());
      if (op === "+") return finite(x + y);
      if (op === "-") return finite(x - y);
      if (op === "*") return x === 0 || y === 0 ? 0 : finite(x * y);
      if (op === "/") {
        if (y === 0) throw ERROR.DIV;
        return finite(x / y);
      }
      return power(x, y);
    }
  }
}
function power(x, y) {
  if (x === 0) {
    if (y === 0) throw ERROR.NUM;
    if (y < 0) throw ERROR.DIV;
    return 0;
  }
  if (Number.isInteger(y)) {
    if (Math.abs(y) > 1024) throw unknown("power");
    let result = 1;
    let base = x;
    for (let left = Math.abs(y); left > 0; left = Math.floor(left / 2)) {
      if (left % 2 === 1) result *= base;
      base *= base;
    }
    if (result === 0) {
      if (y < 0) throw ERROR.DIV;
      throw unknown("small");
    }
    return finite(y < 0 ? 1 / result : result);
  }
  // a root: Excel's own power is another number in its last digits than the exact one, but for the square root
  if (x < 0 || y !== 0.5) throw unknown("power");
  return finite(Math.sqrt(x));
}

// ---------- arguments ----------

const areaArgument = (node, cx) => {
  // (what is worked out is an array there, an error in it one of its values: ROWS(A1:A3*1) is 1 of a formula's own cell, or its error's)
  let own = node;
  while (own.k === "par") own = own.a;
  if (!["ref", "range", "table", "name", "fn", "err"].includes(own.k) || (own.k === "fn" && !GIVES_CELLS.has(own.name))) throw unknown("array");
  const got = raw(own, cx);
  if (!(got instanceof Area)) throw unknown("array");
  return got;
};
function holdsArray(node) {
  let found = false;
  walk(node, (each) => (found ||= each.k === "array"));
  return found;
}
// Values of several arguments, each made what is meant: an error of one is the answer, of two different ones is not known.
function take(cx, ...wants) {
  let stopped = null;
  const out = [];
  for (const [node, as = (value) => value] of wants) {
    try {
      out.push(node === undefined ? undefined : as(scalar(node, cx)));
    } catch (thrown) {
      if (!isError(thrown)) throw thrown;
      if (stopped && stopped.error !== thrown.error) throw unknown("errors");
      stopped = thrown;
    }
  }
  if (stopped) throw stopped;
  return out;
}
// The same, where the answer is another one than the argument's error (VLOOKUP says #REF! for a column that is #VALUE!).
const sureOf = (cx, ...wants) => {
  const got = caught(() => take(cx, ...wants));
  if (isError(got)) throw unknown("errors");
  return got;
};
const whole = (value) => Math.trunc(toNumber(value));
const cutOf = (value) => cut(toNumber(value));
// A number where TRUE is none (#VALUE! of some functions, 1 of others).
const counted = (value) => {
  if (typeof value === "boolean") throw unknown("bool");
  return toNumber(value);
};
const letters = (value) => plainText(toText(value));
// `node` for a function that would take several cells there as an array: one cell, or a value.
const single = (node, cx) => {
  if (["ref", "range", "table", "name", "fn", "par"].includes(node.k)) {
    const got = caught(() => raw(node, cx));
    if (got instanceof Area && got.rows * got.cols > 1) throw unknown("array");
  }
  return node;
};
// A value or its error, for the functions that look at one.
function either(node, cx) {
  try {
    return scalar(node, cx);
  } catch (thrown) {
    if (isError(thrown)) return thrown;
    throw thrown;
  }
}
// work(each argument). Of an area the first error is the answer; of several arguments which one it is hangs on what they are (a
// worked out one is said before a cell's): two different ones are not known.
function eachOf(args, work) {
  let stopped = null;
  for (const node of args) {
    try {
      work(node);
    } catch (thrown) {
      if (!isError(thrown)) throw thrown;
      if (stopped && stopped.error !== thrown.error) throw unknown("errors");
      stopped = thrown;
    }
  }
  if (stopped) throw stopped;
}
// The numbers of the arguments of SUM and its like, in their order: of an area those that are numbers, of a value what it is as one.
const numbers = (args, cx, fn) => eachOf(args, (node) => {
  const got = raw(node, cx);
  if (got instanceof Area) {
    cx.scan(got, (value) => {
      if (typeof value === "number") fn(value);
      else if (isError(value)) throw value;
    });
  } else fn(toNumber(got)); // a blank VLOOKUP or IFERROR gives is a value: 0, and counted
});
// The same, from the least to the largest.
const sorted = (args, cx) => {
  const out = [];
  numbers(args, cx, (value) => {
    if (out.push(value) > CELLS_MOST) throw unknown("large");
  });
  return Float64Array.from(out).sort();
};
// SUM's: what the last number added leaves of numbers that cancel is 0.
function added(args, cx) {
  let sum = 0;
  let before = 0;
  let count = 0;
  numbers(args, cx, (value) => {
    before = sum;
    sum += value;
    count += 1;
  });
  return { sum: count > 1 ? snapped(before, finite(sum)) : finite(sum), count };
}
const average = (sum, count) => {
  if (count === 0) throw ERROR.DIV;
  return finite(sum / count);
};

// The cells of an area by their place in it.
const placed = (area, cx) => (row, col) => cx.read(area.s, area.r1 + row, area.c1 + col);
// The cells of its first column (`down`) or row, each held to `key`.
const along = (area, cx, down, key) => {
  const at = placed(area, cx);
  const weight = weightOf(key);
  return (i) => {
    cx.spend(weight);
    return down ? at(i, 0) : at(0, i);
  };
};
// The rows and columns of `areas` in which one of them may hold a cell: past them every one is blank.
function reach(areas, cx) {
  let [rows, cols] = [0, 0];
  for (const area of areas) {
    const used = cx.used(area.s);
    rows = Math.max(rows, Math.min(area.r2, used.rows - 1) - area.r1 + 1);
    cols = Math.max(cols, Math.min(area.c2, used.cols - 1) - area.c1 + 1);
  }
  if (rows * cols > CELLS_MOST) throw unknown("large");
  return [rows, cols];
}
// SUMIFS and its like: fn(row, col) of each place where every criterion is met; → how many places past the cells meet them too.
function meeting(pairs, cx, fn) {
  const tests = pairs.map(([range, asked]) => {
    const area = areaArgument(range, cx);
    const wanted = either(asked, cx);
    return { area, test: criterion(wanted), weight: weightOf(wanted) };
  });
  const { rows: high, cols: wide } = tests[0].area;
  if (tests.some(({ area }) => area.rows !== high || area.cols !== wide)) throw ERROR.VALUE;
  const [rows, cols] = reach(tests.map(({ area }) => area), cx);
  const reads = tests.map(({ area, test, weight }) => ({ at: placed(area, cx), test, weight }));
  const meets = (row, col) => reads.every(({ at, test, weight }) => {
    cx.spend(weight);
    return test(at(row, col));
  });
  for (let row = 0; row < rows; row += 1) for (let col = 0; col < cols; col += 1) if (meets(row, col)) fn(row, col);
  return tests.every(({ test }) => test.blank) ? high * wide - rows * cols : 0;
}
const paired = (args) => {
  if (args.length % 2 !== 0) throw unknown("arguments");
  return Array.from({ length: args.length / 2 }, (_, at) => [args[2 * at], args[2 * at + 1]]);
};
// The numbers of area `from` at the places that meet the criteria, added up in the order of the rows.
function picked(from, pairs, cx) {
  let sum = 0;
  let count = 0;
  let stopped = null;
  const at = placed(from, cx);
  meeting(pairs, cx, (row, col) => {
    const value = at(row, col);
    if (isError(value)) {
      if (stopped && stopped.error !== value.error) throw unknown("errors");
      stopped = value;
    } else if (typeof value === "number") {
      sum += value;
      count += 1;
    }
  });
  if (stopped) throw stopped;
  return { sum: finite(sum), count };
}
// SUMIF's last range: its first cell, as large as the first range.
function resized(node, range, cx) {
  if (node === undefined) return range;
  const area = areaArgument(node, cx);
  if (area.r1 + range.rows - 1 > ROW_LAST || area.c1 + range.cols - 1 > COL_LAST) throw unknown("edge");
  return new Area(area.s, area.r1, area.c1, area.r1 + range.rows - 1, area.c1 + range.cols - 1);
}

// ---------- looking up ----------

const keyOf = (value) => {
  if (typeof value === "string" && value.length > 255) throw unknown("long");
  return value === null ? 0 : value;
};
// The place of `key` among the `count` cells at(i), the first that is the same: numbers the same to their last digit.
function exactly(key, count, at, patterns = true) {
  if (patterns && typeof key === "string" && isPattern(key)) {
    const fits = pattern(key);
    for (let i = 0; i < count; i += 1) {
      const value = at(i);
      if (typeof value === "string" && fits(value)) return i;
    }
    return -1;
  }
  for (let i = 0; i < count; i += 1) {
    const value = at(i);
    if (typeof value !== typeof key || value === null || isError(value)) continue;
    if (typeof key === "string" ? sameText(value, key) : value === key) return i;
    if (typeof key === "number" && at15(value) === at15(key)) throw unknown("digits");
  }
  return -1;
}
// The last of the cells that is not past `key`, in a list in order (`way` 1 up, -1 down): one that is not in order, or that holds
// another kind of value among its cells, is not known.
function nearest(key, count, at, way) {
  let found = -1;
  let last = null;
  let ended = false;
  for (let i = 0; i < count; i += 1) {
    const value = at(i);
    if (value === null) {
      ended = true;
      continue;
    }
    if (ended || typeof value !== typeof key) throw unknown("order");
    if (last !== null && compare(last, value) * way > 0) throw unknown("order");
    last = value;
    const side = compare(value, key) * way;
    if (side < 0 || side === 0) {
      if (side === 0 && way < 0 && found >= 0 && compare(at(found), key) === 0) continue; // down: the first that is the same
      found = i;
    }
  }
  return found;
}
function lookUp(args, cx, down) {
  const [keyNode, tableNode, indexNode, modeNode] = args;
  const [key] = take(cx, [keyNode, keyOf]);
  const [index, near] = sureOf(cx, [indexNode, cutOf], [modeNode ?? { k: "bool", v: true }, toBool]);
  const table = areaArgument(tableNode, cx);
  const [rows, cols] = reach([down ? new Area(table.s, table.r1, table.c1, table.r2, table.c1) : new Area(table.s, table.r1, table.c1, table.r1, table.c2)], cx);
  const at = placed(table, cx);
  const cell = along(table, cx, down, key);
  const found = near ? nearest(key, down ? rows : cols, cell, 1) : exactly(key, down ? rows : cols, cell);
  if (found < 0) throw ERROR.NA;
  if (index < 1) throw ERROR.VALUE;
  if (index > (down ? table.cols : table.rows)) throw ERROR.REF;
  // the cell's value, not the cell: MAX(VLOOKUP(…)) of a text is an error, as MAX(INDEX(…)) of one is not
  return ok(down ? at(found, index - 1) : at(index - 1, found));
}

// ---------- arrays, inside SUMPRODUCT ----------

// What a node is there: { rows, cols, at(row, col) (a value or an error; one of a single row or column stands for all of them), areas
// (the ranges it is worked out of) }.
function arrayOf(node, cx) {
  const one = (value) => {
    const weight = weightOf(value);
    return { rows: 1, cols: 1, areas: [], at: () => (weight && cx.spend(weight), value) };
  };
  switch (node.k) {
    case "par":
      return arrayOf(node.a, cx);
    case "un":
    case "pct": {
      const a = arrayOf(node.a, cx);
      const work = node.k === "pct" ? (value) => finite(toNumber(value) / 100) : node.op === "+" ? (value) => value : (value) => -toNumber(value) || 0;
      return { ...a, at: (row, col) => caught(() => work(ok(a.at(row, col)))) };
    }
    case "bin": {
      const a = arrayOf(node.a, cx);
      const b = arrayOf(node.b, cx);
      const fits = (x, y) => x === y || x === 1 || y === 1;
      if (!fits(a.rows, b.rows) || !fits(a.cols, b.cols)) throw unknown("array");
      return { rows: Math.max(a.rows, b.rows), cols: Math.max(a.cols, b.cols), areas: [...a.areas, ...b.areas], at: (row, col) => caught(() => operate(node.op, ok(a.at(row, col)), () => ok(b.at(row, col)))) };
    }
    default: {
      let got;
      try {
        got = raw(node, { ...cx, within: true });
      } catch (thrown) {
        if (isError(thrown)) return one(thrown);
        throw thrown;
      }
      if (!(got instanceof Area)) return one(got);
      const at = placed(got, cx);
      return { rows: got.rows, cols: got.cols, areas: [got], area: got, at: (row, col) => at(got.rows === 1 ? 0 : row, got.cols === 1 ? 0 : col) };
    }
  }
}
const ok = (value) => {
  if (isError(value)) throw value;
  return value;
};
const caught = (work) => {
  try {
    return work();
  } catch (thrown) {
    if (isError(thrown)) return thrown;
    throw thrown;
  }
};
function sumProduct(args, cx) {
  const lists = args.map((node) => arrayOf(node, cx));
  const { rows, cols } = lists[0];
  if (lists.some((list) => list.rows !== rows || list.cols !== cols)) {
    // of other sizes: #VALUE!, but an error in one of them is said first
    for (const list of lists) for (let row = 0; row < Math.min(list.rows, 1000); row += 1) for (let col = 0; col < Math.min(list.cols, 100); col += 1) if (isError(list.at(row, col))) throw unknown("errors");
    if (lists.some((list) => list.rows > 1000 || list.cols > 100)) throw unknown("large");
    throw ERROR.VALUE;
  }
  if (rows === 1 && cols === 1 && lists.some((list) => typeof list.at(0, 0) !== "number" && !isError(list.at(0, 0)))) throw unknown("array");
  // past the cells of its ranges an area is blank and adds nothing; what is worked out of blanks may: every row there is the same, and
  // the first of them says whether they add anything ((A:A=1)*C:C is a million rows of nothing)
  let [high, wide] = [rows, cols];
  let blank = Infinity;
  if (lists.every((list) => list.area)) [high, wide] = reach(lists.map((list) => list.area), cx);
  else [blank] = reach(lists.flatMap((list) => list.areas), cx);
  if (Math.min(high, blank + 1) * wide > CELLS_MOST) throw unknown("large");
  let sum = 0;
  let stopped = null;
  for (let row = 0; row < high; row += 1) {
    let adds = false;
    for (let col = 0; col < wide; col += 1) {
      let product = 1;
      for (const list of lists) {
        const value = list.at(row, col);
        if (isError(value)) {
          if (stopped && stopped.error !== value.error) throw unknown("errors");
          stopped = value;
        }
        product *= typeof value === "number" ? value : 0;
      }
      sum += product;
      adds ||= product !== 0;
    }
    if (row < blank) continue;
    if (!adds) {
      // (none of the rows left is one an array may have taken)
      for (const area of lists.flatMap((list) => list.areas)) if (area.rows > blank) cx.scan(new Area(area.s, area.r1 + blank, area.c1, area.r2, area.c2), () => {});
      break;
    }
    if (high * wide > CELLS_MOST) throw unknown("large");
  }
  if (stopped) throw stopped;
  return finite(sum);
}

// ---------- dates ----------

const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);
const LAST_DAY = 2_958_465; // 9999-12-31
/** A day's number, whole. */
function dayIn(number, cx) {
  if (cx.date1904) throw unknown("1904");
  if (number < 0 || number >= LAST_DAY + 1) throw ERROR.NUM;
  return Math.floor(number);
}
/** Its year, month (0 is January) and day. Excel's first two months: a blank is January 0 1900, 60 the February 29 there never was. */
function dateOf(number, cx) {
  const day = dayIn(number, cx);
  if (day < 61) return day < 32 ? [1900, 0, day] : [1900, 1, day - 31];
  const date = new Date(EPOCH + day * DAY);
  return [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
}
function dayOf(year, month, day, cx) {
  if (cx.date1904) throw unknown("1904");
  const number = Math.round((Date.UTC(year, month, day) - EPOCH) / DAY);
  if (!Number.isFinite(number) || number > LAST_DAY) throw ERROR.NUM;
  if (number < 61 || Date.UTC(year, month, 1) < EPOCH + 61 * DAY) throw unknown("1900");
  return number;
}
const small = (number) => {
  if (Math.abs(number) > 30_000) throw unknown("large");
  return number;
};
function monthsOn(args, cx, work) {
  // (of an area as it stands these take no cell: #VALUE!, which Gallery leaves to Excel)
  const [number, months] = take(cx, [single(args[0], cx), counted], [single(args[1], cx), (value) => Math.trunc(counted(value))]);
  if (number >= 0 && number < 61) throw unknown("1900");
  if (months === 0 && raw(args[1], cx) === null) throw unknown("arguments"); // EDATE(A1,), left out, is #N/A to Excel
  return work(dateOf(number, cx), small(months));
}

// ---------- rounding: at 15 digits first, then again once moved, as Excel's results are ----------

function rounded(number, digits, how) {
  if (Math.abs(digits) > 20) throw unknown("digits");
  if (number === 0) return 0;
  const moved = Number(`${at15(Math.abs(number))}e${digits}`.replace(/e([+-]?\d+)e([+-]?\d+)$/, (_, a, b) => `e${Number(a) + Number(b)}`));
  if (!Number.isFinite(moved)) throw unknown("digits");
  const result = Number(`${how(at15(moved))}e${-digits}`.replace(/e([+-]?\d+)e([+-]?\d+)$/, (_, a, b) => `e${Number(a) + Number(b)}`));
  return finite(number < 0 ? -result : result);
}
const rounding = (how, cutAs = whole) => (args, cx) => {
  const [number, digits] = take(cx, [args[0], toNumber], [args[1] ?? { k: "num", v: 0, text: "0" }, cutAs]);
  return rounded(number, digits, how);
};

// ---------- the functions ----------

const FUNCTIONS = new Map();
const define = (name, least, most, work) => FUNCTIONS.set(name, { least, most, work, prefix: excelFunction(name)?.prefix?.length ?? 0 });
const of = (name, as, work) => define(name, 1, 1, ([node], cx) => work(as(scalar(node, cx)), cx));

define("SUM", 1, 255, (args, cx) => added(args, cx).sum);
define("AVERAGE", 1, 255, (args, cx) => {
  const { sum, count } = added(args, cx);
  return average(sum, count);
});
define("PRODUCT", 1, 255, (args, cx) => {
  if (args.some((node) => node.k === "none")) throw unknown("arguments");
  let product = null;
  numbers(args, cx, (value) => (product = (product ?? 1) * value));
  return product === null ? 0 : finite(product);
});
const furthest = (past) => (args, cx) => {
  let found = null;
  numbers(args, cx, (value) => {
    if (found === null || past(value, found)) found = value;
  });
  return found ?? 0;
};
define("MIN", 1, 255, furthest((value, least) => value < least));
define("MAX", 1, 255, furthest((value, most) => value > most));
define("MEDIAN", 1, 255, (args, cx) => {
  const list = sorted(args, cx);
  if (list.length === 0) throw ERROR.NUM;
  const half = list.length >> 1;
  return list.length % 2 ? list[half] : finite((list[half - 1] + list[half]) / 2);
});
const ranked = (way) => (args, cx) => {
  const [place] = take(cx, [args[1], toNumber]);
  const list = sorted([args[0]], cx);
  if (place < 1 || place > list.length) throw ERROR.NUM;
  if (way < 0 && place % 1 > 0 && place % 1 < 1e-9) throw unknown("digits"); // counted from the other end, its last digits are lost
  return way < 0 ? list[list.length - Math.ceil(place)] : list[Math.floor(place) - 1];
};
define("LARGE", 2, 2, ranked(-1));
define("SMALL", 2, 2, ranked(1));
define("COUNT", 1, 255, (args, cx) => {
  let count = 0;
  for (const node of args) {
    let got;
    try {
      got = raw(node, cx);
    } catch (thrown) {
      if (!isError(thrown)) throw thrown;
      continue;
    }
    if (got instanceof Area) cx.scan(got, (value) => (count += typeof value === "number" ? 1 : 0));
    else if (typeof got !== "string" || numberIn(got) !== null) count += 1;
  }
  return count;
});
define("COUNTA", 1, 255, (args, cx) => {
  let count = 0;
  for (const node of args) {
    let got = null;
    try {
      got = raw(node, cx);
    } catch (thrown) {
      if (!isError(thrown)) throw thrown;
      if (holdsArray(node)) throw unknown("array"); // (as many errors as the array has places)
    }
    if (got instanceof Area) cx.scan(got, () => (count += 1));
    else count += 1;
  }
  return count;
});
define("COUNTBLANK", 1, 1, ([node], cx) => {
  const area = areaArgument(node, cx);
  let count = area.rows * area.cols;
  cx.scan(area, (value) => (count -= value === "" ? 0 : 1));
  return count;
});
define("SUMPRODUCT", 1, 255, sumProduct);
define("SUMIF", 2, 3, ([range, asked, from], cx) => {
  const area = areaArgument(range, cx);
  return picked(resized(from, area, cx), [[range, asked]], cx).sum;
});
define("AVERAGEIF", 2, 3, ([range, asked, from], cx) => {
  const area = areaArgument(range, cx);
  const { sum, count } = picked(resized(from, area, cx), [[range, asked]], cx);
  return average(sum, count);
});
const pickedAll = ([from, ...rest], cx) => {
  const area = areaArgument(from, cx);
  const pairs = paired(rest);
  const first = areaArgument(pairs[0][0], cx);
  if (first.rows !== area.rows || first.cols !== area.cols) throw ERROR.VALUE;
  return picked(area, pairs, cx);
};
define("SUMIFS", 3, 255, (args, cx) => pickedAll(args, cx).sum);
define("AVERAGEIFS", 3, 255, (args, cx) => {
  const { sum, count } = pickedAll(args, cx);
  return average(sum, count);
});
const countMeeting = (args, cx) => {
  let count = 0;
  const past = meeting(paired(args), cx, () => (count += 1));
  return count + past;
};
define("COUNTIF", 2, 2, countMeeting);
define("COUNTIFS", 2, 254, countMeeting);

define("TRUE", 0, 0, () => true);
define("FALSE", 0, 0, () => false);
define("IF", 2, 3, ([asked, then, other], cx) => {
  const chosen = toBool(scalar(asked, cx)) ? then : other;
  return chosen === undefined ? false : raw(chosen, cx);
});
define("IFS", 2, 254, (args, cx) => {
  for (const [asked, then] of paired(args)) if (toBool(scalar(asked, cx))) return raw(then, cx);
  throw ERROR.NA;
});
const guarded = (caughtBy) => ([node, instead], cx) => {
  const value = either(node, cx);
  return isError(value) && caughtBy(value) ? raw(instead, cx) : ok(value);
};
define("IFERROR", 2, 2, guarded(() => true));
define("IFNA", 2, 2, guarded((value) => value.error === ERROR.NA.error));
const logic = (start, join) => (args, cx) => {
  let result = start;
  let seen = false;
  const add = (value) => {
    seen = true;
    result = join(result, value);
  };
  eachOf(args, (node) => {
    const got = raw(node, cx);
    if (got instanceof Area) {
      cx.scan(got, (value) => {
        if (isError(value)) throw value;
        if (typeof value !== "string") add(toBool(value));
      });
    } else if (typeof got !== "string") add(toBool(got));
    else if (/true|false|真|假/i.test(got)) throw unknown("bool"); // another text is passed over
  });
  if (!seen) throw ERROR.VALUE;
  return result;
};
define("AND", 1, 255, logic(true, (a, b) => a && b));
define("OR", 1, 255, logic(false, (a, b) => a || b));
of("NOT", toBool, (value) => !value);
define("CHOOSE", 2, 255, ([place, ...list], cx) => {
  const at = whole(scalar(place, cx));
  if (at < 1 || at > list.length) throw ERROR.VALUE;
  return raw(list[at - 1], cx);
});

define("VLOOKUP", 3, 4, (args, cx) => lookUp(args, cx, true));
define("HLOOKUP", 3, 4, (args, cx) => lookUp(args, cx, false));
const blankKey = (node, cx) => scalar(node, cx) === null;
const oneLine = (area) => {
  if (area.rows > 1 && area.cols > 1) throw unknown("array");
  return area.rows > 1 || area.cols === 1;
};
define("XLOOKUP", 3, 6, ([keyNode, inNode, fromNode, instead, mode, order], cx) => {
  const [key, asked, way] = take(cx, [keyNode, keyOf], [mode ?? { k: "num", v: 0, text: "0" }, toNumber], [order ?? { k: "num", v: 1, text: "1" }, toNumber]);
  single(keyNode, cx);
  if (asked !== 0 || way !== 1) throw unknown("arguments");
  if (blankKey(keyNode, cx)) throw unknown("blank"); // it finds the blank cells, as no other lookup does
  const list = areaArgument(inNode, cx);
  const from = areaArgument(fromNode, cx);
  const down = oneLine(list);
  if (oneLine(from) !== down && list.rows * list.cols > 1) throw unknown("array");
  if (list.rows * list.cols !== from.rows * from.cols) throw ERROR.VALUE;
  const [rows, cols] = reach([list], cx);
  const found = exactly(key, down ? rows : cols, along(list, cx, down, key), false);
  if (found >= 0) return down ? from.cell(found, 0) : from.cell(0, found);
  if (instead === undefined || instead.k === "none") throw ERROR.NA;
  return raw(instead, cx);
});
define("MATCH", 2, 3, ([keyNode, inNode, modeNode], cx) => {
  caught(() => areaArgument(inNode, cx)); // (no area at all: not known, whatever the others are)
  const [key, mode] = take(cx, [keyNode, keyOf], [modeNode ?? { k: "num", v: 1, text: "1" }, toNumber]);
  const list = areaArgument(inNode, cx);
  if (list.rows > 1 && list.cols > 1) throw ERROR.NA;
  if (![1, 0, -1].includes(mode)) throw unknown("arguments");
  const down = list.rows > 1 || list.cols === 1;
  const [rows, cols] = reach([list], cx);
  const cell = along(list, cx, down, key);
  const found = mode === 0 ? exactly(key, down ? rows : cols, cell) : nearest(key, down ? rows : cols, cell, mode);
  if (found < 0) throw ERROR.NA;
  return found + 1;
});
define("INDEX", 2, 3, ([from, rowNode, colNode], cx) => {
  const area = areaArgument(from, cx);
  let [row, col] = take(cx, [rowNode, cutOf], [colNode, cutOf]);
  if (col === undefined) {
    if (area.rows === 1) [row, col] = [1, row];
    else if (area.cols === 1) col = 1;
    else throw unknown("array");
  }
  if (row < 0 || col < 0) throw ERROR.VALUE;
  if (row > area.rows || col > area.cols) throw ERROR.REF;
  if (row > 0 && col > 0) return area.cell(row - 1, col - 1);
  const [r1, r2] = row === 0 ? [area.r1, area.r2] : [area.r1 + row - 1, area.r1 + row - 1];
  const [c1, c2] = col === 0 ? [area.c1, area.c2] : [area.c1 + col - 1, area.c1 + col - 1];
  return new Area(area.s, r1, c1, r2, c2, true);
});
// Of several rows it is a list of them inside SUMPRODUCT, not the first.
const placeOf = (first, count) => ([node], cx) => {
  if (!node) return cx[first === "r1" ? "row" : "col"] + 1;
  const area = areaArgument(node, cx);
  if (cx.within && area[count] > 1) throw unknown("array");
  return area[first] + 1;
};
define("ROW", 0, 1, placeOf("r1", "rows"));
define("COLUMN", 0, 1, placeOf("c1", "cols"));
define("ROWS", 1, 1, ([node], cx) => areaArgument(node, cx).rows);
define("COLUMNS", 1, 1, ([node], cx) => areaArgument(node, cx).cols);

define("ROUND", 2, 2, rounding(Math.round, (value) => Math.sign(toNumber(value)) * cut(Math.abs(toNumber(value)))));
define("ROUNDUP", 2, 2, rounding(Math.ceil));
define("ROUNDDOWN", 2, 2, rounding(Math.floor));
define("TRUNC", 1, 2, rounding(Math.floor));
of("INT", toNumber, (number) => finite(Math.floor(at15(number))));
of("ABS", toNumber, Math.abs);
of("SIGN", toNumber, Math.sign);
of("SQRT", toNumber, (number) => {
  if (number < 0) throw ERROR.NUM;
  return Math.sqrt(number);
});
define("PI", 0, 0, () => Math.PI);
define("MOD", 2, 2, (args, cx) => {
  const [number, by] = take(cx, [args[0], toNumber], [args[1], toNumber]);
  if (by === 0) throw ERROR.DIV;
  if (Math.abs(number / by) >= 1e12) throw unknown("large");
  const rest = number % by;
  return finite(rest !== 0 && rest < 0 !== by < 0 ? rest + by : rest);
});
define("POWER", 2, 2, (args, cx) => power(...take(cx, [args[0], toNumber], [args[1], toNumber])));

of("LEN", letters, (text) => text.length);
// How many letters, or where from: past what a text may hold is another case.
const place = (value) => {
  const number = toNumber(value);
  if (number > 32_767) throw unknown("large");
  if (number < 0 && number > -1e-6) throw unknown("digits"); // too few to LEFT, none to REPLACE
  return number < 0 ? -1 : cut(number); // -0.5 letters are too few too
};
const plainPlace = (value) => (place(value), Math.max(-1, Math.floor(toNumber(value))));
const lengthOf = (node) => [node ?? { k: "num", v: 1, text: "1" }, place];
define("LEFT", 1, 2, ([node, count], cx) => {
  const [text, most] = take(cx, [node, letters], lengthOf(count));
  if (most < 0) throw ERROR.VALUE;
  return text.slice(0, most);
});
define("RIGHT", 1, 2, ([node, count], cx) => {
  const [text, most] = take(cx, [node, letters], lengthOf(count));
  if (most < 0) throw ERROR.VALUE;
  return most >= text.length ? text : text.slice(text.length - most);
});
define("MID", 3, 3, (args, cx) => {
  const [text, from, count] = take(cx, [args[0], letters], [args[1], plainPlace], [args[2], plainPlace]);
  if (from < 1 || count < 0) throw ERROR.VALUE;
  return text.slice(from - 1, from - 1 + count);
});
of("TRIM", (value) => {
  const text = letters(value);
  if (/[\u1680\u2000-\u200a\u202f\u205f\u3000]/.test(text)) throw unknown("characters"); // "　" is cut off too in a Chinese Excel
  return text;
}, (text) => text.replace(/ +/g, " ").replace(/^ | $/g, ""));
const cased = (text) => {
  if (!/^[\x00-\x7f\u3000-\u9fff\uff00-\uff20]*$/.test(text)) throw unknown("characters");
  return text;
};
of("UPPER", letters, (text) => cased(text).toUpperCase());
of("LOWER", letters, (text) => cased(text).toLowerCase());
define("CONCATENATE", 1, 255, (args, cx) => textMade(args.map((node) => toText(scalar(node, cx))).join("")));
// Texts put together: too long as soon as they are (a sheet of long ones is more than the memory holds).
const together = () => {
  const parts = [];
  let length = 0;
  return {
    add(text) {
      length += text.length;
      if (length > TEXT_MOST) throw unknown("long");
      parts.push(text);
    },
    by(between) {
      if (length + between.length * Math.max(0, parts.length - 1) > TEXT_MOST) throw unknown("long");
      return parts.join(between);
    },
  };
};
define("CONCAT", 1, 255, (args, cx) => {
  const parts = together();
  eachOf(args, (node) => {
    const got = raw(node, cx);
    if (got instanceof Area) cx.scan(got, (value) => parts.add(toText(value)));
    else parts.add(toText(got));
  });
  return parts.by("");
});
define("TEXTJOIN", 3, 255, ([between, skipping, ...rest], cx) => {
  if (skipping.k === "none") throw unknown("arguments");
  let [by, skip] = ["", true];
  const parts = together();
  const add = (value) => {
    const text = toText(value);
    if (!skip || text !== "") parts.add(text);
  };
  eachOf([null, ...rest], (node) => {
    if (node === null) {
      [by, skip] = take(cx, [single(between, cx), toText], [single(skipping, cx), toBool]);
      return;
    }
    const got = raw(node, cx);
    if (!(got instanceof Area)) add(got);
    else if (skip) cx.scan(got, add);
    else {
      if (got.rows * got.cols > JOINED_MOST) throw unknown("large");
      const at = placed(got, cx);
      for (let row = 0; row < got.rows; row += 1) for (let col = 0; col < got.cols; col += 1) add(at(row, col));
    }
  });
  return parts.by(by);
});
define("FIND", 2, 3, ([what, node, start], cx) => {
  const [sought, text, from] = take(cx, [what, letters], [node, letters], lengthOf(start));
  if (from < 1 || from > text.length + 1) throw ERROR.VALUE;
  const at = text.indexOf(sought, from - 1);
  if (at < 0) throw ERROR.VALUE;
  return at + 1;
});
define("SUBSTITUTE", 3, 4, ([node, what, instead, which], cx) => {
  const [text, old, made, nth] = take(cx, [node, letters], [what, letters], [instead, letters], [which, (value) => cut(counted(value))]);
  if (nth !== undefined && nth < 1) throw ERROR.VALUE;
  if (old === "") return text;
  if (nth === undefined) {
    const parts = text.split(old);
    if (text.length + (parts.length - 1) * (made.length - old.length) > TEXT_MOST) throw unknown("long"); // a gigabyte of it, perhaps
    return parts.join(made);
  }
  let at = text.indexOf(old);
  for (let seen = 1; seen < nth && at >= 0; seen += 1) at = text.indexOf(old, at + 1);
  return at < 0 ? text : textMade(text.slice(0, at) + made + text.slice(at + old.length));
});
define("REPLACE", 4, 4, (args, cx) => {
  const [text, from, count, made] = take(cx, [args[0], letters], [args[1], place], [args[2], place], [args[3], letters]);
  if (from < 1 || count < 0) throw ERROR.VALUE;
  if (made.length > 200 && from - 1 + count > text.length) throw unknown("long"); // Excel cuts the end of a long one off
  return textMade(text.slice(0, from - 1) + made + text.slice(from - 1 + count));
});
define("REPT", 2, 2, (args, cx) => {
  const [text, times] = take(cx, [args[0], letters], [args[1], plainPlace]);
  if (times < 0 || text.length * times > 32_767) throw ERROR.VALUE;
  return text.repeat(times);
});
define("EXACT", 2, 2, (args, cx) => {
  const [a, b] = take(cx, [args[0], toText], [args[1], toText]);
  return a === b;
});
of("VALUE", (value) => value, (value) => {
  if (typeof value === "boolean") throw unknown("bool");
  return toNumber(value);
});

define("DATE", 3, 3, (args, cx) => {
  const [year, month, day] = take(cx, [args[0], cutOf], [args[1], cutOf], [args[2], cutOf]);
  if (year < 0 || year > 9999) throw ERROR.NUM;
  return dayOf(year < 1900 ? year + 1900 : year, small(month) - 1, small(day), cx);
});
// The day of a number, its time rounded to a second first: half a second before midnight is the next day.
const secondsDay = (number, cx) => {
  const day = dayIn(number, cx);
  const left = (day + 1 - number) * 86_400;
  if (Math.abs(left - 0.5) < 0.001) throw unknown("digits");
  return left < 0.5 ? dayIn(day + 1, cx) : day;
};
of("YEAR", toNumber, (number, cx) => dateOf(secondsDay(number, cx), cx)[0]);
of("MONTH", toNumber, (number, cx) => dateOf(secondsDay(number, cx), cx)[1] + 1);
of("DAY", toNumber, (number, cx) => dateOf(secondsDay(number, cx), cx)[2]);
define("WEEKDAY", 1, 2, ([node, kindNode], cx) => {
  const [number, kind] = take(cx, [node, toNumber], lengthOf(kindNode));
  const day = (secondsDay(number, cx) + 6) % 7;
  if (kind === 1 || kind === 17) return day + 1;
  if (kind === 2) return ((day + 6) % 7) + 1;
  if (kind === 3) return (day + 6) % 7;
  if (kind >= 11 && kind <= 16) return ((day + 17 - kind) % 7) + 1;
  throw ERROR.NUM;
});
define("EDATE", 2, 2, (args, cx) => monthsOn(args, cx, ([year, month, day], months) => {
  const last = new Date(Date.UTC(year, month + months + 1, 0)).getUTCDate();
  return dayOf(year, month + months, Math.min(day, last), cx);
}));
define("EOMONTH", 2, 2, (args, cx) => monthsOn(args, cx, ([year, month], months) => dayOf(year, month + months + 1, 0, cx)));
define("DAYS", 2, 2, (args, cx) => {
  const [to, from] = take(cx, [args[0], toNumber], [args[1], toNumber]);
  return dayIn(to, cx) - dayIn(from, cx);
});

const looking = (name, answer) => define(name, 1, 1, ([node], cx) => {
  if (node.k === "none") throw unknown("arguments");
  return answer(either(node, cx));
});
looking("ISBLANK", (value) => value === null);
looking("ISNUMBER", (value) => typeof value === "number");
looking("ISTEXT", (value) => typeof value === "string");
looking("ISLOGICAL", (value) => typeof value === "boolean");
looking("ISERROR", isError);
looking("ISERR", (value) => isError(value) && value.error !== ERROR.NA.error);
looking("ISNA", (value) => isError(value) && value.error === ERROR.NA.error);
define("NA", 0, 0, () => {
  throw ERROR.NA;
});

// (the others are in a file of their own)
defineMore({ Area, define, work: (name) => FUNCTIONS.get(name).work, raw, valueOf, areaArgument, eachOf, numbers, caught, placed, along, reach, meeting, paired, exactly, keyOf, dayIn, dateOf, LAST_DAY });
