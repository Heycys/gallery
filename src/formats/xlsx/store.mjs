import { FORMULA_DROPPED, KIND, batchBytes } from "./sheet.mjs";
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
//   each(top, bottom, fn, { most })   fn(record) for each cell of rows top to bottom, in order (a text's, a formula's first `most`
//                           characters: a window reads no more of a cell than it shows)
//   hiddenRows()            the hidden rows (sorted, each once, a Uint32Array)
//   merges(top, bottom, left, right)   the merged areas that meet the window ([top, left, bottom, right] each)
//   bytes, count, extent, done, degraded, rowsRead, ordered (false while rows that came out of order wait for finish)
// `bytes` is what it holds: its batches (./sheet.mjs batchBytes, at most BYTES_MOST: the reader stops there), its merged areas and,
// for rows that came out of order, their index (16 bytes an area and 10 a cell: MERGES_MOST and UNORDERED_MOST of them at most).

const ROW_CELLS = 16384;
/** The merged areas past the sheet's cells looked at for its extent, at most. */
const EXTENDING_MOST = 100_000;

/** A formula's entry of a pool (./sheet.mjs formulaEntry) as { type, text, ref, anchor }. */
export function formulaOf(entry) {
  if (entry === null || entry === undefined) return null;
  const type = entry[0];
  const rest = entry.slice(1);
  if (type === "c") {
    if (rest.startsWith("?")) return { type: "child", text: null, ref: null, anchor: null, si: rest.slice(1) };
    const [row, col] = rest.split(",").map(Number);
    return { type: "child", text: null, ref: null, anchor: { row, col } };
  }
  if (type === "n") return { type: "normal", text: rest, ref: null, anchor: null };
  const cut = rest.indexOf("\u0001");
  const ref = cut < 0 ? "" : rest.slice(0, cut);
  const text = cut < 0 ? rest : rest.slice(cut + 1);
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
  let extent = { rows: 0, cols: 0 };
  let done = false;
  let degraded = null;
  let rowsRead = 0;
  let ordered = true;
  let index = null; // when the rows came out of order: { rows, cols, refs } sorted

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

  function each(top, bottom, fn, { most = Infinity } = {}) {
    if (index) {
      const { rows, refs } = index;
      for (let at = lowerRow(rows, 0, rows.length, top); at < rows.length && rows[at] <= bottom; at += 1) {
        const ordinal = refs[at];
        const b = batchOf(ordinal);
        fn(record(batches[b], ordinal - starts[b], most));
      }
      return;
    }
    for (let b = locateOrdered(top); b < batches.length; b += 1) {
      const batch = batches[b];
      if (batch.firstRow > bottom) break;
      for (let at = lowerRow(batch.row, 0, batch.count, top); at < batch.count && batch.row[at] <= bottom; at += 1) fn(record(batch, at, most));
    }
  }

  function cell(row, col) {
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
      return record(batches[b], ordinal - starts[b]);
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
    return at < end && batch.col[at] === col ? record(batch, at) : null;
  }

  const has = (row, col) => cell(row, col) !== null;

  return {
    add(batch) {
      if (done) return;
      if (batch.unordered) ordered = false;
      if (batch.hidden.length) {
        hidden.push(batch.hidden);
        hiddenSorted = null;
      }
      // a batch of hidden rows alone has no cell to find: it is not one of the batches searched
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
      bytes += merges.byteLength;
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
    each,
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
    get count() {
      return count;
    },
    get bytes() {
      return bytes;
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
