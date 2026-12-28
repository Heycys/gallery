import { COL_LAST, KIND, ROW_LAST } from "../sheet.mjs";
import { createTextPool, poolBuffers, textOf } from "../strings.mjs";
import { FIXED } from "./context.mjs";
import { parseFormula } from "./parse.mjs";
import { FormulaError } from "./tokens.mjs";

// Which formulas a change touches (docs/folders.md "Excel workbooks", "Its formulas"). Two halves:
//   createFormulaIndex(context)   where the workbook is read (a worker): add(sheet, cell) for every cell with a formula, then
//                                 finish() → the index, plain arrays that cross to another thread (indexBuffers)
//   openDepends(index, context)   on the server's thread: .touched(seeds) the formulas that read a cell of `seeds`, those that read
//                                 one of them, and so on; .changed(cells) the same workbook with some cells written anew
// The rule above all: no formula that reads a changed cell is ever missed. What cannot be told is taken as touched.
//
// A formula is a group: one cell, or a shared formula's cells (their text is their first cell's, moved), as runs of rows in a
// column, so that a formula filled down a million rows is one text, a few areas and one run. What a group reads (./context.mjs
// bind) is kept as it reads it from its first cell; which of its cells read a given cell is worked out from the distance.
//   - A group that is unclear (its text not read, INDIRECT, a name that is not there …), a formula whose text was not kept and a
//     data table are touched by every change. A data table also reads the row above it and the column left of it: its formulas and
//     the values it puts in are there. A sheet put in or called another name writes no cell, so it touches a table through them alone.
//   - An array formula's answer is every cell of its range: touched, all of them are (`area`).
//   - A dynamic array may grow when it is calculated again, over cells that are empty now: where it may (`reach`, asked of the caller,
//     who has the cells) is touched with it. Never over a cell that holds something, another array's too: then it is the one that
//     grows that says #SPILL!, as Excel does whichever stood first. One that says so reads every cell right of it and below.
// The areas read, each once however many formulas read it, are found by column (narrow ones, under each of their columns; wide ones,
// together, their columns compared) and by row in a tree over the rows they end at: a change asks for the areas that hold it, never
// goes over the formulas. An area whose readers are all touched is taken out as the search goes, so that it is met once: a hundred
// thousand running totals are a hundred thousand steps.

