// The grounds of a sheet's cells (docs/folders.md "Excel workbooks", "Colours"): the plain colours its cells stand on, kept beside the
// cells (./sheet.mjs, ./store.mjs), above all of cells with nothing in them (an input area marked yellow), of which no record is kept.
// Pure. A ground is a cell's own style's, else its row's (<row s customFormat>), else its column's (<col style>); in areas, never a cell
// at a time: the cells of a row side by side on one ground are a run, a run the row above has the same is an area growing down.
//   - An area is five numbers: top, left, bottom, right (the sheet's, from 0) and its colour (0xRRGGBB; NONE: no ground there, where
//     its row or column has one). A row's own style is an area too, from ROW to ROW: its cells but the ones of its own areas.
//   - An area whose cells all hold something is not kept: each such cell's record says its style (a million rows striped cost nothing).
//   - A workbook with no ground at all (`groundsOf` null) is read as if this were not here.
//   - Once `most` areas are kept (./index.mjs LIMITS.GROUNDS_MOST) none is of the rows from there on (`cut`): the sheet itself is whole,
//     and may be changed.
// The reader hands over the areas that are done with each batch, and the ones its last row leaves growing as they stand (`growing`: each
// batch's in the place of the batch's before), so that a window is painted right before the sheet is read to its end.

/** No ground, where the row or the column has one (an area's fifth number). */
export const NONE = 0xffffffff;
export const WHITE = 0xffffff;
/** The column a row's own style stands at in an area (left and right): past every column. */
export const ROW = 0xffff;
/** An area's numbers, and its bytes. */
const FIELDS = 5;
export const AREA_BYTES = FIELDS * 4;
const COLS = 16384;

/** The colour of each cell format `xfs` (./styles.mjs) as one number, NONE for none; null when none of them has a ground. */
export function groundsOf(xfs) {
  if (!xfs?.some((xf) => xf.ground)) return null;
  return Uint32Array.from(xfs, (xf) => (xf.ground ? Number.parseInt(xf.ground, 16) : NONE));
}
/** A ground of these as six hex digits (null: none). */
export const hexOfGround = (ground) => (ground === NONE || ground === undefined ? null : ground.toString(16).padStart(6, "0"));

const growable = () => {
  let data = new Uint32Array(64 * FIELDS);
  let count = 0;
  return {
    add(top, left, bottom, right, ground) {
      const at = count * FIELDS;
      if (at === data.length) {
        const grown = new Uint32Array(data.length * 2);
        grown.set(data);
        data = grown;
      }
      data[at] = top;
      data[at + 1] = left;
      data[at + 2] = bottom;
      data[at + 3] = right;
      data[at + 4] = ground;
      count += 1;
    },
    take() {
      const out = data.slice(0, count * FIELDS);
      if (data.length > 1 << 16) data = new Uint32Array(64 * FIELDS);
      count = 0;
      return out;
    },
    get count() {
      return count;
    },
  };
};

/**
 * The grounds of one sheet as its part is read (`of`: groundsOf's; `most` areas): col(first, last, xf) of each <col> with a style;
 * row(index, xf or null) as a row starts (its own style, where it has one), cell(col, xf, blank) for each <c> in it, end() as it ends;
 * stop(): nothing more is kept (the sheet's cells are not either); take(): what a batch hands over, { areas, growing } or null for
 * nothing new; `cut`: the row from which none is kept (`most` reached), or null.
 */
