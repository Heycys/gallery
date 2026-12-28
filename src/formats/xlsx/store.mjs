import { createGrounds } from "./grounds.mjs";
import { FORMULA_DROPPED, KIND, RICH_MOST, batchBytes } from "./sheet.mjs";
import { textOf } from "./strings.mjs";

// The cells of one sheet as the server's thread holds them (docs/folders.md "Excel workbooks"): the batches a reader made
// (./sheet.mjs: columns of fixed-size numbers, never an object a cell), added as they come, so that a window of rows is answered
// before the sheet is read to its end; found by row with a binary search over the batches and in a batch (a row's cells are in
// the order of their columns). A sheet whose rows came out of order is put in order once at its end (`finish`): a sorted index
// over every cell, 64-bit keys sorted natively. Nothing here is sized by the sheet's last row and column: two cells at the
// opposite corners are two cells.
//   add(batch)              a batch of the reader (its arrays as they crossed from the worker)
//   finish(meta)            the reader's meta: merged areas, the extent made to cover a merged area whose first cell has a value
//   cell(row, col)          { row, col, kind, num, text, xf, formula } or null
//   each(top, bottom, fn, { most, left, right })   fn(record) for each cell of rows top to bottom, in order (a text's, a formula's first
//                           `most` characters: a window reads no more of a cell than it shows), of columns left to right alone where they
//                           are given (the texts of the others are not read)
//   look(row, col)          a cell's value alone, { kind, num, text, formula: true or false } or null (its formula not read: for the
//                           calculator, which asks many), and column(col, fn), fn(row, the same) of every cell of a column
//   isRich(row, col)        whether the error there stands for a picture or a linked data type (the reader's meta `rich`): no value
//   hiddenRows()            the hidden rows (sorted, each once, a Uint32Array)
//   merges(top, bottom, left, right)   the merged areas that meet the window ([top, left, bottom, right] each)
//   put(records)            the cells Gallery wrote into the file since it was read (docs/folders.md "Editing a workbook"): each as cell()
//                           gives it, or { row, col, xf, none: true } for one that holds nothing now (`xf` the format it keeps). They stand
//                           over the batches, every look above finds them first, and they go with the store when the file is read
//                           again; `writes` counts the puts, `over` the cells
//   styleAt(row, col)       the number of a cell's format as far as the store knows it (an empty cell the file formats: undefined)
//   grounds                 the grounds of its blank cells (./grounds.mjs createGrounds: areas, how far they reach)
//   emptied(top, bottom, fn)   fn(row, col, xf) of each cell put that holds nothing now, in rows top to bottom
//   above(row, known?)      the last row before `row` with a cell in it, or -1; `known` ({ row, at }): a row before it with none in it, and
//                           what the answer for that one was, so that going down empty rows one after another looks at each once
//   tops()                  the row of the first cell of each column that has something in it (-1: none), an Int32Array over the extent's columns
//   uncalculated(all)       { count, first: { row, col } or null }: the formulas with no result (`all`: every formula)
//   bytes, count, extent, done, degraded, rowsRead, ordered (false while rows that came out of order wait for finish)
// `bytes` is what it holds: its batches (./sheet.mjs batchBytes, at most BYTES_MOST: the reader stops there), its merged areas, the
// grounds of its blank cells (20 bytes an area, GROUNDS_MOST of them) and,
// for rows that came out of order, their index (16 bytes an area and 10 a cell: MERGES_MOST and UNORDERED_MOST of them at most).

const ROW_CELLS = 16384;
/** What a cell put over the batches is counted at (bytes), besides its text. */
const PUT_BYTES = 200;
/** The merged areas past the sheet's cells looked at for its extent, at most. */
const EXTENDING_MOST = 100_000;

/**
 * A formula's entry of a pool (./sheet.mjs formulaEntry) as { type, text, ref, anchor }: "normal"; "shared", the first cell of a
 * shared formula, and "child", another cell of it; "array" (`dynamic` with it: one that spills) and "table" (a data table), the first
 * cell of its range `ref`, and "part", another cell of it.
 */