/** What a group is. */
export const GROUP = Object.freeze({ PLAIN: 0, SHARED: 1, ARRAY: 2, SPILL: 3, TABLE: 4, LOST: 5 });
/** Why a group is unclear, as a number of the index: 0 it is not. */
export const UNCLEAR_WHY = Object.freeze([null, "text", "lost", "table-of-data", "sheet", "sheets", "name", "table", "range", "function"]);
// What a sheet's new name may make say something else: a formula that found no sheet of its name, or finds one by words.
const byName = (why, text) => why === "sheet" || why === "sheets" || BY_WORDS.test(text) || (why === "function" && !BY_PLACE.test(text)); // (none of either in it: a name's of the workbook)
const BY_WORDS = /\b(?:INDIRECT|EVALUATE|FORMULATEXT|CELL|SHEET)\s*\(/i;
const BY_PLACE = /\b(?:OFFSET|CALL|REGISTER\.ID|RTD)\s*\(/i;
const VOLATILE_FLAG = 1;
const EXTERNAL_FLAG = 2;
const COUNTS_FLAG = 4;
/** An area of so many columns at most is kept under each of them. */
const NARROW = 4;
const WIDE = 65535;
const ROWS = ROW_LAST + 1;
const COLS = COL_LAST + 1;

const area = (text) => {
  // a formula's ref as the reader keeps it: "B2:C9"
  const match = /^\$?([A-Za-z]{1,3})\$?([0-9]{1,7})(?::\$?([A-Za-z]{1,3})\$?([0-9]{1,7}))?$/.exec(text ?? "");
  if (!match) return null;
  const col = (letters) => [...letters.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const [r1, c1] = [Number(match[2]) - 1, col(match[1])];
  const [r2, c2] = match[3] ? [Number(match[4]) - 1, col(match[3])] : [r1, c1];
  return [Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2)];
};

/**
 * The index of a workbook's formulas being made. add(sheet, cell): a cell of sheet `sheet` (its place among the workbook's) as the
 * store gives it ({ row, col, kind, text, formula }: ../store.mjs), a sheet's cells in the order the file has them (a shared
 * formula's first cell before the others). `count` the formulas of a text of their own so far. finish() → the index.
 */
export function createFormulaIndex(context) {
  const pool = createTextPool(1 << 14);
  const G = { sheet: [], row: [], col: [], text: [], kind: [], flags: [], why: [], bottom: [], right: [] };
  const R = { group: [], sheet: [], r1: [], c1: [], r2: [], c2: [], fixed: [] };
  const runs = []; // of a shared group: [col, top, bottom, …]; of the others null (their one cell)
  const shared = new Map(); // sheet, row, col of a shared formula's first cell -> its group
  const placeKey = (sheet, row, col) => (sheet * ROWS + row) * COLS + col;

  const group = (sheet, cell, kind, text) => {
    const at = G.sheet.length;
    G.sheet.push(sheet);
    G.row.push(cell.row);
    G.col.push(cell.col);
    G.text.push(text === null ? -1 : pool.add(text));
    G.kind.push(kind);
    G.flags.push(0);
    G.why.push(0);
    G.bottom.push(cell.row);
    G.right.push(cell.col);
    runs.push(null);
    return at;
  };
  const read = (at, s, r1, c1, r2, c2, fixed) => {
    R.group.push(at);
    R.sheet.push(s);
    R.r1.push(r1);
    R.c1.push(c1);
    R.r2.push(r2);
    R.c2.push(c2);
    R.fixed.push(fixed);
  };

  return {
    get count() {
      return G.sheet.length;
    },
    add(sheet, cell) {
      const formula = cell.formula;
      if (!formula || formula.type === "part") return; // an array's other cells are its range's
      if (formula.type === "child") {
        const at = formula.anchor ? shared.get(placeKey(sheet, formula.anchor.row, formula.anchor.col)) : undefined;
        if (at === undefined) {
          G.why[group(sheet, cell, GROUP.LOST, null)] = UNCLEAR_WHY.indexOf("lost");
          return;
        }
        const own = (runs[at] ??= [G.col[at], G.row[at], G.row[at]]);
        // the run it goes on: the last of its column (a file goes row by row: a formula of k columns has its k runs last)
        for (let i = own.length - 3; i >= 0; i -= 3) {
          if (own[i] === cell.col) {
            if (own[i + 2] === cell.row - 1) {
              own[i + 2] = cell.row;
              return;
            }
            break;
          }
          if (own.length - i > 3 * 256) break;
        }
        own.push(cell.col, cell.row, cell.row);
        return;
      }
      if (formula.type === "dropped" || formula.text === null) {
        G.why[group(sheet, cell, GROUP.LOST, null)] = UNCLEAR_WHY.indexOf("lost");
        return;
      }
      const isArray = formula.type === "array";
      const kind = isArray ? (formula.dynamic ? GROUP.SPILL : GROUP.ARRAY) : formula.type === "table" ? GROUP.TABLE : formula.type === "shared" ? GROUP.SHARED : GROUP.PLAIN;
      const at = group(sheet, cell, kind, formula.text);
      if (kind === GROUP.SHARED) shared.set(placeKey(sheet, cell.row, cell.col), at);
      if (kind === GROUP.ARRAY || kind === GROUP.SPILL || kind === GROUP.TABLE) {
        const range = area(formula.ref) ?? [cell.row, cell.col, cell.row, cell.col];
        G.bottom[at] = Math.max(cell.row, range[2]);
        G.right[at] = Math.max(cell.col, range[3]);
      }
      if (kind === GROUP.TABLE) {
        G.why[at] = UNCLEAR_WHY.indexOf("table-of-data");
        const [top, left] = [Math.max(cell.row - 1, 0), Math.max(cell.col - 1, 0)];
        read(at, sheet, top, left, top, G.right[at], FIXED);
        read(at, sheet, top, left, G.bottom[at], left, FIXED);
        return;
      }
      if (kind === GROUP.SPILL && cell.kind === KIND.ERROR) read(at, sheet, cell.row, cell.col, ROW_LAST, COL_LAST, FIXED);
      let parsed;
      try {
        parsed = parseFormula(formula.text);
      } catch (error) {
        if (!(error instanceof FormulaError)) throw error;
        G.why[at] = UNCLEAR_WHY.indexOf("text");
        return;
      }
      const bound = context.bind(parsed, { sheet, row: cell.row, col: cell.col });
      G.flags[at] = (bound.volatile ? VOLATILE_FLAG : 0) | (bound.external ? EXTERNAL_FLAG : 0) | (bound.counts ? COUNTS_FLAG : 0);
      G.why[at] = bound.unclear ? UNCLEAR_WHY.indexOf(bound.unclear) : 0;
      const seen = new Set();
      for (const each of bound.reads) {
        const key = `${each.s},${each.r1},${each.c1},${each.r2},${each.c2},${each.fixed}`;
        if (seen.has(key)) continue;
        seen.add(key);
        read(at, each.s, each.r1, each.c1, each.r2, each.c2, each.fixed);
      }
    },
    finish: () => finished({ G, R, runs, texts: pool.done() }),
  };
}

// Where the corners `a` and `b` (a row's or a column's, from the group's first cell, fixed or not) are for the cells `from` to `to`
// away from it: the first and the last place, and whether a cell of them goes past the sheet's end (it then goes on from the other
// end: every place is taken as read).
function spread(a, fixedA, b, fixedB, from, to, last) {
  const a1 = fixedA ? a : a + from;
  const a2 = fixedA ? a : a + to;
  const b1 = fixedB ? b : b + from;
  const b2 = fixedB ? b : b + to;
  const low = Math.min(a1, a2, b1, b2);
  const high = Math.max(a1, a2, b1, b2);
  return low < 0 || high > last ? [0, last, true] : [low, high, false];
}

// The arrays of an index: the groups' and their runs' columns, the areas read, the readers of each, and the trees they are found by.
function finished({ G, R, runs, texts }) {
  const groups = G.sheet.length;
  const reads = R.group.length;
  // ---- the runs of every group, each cell with a number of its own (`runOrd`: a run's first cell's)
  let runCount = 0;
  for (const own of runs) runCount += own ? own.length / 3 : 1;
  const runFrom = new Uint32Array(groups + 1);
  const runCol = new Uint16Array(runCount);
  const runTop = new Uint32Array(runCount);
  const runBottom = new Uint32Array(runCount);
  const runGroup = new Uint32Array(runCount);
  const runOrd = new Float64Array(runCount + 1);
  let run = 0;
  let cells = 0;
  for (let g = 0; g < groups; g += 1) {
    runFrom[g] = run;
    const own = runs[g] ?? [G.col[g], G.row[g], G.row[g]];
    for (let i = 0; i < own.length; i += 3, run += 1) {
      runCol[run] = own[i];
      runTop[run] = own[i + 1];
      runBottom[run] = own[i + 2];
      runGroup[run] = g;
      runOrd[run] = cells;
      cells += own[i + 2] - own[i + 1] + 1;
    }
  }
  runFrom[groups] = run;
  runOrd[runCount] = cells;
  // the runs by place, to find the one that holds a cell
  const placeOf = (r) => (G.sheet[runGroup[r]] * COLS + runCol[r]) * ROWS + runTop[r];
  const runOrder = Uint32Array.from({ length: runCount }, (_, at) => at);
  const places = Float64Array.from(runOrder, placeOf);
  runOrder.sort((a, b) => places[a] - places[b]);
  // ---- the areas read, each once, with who reads it: a read of the index (its group with it)
  const nodeAt = new Map();
  const N = { sheet: [], r1: [], c1: [], r2: [], c2: [], whole: [] };
  const readNode = new Uint32Array(reads);
  for (let f = 0; f < reads; f += 1) {
    const g = R.group[f];
    const fixed = R.fixed[f];
    let [r1, r2] = [Math.min(R.r1[f], R.r2[f]), Math.max(R.r1[f], R.r2[f])];
    let [c1, c2] = [Math.min(R.c1[f], R.c2[f]), Math.max(R.c1[f], R.c2[f])];
    // of a shared formula: every area its cells read, as one; `whole` when a cell of it is read by all of them
    const alone = runFrom[g + 1] - runFrom[g] === 1 && runTop[runFrom[g]] === runBottom[runFrom[g]] && runCol[runFrom[g]] === G.col[g] && runTop[runFrom[g]] === G.row[g];
    const whole = alone || fixed === FIXED;
    if (!whole) {
      [r1, r2, c1, c2] = [ROW_LAST, 0, COL_LAST, 0];
      for (let at = runFrom[g]; at < runFrom[g + 1]; at += 1) {
        const rows = spread(R.r1[f], fixed & 1, R.r2[f], fixed & 2, runTop[at] - G.row[g], runBottom[at] - G.row[g], ROW_LAST);
        const cols = spread(R.c1[f], fixed & 4, R.c2[f], fixed & 8, runCol[at] - G.col[g], runCol[at] - G.col[g], COL_LAST);
        r1 = Math.min(r1, rows[0]);
        r2 = Math.max(r2, rows[1]);
        c1 = Math.min(c1, cols[0]);
        c2 = Math.max(c2, cols[1]);
      }
    }
    const rowKey = r1 * ROWS + r2;
    const colKey = ((R.sheet[f] * 2 + (whole ? 1 : 0)) * COLS + c1) * COLS + c2;
    let byRow = nodeAt.get(colKey);
    if (!byRow) nodeAt.set(colKey, (byRow = new Map()));
    let node = byRow.get(rowKey);
    if (node === undefined) {
      node = N.sheet.length;
      byRow.set(rowKey, node);
      N.sheet.push(R.sheet[f]);
      N.r1.push(r1);
      N.c1.push(c1);
      N.r2.push(r2);
      N.c2.push(c2);
      N.whole.push(whole ? 1 : 0);
    }
    readNode[f] = node;
  }
  nodeAt.clear();
  const nodes = N.sheet.length;
  const readerFrom = new Uint32Array(nodes + 1);
  for (let f = 0; f < reads; f += 1) readerFrom[readNode[f] + 1] += 1;
  for (let n = 0; n < nodes; n += 1) readerFrom[n + 1] += readerFrom[n];
  const readers = new Uint32Array(reads);
  const filled = readerFrom.slice(0, nodes);
  for (let f = 0; f < reads; f += 1) readers[filled[readNode[f]]++] = f;
  // ---- the areas of each column (and the wide ones of each sheet), by their first row, with the tree over their last rows
  const E = { bucket: [], node: [] };
  for (let n = 0; n < nodes; n += 1) {
    if (N.c2[n] - N.c1[n] < NARROW) {
      for (let c = N.c1[n]; c <= N.c2[n]; c += 1) {
        E.bucket.push(N.sheet[n] * 65536 + c);
        E.node.push(n);
      }
    } else {
      E.bucket.push(N.sheet[n] * 65536 + WIDE);
      E.node.push(n);
    }
  }
  const entries = E.node.length;
  const order = Uint32Array.from({ length: entries }, (_, at) => at);
  const entryKey = Float64Array.from(order, (at) => E.bucket[at] * ROWS + N.r1[E.node[at]]);
  order.sort((a, b) => entryKey[a] - entryKey[b]);
  const entryNode = new Uint32Array(entries);
  const entryTop = new Uint32Array(entries);
  const tree = new Int32Array(entries * 2);
  const entryBucket = new Uint32Array(entries);
  const buckets = [];
  for (let at = 0; at < entries; at += 1) {
    const entry = order[at];
    entryNode[at] = E.node[entry];
    entryTop[at] = N.r1[E.node[entry]];
    if (at === 0 || E.bucket[entry] !== E.bucket[order[at - 1]]) buckets.push(E.bucket[entry], at);
    entryBucket[at] = buckets.length / 2 - 1;
  }
  for (let b = 0; b < buckets.length; b += 2) {
    const from = buckets[b + 1];
    const size = (buckets[b + 3] ?? entries) - from;
    for (let i = 0; i < size; i += 1) tree[2 * from + size + i] = N.r2[entryNode[from + i]];
    for (let i = size - 1; i > 0; i -= 1) tree[2 * from + i] = Math.max(tree[2 * from + 2 * i], tree[2 * from + 2 * i + 1]);
  }
  // where a node's entries are, to take it out of the trees
  const entryOf = new Uint32Array(entries);
  const entryOfFrom = new Uint32Array(nodes + 1);
  for (let at = 0; at < entries; at += 1) entryOfFrom[entryNode[at] + 1] += 1;
  for (let n = 0; n < nodes; n += 1) entryOfFrom[n + 1] += entryOfFrom[n];
  const next = entryOfFrom.slice(0, nodes);
  for (let at = 0; at < entries; at += 1) entryOf[next[entryNode[at]]++] = at;
  return {
    count: groups,
    cells,
    texts,
    group: { sheet: Uint16Array.from(G.sheet), row: Uint32Array.from(G.row), col: Uint16Array.from(G.col), text: Int32Array.from(G.text), kind: Uint8Array.from(G.kind), flags: Uint8Array.from(G.flags), why: Uint8Array.from(G.why), bottom: Uint32Array.from(G.bottom), right: Uint16Array.from(G.right), runs: runFrom },
    run: { group: runGroup, col: runCol, top: runTop, bottom: runBottom, ord: runOrd, order: runOrder },
    read: { from: fromOf(R.group, groups), group: Uint32Array.from(R.group), sheet: Uint16Array.from(R.sheet), r1: Uint32Array.from(R.r1), c1: Uint16Array.from(R.c1), r2: Uint32Array.from(R.r2), c2: Uint16Array.from(R.c2), fixed: Uint8Array.from(R.fixed) },
    node: { r1: Uint32Array.from(N.r1), c1: Uint16Array.from(N.c1), r2: Uint32Array.from(N.r2), c2: Uint16Array.from(N.c2), whole: Uint8Array.from(N.whole), readers: readerFrom, entries: entryOfFrom },
    readers,
    entry: { node: entryNode, top: entryTop, bucket: entryBucket, of: entryOf },
    tree,
    buckets: Float64Array.from(buckets),
  };
}

// The first of each group's reads (they are in the order of the groups).
function fromOf(group, groups) {
  const from = new Uint32Array(groups + 1);
  for (const g of group) from[g + 1] += 1;
  for (let g = 0; g < groups; g += 1) from[g + 1] += from[g];
  return from;
}

/** The buffers of an index, to transfer it. */
export function indexBuffers(index) {
  const out = [...poolBuffers(index.texts), index.readers.buffer, index.tree.buffer, index.buckets.buffer];
  for (const part of [index.group, index.run, index.read, index.node, index.entry]) for (const column of Object.values(part)) out.push(column.buffer);
  return out;
}

/** The bytes an index is held in. */
export const indexBytes = (index) => indexBuffers(index).reduce((sum, buffer) => sum + buffer.byteLength, 0);

// ---------- the areas of a set, asked whether one of them meets another ----------

/** Areas gathered (add), then asked (meets): a column's own runs apart from the areas of several columns. */
export function createAreaSet() {
  const columns = new Map(); // sheet * COLS + col -> [top, bottom, …], sorted and joined when first asked
  const wide = [];
  const sorted = new Set();
  const joined = (key) => {
    const runs = columns.get(key);
    if (!runs || sorted.has(key)) return runs;
    sorted.add(key);
    const pairs = [];
    for (let at = 0; at < runs.length; at += 2) pairs.push([runs[at], runs[at + 1]]);
    pairs.sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const [top, bottom] of pairs) {
      if (out.length && top <= out[out.length - 1] + 1) out[out.length - 1] = Math.max(out[out.length - 1], bottom);
      else out.push(top, bottom);
    }
    columns.set(key, out);
    return out;
  };
  const columnMeets = (key, r1, r2) => {
    const runs = joined(key);
    if (!runs) return false;
    let low = 0;
    let high = runs.length / 2;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (runs[2 * mid + 1] < r1) low = mid + 1;
      else high = mid;
    }
    return low < runs.length / 2 && runs[2 * low] <= r2;
  };
  return {
    get empty() {
      return columns.size === 0 && wide.length === 0;
    },
    /** The areas gone through for every one asked about. */
    get wide() {
      return wide.length;
    },
    add(sheet, r1, c1, r2, c2) {
      if (c1 !== c2) {
        wide.push([sheet, r1, c1, r2, c2]);
        return;
      }
      const key = sheet * COLS + c1;
      const runs = columns.get(key);
      if (runs?.[runs.length - 1] === r1 - 1) {
        runs[runs.length - 1] = r2; // (the next cells of a column that comes in order)
        return;
      }
      if (runs) runs.push(r1, r2);
      else columns.set(key, [r1, r2]);
      sorted.delete(key);
    },
    meets(sheet, r1, c1, r2, c2) {
      for (const each of wide) if (each[0] === sheet && each[1] <= r2 && each[3] >= r1 && each[2] <= c2 && each[4] >= c1) return true;
      if (columns.size === 0) return false;
      if (c2 - c1 < columns.size) {
        for (let c = c1; c <= c2; c += 1) if (columnMeets(sheet * COLS + c, r1, r2)) return true;
        return false;
      }
      for (const key of columns.keys()) if (key >= sheet * COLS + c1 && key <= sheet * COLS + c2 && columnMeets(key, r1, r2)) return true;
      return false;
    },
  };
}