export function createGroundReader(of, most) {
  const cols = new Uint32Array(COLS).fill(NONE);
  let anyCol = false;
  const at = (xf) => of[xf] ?? NONE;
  const done = growable();
  let kept = 0;
  let cut = null;
  let stopped = false;
  let fresh = false; // whether anything came since the last take
  // The runs the last row left growing, and this row's: { left, right, ground, top, blank }.
  let growing = [];
  let runs = [];
  let index = -1;
  let inRow = false;
  let own = null; // this row's own ground, or null
  // This row's cells, as they are written.
  const cellCols = new Uint16Array(COLS);
  const cellGrounds = new Uint32Array(COLS);
  const cellBlank = new Uint8Array(COLS);
  let cells = 0;
  let sorted = true;

  const close = (run, bottom) => {
    if (!run.blank) return;
    kept += 1;
    fresh = true;
    done.add(run.top, run.left, bottom, run.right, run.ground);
  };
  const closeAll = () => {
    for (const run of growing) close(run, index);
    growing = [];
  };
  const add = (col, ground, blank) => {
    const last = runs[runs.length - 1];
    if (last && last.right === col - 1 && last.ground === ground) {
      last.right = col;
      last.blank ||= blank;
    } else runs.push({ left: col, right: col, ground, top: index, blank });
  };

  return {
    col(first, last, xf) {
      const ground = at(xf);
      if (ground === NONE) return null;
      anyCol = true;
      cols.fill(ground, first, last + 1);
      return ground;
    },
    row(row, xf) {
      if (stopped) return;
      if (row !== index + 1) closeAll();
      index = row;
      inRow = true;
      own = xf === null ? null : at(xf);
      cells = 0;
      sorted = true;
    },
    cell(col, xf, blank) {
      if (stopped || !inRow || cells >= COLS) return;
      const ground = at(xf);
      // (a cell with a value and no ground needs no word here, one that breaks nothing off neither)
      if (ground === NONE && (!blank || (own ?? cols[col]) === NONE)) return;
      if (cells > 0 && col <= cellCols[cells - 1]) sorted = false;
      cellCols[cells] = col;
      cellGrounds[cells] = ground;
      cellBlank[cells] = blank ? 1 : 0;
      cells += 1;
    },
    end() {
      if (stopped || !inRow) return;
      inRow = false;
      runs = [];
      if (sorted) for (let i = 0; i < cells; i += 1) add(cellCols[i], cellGrounds[i], cellBlank[i] === 1);
      else {
        const order = Array.from({ length: cells }, (_, i) => i).sort((a, b) => cellCols[a] - cellCols[b] || a - b);
        order.forEach((i, n) => {
          if (n + 1 === order.length || cellCols[order[n + 1]] !== cellCols[i]) add(cellCols[i], cellGrounds[i], cellBlank[i] === 1);
        });
      }
      if (own !== null && (own !== NONE || anyCol)) runs.push({ left: ROW, right: ROW, ground: own, top: index, blank: true });
      // Each run of the row above that this row goes on with grows; the others are done.
      let next = 0;
      for (const run of growing) {
        while (next < runs.length && runs[next].left < run.left) next += 1;
        const same = runs[next];
        if (same && same.left === run.left && same.right === run.right && same.ground === run.ground) {
          same.top = run.top;
          same.blank ||= run.blank;
          if (same.blank) fresh = true;
        } else close(run, index - 1);
      }
      growing = runs;
      if (runs.some((run) => run.blank && run.top === index)) fresh = true;
      if (kept < most) return;
      closeAll();
      stopped = true;
      cut = index + 1;
    },
    stop() {
      closeAll();
      stopped = true;
    },
    take() {
      if (!fresh) return null;
      fresh = false;
      const now = growable();
      for (const run of growing) if (run.blank) now.add(run.top, run.left, index, run.right, run.ground);
      return { areas: done.take(), growing: now.take() };
    },
    get cut() {
      return cut;
    },
  };
}

/** The grounds of one sheet as the server's thread holds them: add(what take gave), and rows(…) painted of them. */
export function createGrounds() {
  const parts = [];
  let growing = new Uint32Array(0);
  let bytes = 0;
  // How far the cells' grounds reach that are seen on a page (extent, below): the done areas', and the growing ones' with them.
  let reached = { rows: 0, cols: 0 };
  let extent = reached;
  const reach = ({ rows, cols }, data) => {
    for (let at = 0; at < data.length; at += FIELDS) {
      if (data[at + 4] === NONE || data[at + 4] === WHITE) continue;
      rows = Math.max(rows, data[at + 2] + 1);
      if (data[at + 1] !== ROW) cols = Math.max(cols, data[at + 3] + 1);
    }
    return { rows, cols };
  };
  const each = (top, bottom, fn) => {
    const look = (data) => {
      for (let at = 0; at < data.length; at += FIELDS) if (data[at] <= bottom && data[at + 2] >= top) fn(data[at], data[at + 1], data[at + 2], data[at + 3], data[at + 4]);
    };
    parts.forEach(look);
    look(growing);
  };
  return {
    add(taken) {
      if (!taken) return;
      if (taken.areas.length) parts.push(taken.areas);
      bytes += taken.areas.byteLength + taken.growing.byteLength - growing.byteLength;
      growing = taken.growing;
      reached = reach(reached, taken.areas);
      extent = reach(reached, growing);
    },
    /** fn(top, left, bottom, right, ground) of every area that meets rows `top` to `bottom`. */
    each,
    get bytes() {
      return bytes;
    },
    get areas() {
      return bytes / AREA_BYTES;
    },
    /**
     * The rows and columns the grounds reach (a column's own not counted, nor a row's own across: those go on to the sheet's end), but
     * for white ones: a maker takes the lines away from a whole sheet with them, and nothing of it is to be scrolled to.
     */
    get extent() {
      return extent;
    },
  };
}