export function formulaOf(entry) {
  if (entry === null || entry === undefined) return null;
  const type = entry[0];
  const rest = entry.slice(1);
  if (type === "c") {
    if (rest.startsWith("?")) return { type: "child", text: null, ref: null, anchor: null, si: rest.slice(1) };
    const [row, col] = rest.split(",").map(Number);
    return { type: "child", text: null, ref: null, anchor: { row, col } };
  }
  if (type === "p") {
    const [row, col] = rest.split(",").map(Number);
    return { type: "part", text: null, ref: null, anchor: { row, col } };
  }
  if (type === "n") return { type: "normal", text: rest, ref: null, anchor: null };
  const cut = rest.indexOf("\u0001");
  const ref = cut < 0 ? "" : rest.slice(0, cut);
  const text = cut < 0 ? rest : rest.slice(cut + 1);
  if (type === "d") return { type: "array", dynamic: true, text, ref: ref || null, anchor: null };
  return { type: type === "s" ? "shared" : type === "a" ? "array" : type === "t" ? "table" : "normal", text, ref: ref || null, anchor: null };
}

/** A store of one sheet's cells. */
export function createSheetStore() {
  const batches = [];
  const starts = []; // the ordinal of each batch's first cell
  let count = 0;
  let bytes = 0;
  let hidden = [];
  let hiddenSorted = null;
  let merges = new Uint32Array(0);
  let rich = new Set();
  let extent = { rows: 0, cols: 0 };
  let done = false;
  let degraded = null;
  let rowsRead = 0;
  let ordered = true;
  let index = null; // when the rows came out of order: { rows, cols, refs } sorted
  const over = new Map(); // row * ROW_CELLS + col → the cell written there since (put)
  let overBytes = 0;
  let overKeys = null; // its keys, sorted (made when a look over rows asks them)
  let writes = 0;
  const lacking = new Map(); // uncalculated()'s answers, until the next put
  const grounds = createGrounds();

  const locateOrdered = (row) => {
    // the first batch whose last row is at least `row`
    let low = 0;
    let high = batches.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (batches[mid].lastRow < row) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const lowerRow = (rows, from, to, row) => {
    let low = from;
    let high = to;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (rows[mid] < row) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const batchOf = (ordinal) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= ordinal) low = mid;
      else high = mid - 1;
    }
    return low;
  };

  const record = (batch, at, most = Infinity) => {
    const kind = batch.kind[at];
    const hasText = kind === KIND.TEXT || kind === KIND.ERROR || kind === KIND.ISO;
    const f = batch.f[at];
    return {
      row: batch.row[at],
      col: batch.col[at],
      kind,
      num: hasText ? 0 : batch.num[at],
      text: hasText ? textOf(batch.texts, batch.num[at], most) : null,
      xf: batch.xf[at],
      formula: f === 0 ? null : f === FORMULA_DROPPED ? { type: "dropped", text: null, ref: null, anchor: null } : formulaOf(textOf(batch.formulas, f - 1, Math.max(most, 64))),
    };
  };

  const light = (batch, at) => {
    const kind = batch.kind[at];
    const hasText = kind === KIND.TEXT || kind === KIND.ERROR || kind === KIND.ISO;
    return { kind, num: hasText ? 0 : batch.num[at], text: hasText ? textOf(batch.texts, batch.num[at]) : null, formula: batch.f[at] !== 0 };
  };

  const sortedOver = () => (overKeys ??= Float64Array.from(over.keys()).sort());
  // The first of `keys` (sorted) that is `key` or more.
  const lowerKey = (keys, key) => {
    let low = 0;
    let high = keys.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (keys[mid] < key) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const cut = (written, most) => (most === Infinity ? written : { ...written, text: written.text === null ? null : written.text.slice(0, most), formula: written.formula?.text ? { ...written.formula, text: written.formula.text.slice(0, Math.max(most, 64)) } : written.formula });

  function each(top, bottom, fn, { most = Infinity, left = 0, right = ROW_CELLS - 1 } = {}) {
    if (over.size === 0) return eachRead(top, bottom, fn, most, left, right);
    const keys = sortedOver();
    let at = lowerKey(keys, top * ROW_CELLS);
    const until = (key) => {
      for (; at < keys.length && keys[at] < key; at += 1) {
        const written = over.get(keys[at]);
        if (!written.none && written.col >= left && written.col <= right) fn(cut(written, most));
      }
    };
    eachRead(top, bottom, (cell) => {
      const key = cell.row * ROW_CELLS + cell.col;
      until(key);
      if (keys[at] === key) until(key + 1);
      else fn(cell);
    }, most, left, right);
    until((bottom + 1) * ROW_CELLS);
  }
  function eachRead(top, bottom, fn, most, left, right) {
    if (index) {
      const { rows, refs } = index;
      for (let at = lowerRow(rows, 0, rows.length, top); at < rows.length && rows[at] <= bottom; at += 1) {
        if (index.cols[at] < left || index.cols[at] > right) continue;
        const ordinal = refs[at];
        const b = batchOf(ordinal);
        fn(record(batches[b], ordinal - starts[b], most));
      }
      return;
    }
    for (let b = locateOrdered(top); b < batches.length; b += 1) {
      const batch = batches[b];
      if (batch.firstRow > bottom) break;
      for (let at = lowerRow(batch.row, 0, batch.count, top); at < batch.count && batch.row[at] <= bottom; at += 1) if (batch.col[at] >= left && batch.col[at] <= right) fn(record(batch, at, most));
    }
  }

  // fn(batch, its cell) of the cell at a place, or null when there is none.
  function found(row, col, fn) {
    if (index) {
      const { rows, cols, refs } = index;
      let low = lowerRow(rows, 0, rows.length, row);
      let high = lowerRow(rows, low, rows.length, row + 1);
      while (low < high) {
        const mid = (low + high) >> 1;
        if (cols[mid] < col) low = mid + 1;
        else high = mid;
      }
      if (low >= rows.length || rows[low] !== row || cols[low] !== col) return null;
      const ordinal = refs[low];
      const b = batchOf(ordinal);
      return fn(batches[b], ordinal - starts[b]);
    }
    const b = locateOrdered(row);
    if (b >= batches.length) return null;
    const batch = batches[b];
    let at = lowerRow(batch.row, 0, batch.count, row);
    // the row's cells, in the order of their columns: a binary search over them
    const end = lowerRow(batch.row, at, batch.count, row + 1);
    let low = at;
    let high = end;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (batch.col[mid] < col) low = mid + 1;
      else high = mid;
    }
    at = low;
    return at < end && batch.col[at] === col ? fn(batch, at) : null;
  }
  const lightOf = ({ kind, num, text, formula }) => ({ kind, num, text, formula: Boolean(formula) });
  const written = (row, col) => (over.size ? over.get(row * ROW_CELLS + col) : undefined);
  const cell = (row, col) => {
    const own = written(row, col);
    return own ? (own.none ? null : own) : found(row, col, record);
  };
  const look = (row, col) => {
    const own = written(row, col);
    return own ? (own.none ? null : lightOf(own)) : found(row, col, light);
  };
  function column(col, fn) {
    if (over.size === 0) return columnRead(col, fn);
    const rows = sortedOver().filter((key) => key % ROW_CELLS === col).map((key) => (key - col) / ROW_CELLS);
    let at = 0;
    const until = (row) => {
      for (; at < rows.length && rows[at] < row; at += 1) {
        const own = over.get(rows[at] * ROW_CELLS + col);
        if (!own.none) fn(rows[at], lightOf(own));
      }
    };
    columnRead(col, (row, value) => {
      until(row);
      if (rows[at] === row) until(row + 1);
      else fn(row, value);
    });
    until(Infinity);
  }
  function columnRead(col, fn) {
    if (index) {
      for (let at = 0; at < index.cols.length; at += 1) {
        if (index.cols[at] !== col) continue;
        const b = batchOf(index.refs[at]);
        fn(index.rows[at], light(batches[b], index.refs[at] - starts[b]));
      }
      return;
    }
    for (const batch of batches) {
      const cols = batch.col;
      for (let at = 0; at < batch.count; at += 1) if (cols[at] === col) fn(batch.row[at], light(batch, at));
    }
  }

  const has = (row, col) => cell(row, col) !== null;

  // The last row before `row` the batches have a cell in, or -1.
  const rowBefore = (row) => {
    if (index) return index.rows[lowerRow(index.rows, 0, index.rows.length, row) - 1] ?? -1;
    const b = locateOrdered(row);
    const at = b < batches.length ? lowerRow(batches[b].row, 0, batches[b].count, row) : 0;
    return at > 0 ? batches[b].row[at - 1] : batches[b - 1]?.lastRow ?? -1;
  };
  function above(row, known = null) {
    const floor = known?.row ?? 0;
    for (let at = row; ;) {
      at = rowBefore(at);
      if (over.size) {
        const keys = sortedOver();
        const before = lowerKey(keys, Math.max(at + 1, floor) * ROW_CELLS);
        const last = lowerKey(keys, row * ROW_CELLS) - 1;
        // a row of the ones written that is nearer, with a cell left in it
        for (let i = last; i >= before; i -= 1) if (!over.get(keys[i]).none) return Math.floor(keys[i] / ROW_CELLS);
      }
      if (at < floor) return known?.at ?? -1;
      let any = false;
      each(at, at, () => (any = true), { most: 1 });
      if (any) return at;
      row = at;
    }
  }
  function tops() {
    const rows = new Int32Array(extent.cols).fill(-1);
    let left = rows.length; // the columns none was found of yet (a column with nothing in it: every cell is gone over)
    const note = (row, col) => {
      if (rows[col] !== -1 || (over.size && over.get(row * ROW_CELLS + col)?.none)) return;
      rows[col] = row;
      left -= 1;
    };
    if (index) for (let at = 0; at < index.rows.length && left; at += 1) note(index.rows[at], index.cols[at]);
    else for (let b = 0; b < batches.length && left; b += 1) for (let at = 0; at < batches[b].count && left; at += 1) note(batches[b].row[at], batches[b].col[at]);
    for (const { row, col, none } of over.values()) if (!none && (rows[col] === -1 || row < rows[col])) rows[col] = row;
    return rows;
  }
  // Whether a cell of the batches is an array's (a data table's) other cell: its formula is its first cell's.
  const isPart = (batch, at) => batch.f[at] !== FORMULA_DROPPED && textOf(batch.formulas, batch.f[at] - 1, 1) === "p";
  function uncalculated(all = false) {
    const known = lacking.get(all);
    if (known) return known;
    let total = 0;
    let first = -1;
    const note = (key) => {
      total += 1;
      if (first < 0 || key < first) first = key;
    };
    for (const batch of batches) {
      for (let at = 0; at < batch.count; at += 1) {
        if (batch.f[at] === 0 || (!all && batch.kind[at] !== KIND.NONE)) continue;
        const key = batch.row[at] * ROW_CELLS + batch.col[at];
        if (!over.has(key) && !isPart(batch, at)) note(key);
      }
    }
    for (const [key, { formula, kind }] of over) if (formula && formula.type !== "part" && (all || kind === KIND.NONE)) note(key);
    const answer = { count: total, first: first < 0 ? null : { row: Math.floor(first / ROW_CELLS), col: first % ROW_CELLS } };
    lacking.set(all, answer);
    return answer;
  }
  function put(records) {
    const weight = ({ text, formula }) => PUT_BYTES + 2 * ((text?.length ?? 0) + (formula?.text?.length ?? 0));
    let { rows, cols } = extent;
    const fresh = new Set(); // the cells there were none of
    for (const each of records) {
      const key = each.row * ROW_CELLS + each.col;
      const before = over.get(key);
      const was = before ? !before.none : has(each.row, each.col);
      overBytes += weight(each) - (before ? weight(before) : 0);
      over.set(key, each);
      if (!before) overKeys = null;
      if (was !== !each.none) count += each.none ? -1 : 1;
      if (each.none) continue;
      rows = Math.max(rows, each.row + 1);
      cols = Math.max(cols, each.col + 1);
      if (!was) fresh.add(key);
    }
    // (as finish: a merged area is part of the sheet once its first cell has a value)
    for (let at = 0; fresh.size > 0 && at + 3 < merges.length; at += 4) {
      if (!fresh.has(merges[at] * ROW_CELLS + merges[at + 1])) continue;
      rows = Math.max(rows, merges[at + 2] + 1);
      cols = Math.max(cols, merges[at + 3] + 1);
    }
    if (rows !== extent.rows || cols !== extent.cols) extent = { rows, cols };
    writes += 1;
    lacking.clear();
  }

  return {
    add(batch) {
      if (done) return;
      if (batch.unordered) ordered = false;
      if (batch.hidden.length) {
        hidden.push(batch.hidden);
        hiddenSorted = null;
      }
      grounds.add(batch.grounds);
      // a batch of hidden rows alone (of grounds alone) has no cell to find: it is not one of the batches searched
      if (batch.count === 0) {
        bytes += batch.hidden.byteLength;
        return;
      }
      if (batches.length > 0 && batch.firstRow <= batches[batches.length - 1].lastRow) ordered = false;
      starts.push(count);
      batches.push(batch);
      count += batch.count;
      bytes += batchBytes(batch);
      extent = { rows: Math.max(extent.rows, batch.lastRow + 1), cols: Math.max(extent.cols, batch.maxCol + 1) };
      rowsRead = Math.max(rowsRead, batch.lastRow + 1);
    },
    finish(meta) {
      if (done) return;
      done = true;
      degraded = meta.degraded ?? null;
      rowsRead = Math.max(rowsRead, meta.rows ?? 0);
      if (meta.unordered || !ordered) {
        // every cell's place as a key (row * 16384 + col, 34 bits) above its ordinal (30 bits): sorted natively
        const keys = new BigUint64Array(count);
        let ordinal = 0;
        let rows = 0;
        let cols = 0;
        for (const batch of batches) {
          for (let at = 0; at < batch.count; at += 1, ordinal += 1) {
            keys[ordinal] = (BigInt(batch.row[at] * ROW_CELLS + batch.col[at]) << 30n) | BigInt(ordinal);
            if (batch.row[at] + 1 > rows) rows = batch.row[at] + 1;
            if (batch.col[at] + 1 > cols) cols = batch.col[at] + 1;
          }
        }
        keys.sort();
        const sortedRows = new Uint32Array(count);
        const sortedCols = new Uint16Array(count);
        const refs = new Uint32Array(count);
        const mask = (1n << 30n) - 1n;
        for (let at = 0; at < count; at += 1) {
          const key = keys[at];
          const place = Number(key >> 30n);
          sortedRows[at] = Math.floor(place / ROW_CELLS);
          sortedCols[at] = place % ROW_CELLS;
          refs[at] = Number(key & mask);
        }
        index = { rows: sortedRows, cols: sortedCols, refs };
        bytes += sortedRows.byteLength + sortedCols.byteLength + refs.byteLength;
        extent = { rows, cols };
      }
      merges = meta.merges ?? new Uint32Array(0);
      rich = new Set(meta.rich ?? []);
      bytes += merges.byteLength + rich.size * 32;
      // a merged area past the cells is part of the sheet when its first cell has a value (looked up for EXTENDING_MOST at most)
      let { rows, cols } = extent;
      let looked = 0;
      for (let at = 0; at + 3 < merges.length && looked < EXTENDING_MOST; at += 4) {
        if (merges[at + 2] + 1 <= rows && merges[at + 3] + 1 <= cols) continue;
        looked += 1;
        if (!has(merges[at], merges[at + 1])) continue;
        rows = Math.max(rows, merges[at + 2] + 1);
        cols = Math.max(cols, merges[at + 3] + 1);
      }
      extent = { rows, cols };
    },
    cell,
    look,
    column,
    each,
    put,
    styleAt: (row, col) => (written(row, col) ?? found(row, col, (batch, at) => ({ xf: batch.xf[at] })))?.xf,
    grounds,
    emptied(top, bottom, fn) {
      if (over.size === 0) return;
      const keys = sortedOver();
      for (let at = lowerKey(keys, top * ROW_CELLS); at < keys.length && keys[at] < (bottom + 1) * ROW_CELLS; at += 1) {
        const written = over.get(keys[at]);
        if (written.none) fn(written.row, written.col, written.xf);
      }
    },
    above,
    tops,
    uncalculated,
    /** Whether the error at (row, col) stands for something else (the reader's meta `rich`), or may. */
    isRich: (row, col) => rich.has(row * ROW_CELLS + col) || rich.size >= RICH_MOST,
    hiddenRows() {
      if (!hiddenSorted) {
        const all = new Uint32Array(hidden.reduce((sum, each) => sum + each.length, 0));
        let at = 0;
        for (const each of hidden) {
          all.set(each, at);
          at += each.length;
        }
        all.sort();
        // each once (a row written twice is one row)
        let kept = 0;
        for (let from = 0; from < all.length; from += 1) if (kept === 0 || all[from] !== all[kept - 1]) all[kept++] = all[from];
        hiddenSorted = kept === all.length ? all : all.slice(0, kept);
        hidden = [hiddenSorted];
      }
      return hiddenSorted;
    },
    merges(top, bottom, left, right) {
      const out = [];
      for (let at = 0; at + 3 < merges.length; at += 4) {
        if (merges[at] <= bottom && merges[at + 2] >= top && merges[at + 1] <= right && merges[at + 3] >= left) out.push([merges[at], merges[at + 1], merges[at + 2], merges[at + 3]]);
      }
      return out;
    },
    /** Every merged area, four numbers each (as merges() gives them), one after another: to be read, never written into. */
    get mergeAreas() {
      return merges;
    },
    get count() {
      return count;
    },
    get bytes() {
      return bytes + overBytes + grounds.bytes;
    },
    get writes() {
      return writes;
    },
    get over() {
      return over.size;
    },
    get extent() {
      return extent;
    },
    get done() {
      return done;
    },
    get degraded() {
      return degraded;
    },
    get rowsRead() {
      return rowsRead;
    },
    /** Whether a window read now is right: the rows came in order (else only after finish, when they are put in order). */
    get ordered() {
      return ordered || index !== null;
    },
  };
}