// ---------- the search ----------

/** The steps of a search between two moments it lets others go first (a generator's yield), and the numbers written or looked at. */
const STEPS = 512;
const NUMBERS = 131_072;
/** The cells touched at most: past it the search stops and says so (`many`): nothing is told of such a change but that. */
export const TOUCHED_MOST = 2_000_000;

// One index with what of it is no longer there (`gone`: the numbers of cells written anew since it was made).
function partOf(index, gone = new Set()) {
  const byBucket = new Map();
  const bySheet = new Map();
  for (let at = 0; at < index.buckets.length; at += 2) {
    const key = index.buckets[at];
    const from = index.buckets[at + 1];
    const bucket = { col: key % 65536, from, size: (at + 3 < index.buckets.length ? index.buckets[at + 3] : index.entry.node.length) - from };
    byBucket.set(key, bucket);
    const sheet = Math.floor(key / 65536);
    if (!bySheet.has(sheet)) bySheet.set(sheet, []);
    bySheet.get(sheet).push(bucket);
  }
  return { index, gone, byBucket, bySheet, list: [...byBucket.values()] };
}

/** The run of index `index` that holds a cell, or -1. */
function runAt(index, sheet, row, col) {
  const { run, group } = index;
  const want = (sheet * COLS + col) * ROWS + row;
  let low = 0;
  let high = run.order.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    const r = run.order[mid];
    if ((group.sheet[run.group[r]] * COLS + run.col[r]) * ROWS + run.top[r] <= want) low = mid + 1;
    else high = mid;
  }
  if (low === 0) return -1;
  const r = run.order[low - 1];
  return group.sheet[run.group[r]] === sheet && run.col[r] === col && run.top[r] <= row && run.bottom[r] >= row ? r : -1;
}

/**
 * A workbook's formulas as they stand: the index (createFormulaIndex) and, over it, the cells written since (`own`).
 *   changed(cells)      the same with `cells` ([{ sheet, row, col, formula (a formula's text, or null) }]) written anew: another one
 *                       (this one stays as it is: a change that could not be written is let go with it)
 *   *touched(seeds, { reach, written, sheets })   the search (a generator that yields between steps): the formulas a change of the areas `seeds`
 *                       ([sheet, r1, c1, r2, c2]) may make say something else → { runs: [{ part, run, top, bottom }] (every cell once,
 *                       each part's in the order of the sheets, columns and rows), areas (what
 *                       arrays answer in: [sheet, r1, c1, r2, c2]), spills (where they may too, on cells empty now), cells, many }.
 *                       `reach(sheet, row, col, bottom, right)` the cells a dynamic array may take when it is calculated again, or
 *                       null; `written` ([sheet, row, col]) the cells whose own formula is new: they are touched too; `sheets`: a sheet is put
 *                       in, and those that count the workbook's are (one that names a sheet that is not there is unclear: touched as ever),
 *                       a data table only where what it reads is;
 *                       `renamed`: a sheet has another name, and only those are that may find one by words, or named none there was
 *   *drifting({ reach }) the cells that change by themselves (NOW …) and what reads them: { set (an area set), spills }
 *   formulaAt(sheet, row, col)   { part, run, group } of a formula's cell, or null
 *   text(part, group)   a group's text, as its first cell has it
 */
export function openDepends(index, context, own = new Map(), gone = new Set()) {
  const parts = [partOf(index, gone)];
  if (own.size) {
    const made = createFormulaIndex(context);
    for (const cell of [...own.values()].sort((a, b) => a.sheet - b.sheet || a.row - b.row || a.col - b.col)) made.add(cell.sheet, { row: cell.row, col: cell.col, kind: KIND.NONE, text: null, formula: { type: "normal", text: cell.formula, ref: null, anchor: null } });
    parts.push(partOf(made.finish()));
  }

  function* search(seeds, starts, { reach = () => null, written = [], most = TOUCHED_MOST } = {}) {
    const states = [];
    for (const { index: at, gone: out } of parts) {
      const next = new Uint32Array(at.cells + 1); // the first cell from here on not yet touched
      for (let i = 0; i <= at.cells; i += 1) {
        next[i] = i;
        if (i % NUMBERS === NUMBERS - 1) yield;
      }
      for (const cell of out) next[cell] = cell + 1;
      states.push({ next, tree: at.tree.slice() });
      yield;
    }
    const areas = [];
    const spills = [];
    const work = seeds.map((seed) => [...seed]);
    let cells = 0;
    let steps = 0;

    const first = (next, i) => {
      let at = i;
      while (next[at] !== at) {
        next[at] = next[next[at]];
        at = next[at];
      }
      return at;
    };
    const mark = (p, run, top, bottom) => {
      const { index: at } = parts[p];
      const { next } = states[p];
      const base = at.run.ord[run] - at.run.top[run];
      const end = base + bottom;
      let i = first(next, base + top);
      while (i <= end) {
        const from = i;
        while (i <= end && next[i] === i) {
          next[i] = i + 1;
          i += 1;
        }
        const g = at.run.group[run];
        const sheet = at.group.sheet[g];
        cells += i - from;
        steps += 1 + ((i - from) >> 8);
        work.push([sheet, from - base, at.run.col[run], i - 1 - base, at.run.col[run]]);
        const kind = at.group.kind[g];
        if (kind === GROUP.ARRAY || kind === GROUP.SPILL || kind === GROUP.TABLE) {
          const range = [sheet, at.group.row[g], at.group.col[g], at.group.bottom[g], at.group.right[g]];
          if (range[1] !== range[3] || range[2] !== range[4]) {
            areas.push(range);
            work.push(range);
          }
          const more = kind === GROUP.SPILL ? reach(...range) : null;
          if (more) {
            spills.push([sheet, ...more]);
            work.push([sheet, ...more]);
          }
        }
        i = first(next, i);
      }
    };
    // The cells of run `r` whose area (read `f` of their group) meets the asked one, marked: one stretch of rows.
    const some = (p, f, r, q1, k1, q2, k2) => {
      const at = parts[p].index;
      const g = at.run.group[r];
      const [row, col] = [at.group.row[g], at.group.col[g]];
      const fixed = at.read.fixed[f];
      const over = at.run.col[r] - col;
      const cols = spread(at.read.c1[f], fixed & 4, at.read.c2[f], fixed & 8, over, over, COL_LAST);
      if (cols[0] > k2 || cols[1] < k1) return;
      let top = at.run.top[r];
      let bottom = at.run.bottom[r];
      const [a, b] = [at.read.r1[f], at.read.r2[f]];
      if (!spread(a, fixed & 1, b, fixed & 2, top - row, bottom - row, ROW_LAST)[2]) {
        const still = [];
        const going = [];
        (fixed & 1 ? still : going).push(a);
        (fixed & 2 ? still : going).push(b);
        // its first row at or above the asked area's last, its last row at or below the asked area's first
        if (!still.some((r1) => r1 <= q2)) {
          if (!going.length) return;
          bottom = Math.min(bottom, q2 - (Math.min(...going) - row));
        }
        if (!still.some((r2) => r2 >= q1)) {
          if (!going.length) return;
          top = Math.max(top, q1 - (Math.max(...going) - row));
        }
      }
      if (top <= bottom) mark(p, r, top, bottom);
    };
    const takeOut = (p, node) => {
      const at = parts[p].index;
      const { tree } = states[p];
      for (let i = at.node.entries[node]; i < at.node.entries[node + 1]; i += 1) {
        const entry = at.entry.of[i];
        const { from, size } = parts[p].list[at.entry.bucket[entry]];
        let leaf = size + entry - from;
        tree[2 * from + leaf] = -1;
        for (leaf >>= 1; leaf > 0; leaf >>= 1) tree[2 * from + leaf] = Math.max(tree[2 * from + 2 * leaf], tree[2 * from + 2 * leaf + 1]);
      }
    };
    // The areas of one column's trees that end at or below r1 and start at or above r2, into `met`.
    const met = [];
    const ask = (p, { from, size }, r1, c1, r2, c2) => {
      const at = parts[p].index;
      const { tree } = states[p];
      let low = 0;
      let high = size;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (at.entry.top[from + mid] <= r2) low = mid + 1;
        else high = mid;
      }
      const stack = [];
      for (let left = size, right = size + low; left < right; left >>= 1, right >>= 1) {
        if (left & 1) stack.push(left++);
        if (right & 1) stack.push(--right);
      }
      while (stack.length) {
        const i = stack.pop();
        if (tree[2 * from + i] < r1) continue;
        if (i >= size) {
          const node = at.entry.node[from + i - size];
          if (at.node.c1[node] <= c2 && at.node.c2[node] >= c1) met.push(node);
        } else stack.push(2 * i, 2 * i + 1);
      }
    };
    // Whether others are to go first now.
    const enough = () => {
      if (steps < STEPS) return false;
      steps = 0;
      return true;
    };

    for (let p = 0; p < parts.length; p += 1) {
      const { group, run } = parts[p].index;
      for (let g = 0; g < group.sheet.length; g += 1) {
        if (g % NUMBERS === NUMBERS - 1) yield;
        if (!starts(group, g, p)) continue;
        for (let r = group.runs[g]; r < group.runs[g + 1]; r += 1) {
          mark(p, r, run.top[r], run.bottom[r]);
          if (enough()) yield;
        }
      }
    }
    for (const [sheet, row, col] of written) {
      const at = depends.formulaAt(sheet, row, col);
      if (at) mark(at.part, at.run, row, row);
    }
    while (work.length) {
      const [sheet, r1, c1, r2, c2] = work.pop();
      for (let p = 0; p < parts.length; p += 1) {
        const { byBucket, bySheet } = parts[p];
        const own = bySheet.get(sheet);
        if (!own) continue;
        const buckets = [];
        if (c2 - c1 < own.length) for (let c = c1; c <= c2; c += 1) buckets.push(byBucket.get(sheet * 65536 + c));
        else for (const bucket of own) if (bucket.col >= c1 && bucket.col <= c2) buckets.push(bucket);
        buckets.push(byBucket.get(sheet * 65536 + WIDE));
        const at = parts[p].index;
        for (const bucket of buckets) {
          if (!bucket) continue;
          ask(p, bucket, r1, c1, r2, c2);
          for (const node of met) {
            const isWhole = at.node.whole[node] === 1;
            if (isWhole) takeOut(p, node);
            for (let i = at.node.readers[node]; i < at.node.readers[node + 1]; i += 1) {
              const f = at.readers[i];
              const g = at.read.group[f];
              for (let r = at.group.runs[g]; r < at.group.runs[g + 1]; r += 1) {
                if (isWhole) mark(p, r, at.run.top[r], at.run.bottom[r]);
                else some(p, f, r, r1, c1, r2, c2);
                steps += 1;
                if (enough()) yield;
              }
            }
          }
          met.length = 0;
        }
      }
      if (cells > most) return { runs: [], areas: [], spills: [], cells, many: true };
      steps += 1;
      if (enough()) yield;
    }
    // what was touched, by its place: gone over once more, so that nothing has to be put in order
    const runs = [];
    for (let p = 0; p < parts.length; p += 1) {
      const { index: { run }, gone: out } = parts[p];
      const { next } = states[p];
      let looked = 0;
      for (const r of run.order) {
        const base = run.ord[r] - run.top[r];
        const end = base + run.bottom[r];
        for (let i = base + run.top[r]; i <= end; i += 1) {
          const from = i;
          while (i <= end && next[i] !== i && !out.has(i)) i += 1;
          if (i > from) runs.push({ part: p, run: r, top: from - base, bottom: i - 1 - base });
          looked += 1 + i - from;
          if (looked < NUMBERS) continue;
          looked = 0;
          yield;
        }
      }
    }
    return { runs, areas, spills, cells, many: false };
  }

  const depends = {
    parts,
    context,
    /** The formulas of a text of their own (a shared formula one). */
    get count() {
      return index.count + own.size;
    },
    formulaAt(sheet, row, col) {
      for (let part = parts.length - 1; part >= 0; part -= 1) {
        const at = parts[part].index;
        const run = runAt(at, sheet, row, col);
        if (run >= 0 && !parts[part].gone.has(at.run.ord[run] + row - at.run.top[run])) return { part, run, group: at.run.group[run] };
      }
      return null;
    },
    text: (part, group) => textOf(parts[part].index.texts, parts[part].index.group.text[group]),
    changed(cells) {
      const nextOwn = new Map(own);
      const nextGone = new Set(gone);
      for (const { sheet, row, col, formula = null } of cells) {
        const run = runAt(index, sheet, row, col);
        if (run >= 0) nextGone.add(index.run.ord[run] + row - index.run.top[run]);
        const key = (sheet * ROWS + row) * COLS + col;
        if (formula === null) nextOwn.delete(key);
        else nextOwn.set(key, { sheet, row, col, formula });
      }
      return openDepends(index, context, nextOwn, nextGone);
    },
    touched: (seeds, { sheets = false, renamed = false, ...options } = {}) => search(seeds, renamed
      ? (group, g, p) => group.text[g] >= 0 && byName(UNCLEAR_WHY[group.why[g]], textOf(parts[p].index.texts, group.text[g]))
      : sheets
        ? (group, g) => (group.why[g] !== 0 && group.kind[g] !== GROUP.TABLE) || (group.flags[g] & COUNTS_FLAG) !== 0
        : (group, g) => group.why[g] !== 0, options),
    *drifting(options) {
      const found = yield* search([], (group, g) => group.why[g] === 0 && (group.flags[g] & VOLATILE_FLAG) !== 0, { ...options, most: Infinity });
      const set = createAreaSet();
      for (const { part, run, top, bottom } of found.runs) {
        const at = parts[part].index;
        set.add(at.group.sheet[at.run.group[run]], top, at.run.col[run], bottom, at.run.col[run]);
      }
      for (const each of found.areas) set.add(...each);
      return { set, spills: found.spills };
    },
  };
  return depends;
}

/** The areas ([sheet, r1, c1, r2, c2]) that run `run` of index `index` reads in row `row`; null when one runs past the sheet's end. */
export function readsOf(index, run, row) {
  const { group, read } = index;
  const g = index.run.group[run];
  const down = row - group.row[g];
  const over = index.run.col[run] - group.col[g];
  const out = [];
  for (let f = read.from[g]; f < read.from[g + 1]; f += 1) {
    const fixed = read.fixed[f];
    const rows = spread(read.r1[f], fixed & 1, read.r2[f], fixed & 2, down, down, ROW_LAST);
    const cols = spread(read.c1[f], fixed & 4, read.c2[f], fixed & 8, over, over, COL_LAST);
    if (rows[2] || cols[2]) return null;
    out.push([read.sheet[f], rows[0], cols[0], rows[1], cols[1]]);
  }
  return out;
}
