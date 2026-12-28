import { NONE, ROW, WHITE, groundsOf, hexOfGround } from "../formats/xlsx/grounds.mjs";

// The grounds of a window's cells as its page paints them (docs/folders.md "Excel workbooks", "Colours"): of each row, the runs of columns on one
// colour, [first, last, "rrggbb"]… one after another, cells with nothing in them among them. What stands over what: a column's own, the
// row's own, the areas of the sheet's cells (../formats/xlsx/grounds.mjs), then the style of each cell the store has a record of (one
// with a value, one an edit wrote or emptied). Pure of a workbook's lists: `book` its catalog, `store` a sheet's, `cols` its <cols>.

const known = new WeakMap(); // a catalog's cell formats → their colours (groundsOf)
/** The colours of the cell formats of `styles` (a catalog's), worked out once; null: it has no ground. */
export function groundsIn(styles) {
  if (!styles?.xfs) return null;
  if (!known.has(styles.xfs)) known.set(styles.xfs, groundsOf(styles.xfs));
  return known.get(styles.xfs);
}
/** The ground cell format `xf` of `styles` gives a cell (six hex digits, or null). */
export const groundOfFormat = (styles, xf) => hexOfGround(groundsIn(styles)?.[xf]);
const isGround = (value) => value !== NONE && value !== undefined;
const numberOf = (hex) => (hex ? Number.parseInt(hex, 16) : NONE);
/** The ground of column `col` of a sheet whose <cols> are `cols`: the last one that says it. */
const ofColumn = (cols, col) => {
  let ground = null;
  for (const each of cols ?? []) if (col >= each.min && col <= each.max) ground = each.ground ?? null;
  return ground;
};

/**
 * The painter of rows `rows` (the sheet's, in order) and columns `left` to `right`, or null where nothing there can have a ground:
 * cell(row, col, xf) of each cell the store has there, then runs(row) (an array, empty for none).
 */
export function createPainter({ styles, store, cols }, rows, left, right) {
  const of = groundsIn(styles);
  if (!of || !rows.length || right < left) return null;
  const width = right - left + 1;
  const at = new Map(rows.map((row, index) => [row, index]));
  const grounds = new Uint32Array(rows.length * width).fill(NONE);
  const fill = (index, from, to, ground) => grounds.fill(ground, index * width + Math.max(from, left) - left, index * width + Math.min(to, right) - left + 1);
  for (const { min, max, ground } of cols ?? []) if (max >= left && min <= right) for (let index = 0; index < rows.length; index += 1) fill(index, min, max, numberOf(ground));
  const top = rows[0];
  const bottom = rows[rows.length - 1];
  // Rows `from` to `to` of the sheet as places in `rows` (its hidden ones are left out there).
  const each = (from, to, fn) => {
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (rows[mid] < from) low = mid + 1;
      else high = mid;
    }
    for (let index = low; index < rows.length && rows[index] <= to; index += 1) fn(index);
  };
  store.grounds.each(top, bottom, (from, first, to, last, ground) => {
    if (first === ROW) each(from, to, (index) => fill(index, left, right, ground));
  });
  store.grounds.each(top, bottom, (from, first, to, last, ground) => {
    if (first !== ROW && first <= right && last >= left) each(from, to, (index) => fill(index, first, last, ground));
  });
  const cell = (row, col, xf) => {
    const index = at.get(row);
    if (index !== undefined && col >= left && col <= right) grounds[index * width + col - left] = of[xf] ?? NONE;
  };
  store.emptied(top, bottom, cell);
  return {
    cell,
    /** The ground of one cell (six hex digits, null for none); undefined: not in this window. */
    at(row, col) {
      const index = at.get(row);
      return index === undefined || col < left || col > right ? undefined : hexOfGround(grounds[index * width + col - left]);
    },
    runs(row) {
      const index = at.get(row);
      const out = [];
      if (index === undefined) return out;
      for (let col = 0; col < width; col += 1) {
        const ground = grounds[index * width + col];
        if (!isGround(ground)) continue;
        let last = col;
        while (last + 1 < width && grounds[index * width + last + 1] === ground) last += 1;
        out.push(col + left, last + left, hexOfGround(ground));
        col = last;
      }
      return out;
    },
  };
}

/** The grounds of the cells `places` ([[row, col]…]: merged areas' first cells, above the window or left of it), in their order: six hex digits, or null. */
export function groundsAt({ styles, store, cols }, places) {
  const of = groundsIn(styles);
  if (!of || !places.length) return places.map(() => null);
  const order = places.map(([row, col], index) => ({ row, col, index, own: undefined, cell: undefined })).sort((a, b) => a.row - b.row);
  store.grounds.each(order[0].row, order[order.length - 1].row, (top, left, bottom, right, ground) => {
    let low = 0;
    let high = order.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (order[mid].row < top) low = mid + 1;
      else high = mid;
    }
    for (let at = low; at < order.length && order[at].row <= bottom; at += 1) {
      const place = order[at];
      if (left === ROW) place.own = ground;
      else if (place.col >= left && place.col <= right) place.cell = ground;
    }
  });
  const out = new Array(places.length);
  for (const { row, col, index, own, cell } of order) {
    const xf = store.styleAt(row, col); // (a cell the store has no record of: undefined)
    const ground = xf !== undefined ? of[xf] : cell ?? own;
    out[index] = ground === undefined && xf === undefined ? ofColumn(cols, col) : hexOfGround(ground);
  }
  return out;
}

const reached = new WeakMap(); // a store → { writes, of, extent }: how far the grounds of the cells an edit emptied, or coloured, reach
/**
 * How far sheet `store` shows (`styles` its catalog's): its cells' extent, grown to the grounds there are past them (white ones not: the
 * extent of ../formats/xlsx/grounds.mjs), those of blank cells an edit wrote with them. The extent itself where they reach no further.
 */
export function extentShown(store, styles) {
  const own = store.extent;
  let { rows, cols } = store.grounds.extent;
  const of = store.over ? groundsIn(styles) : null;
  if (of) {
    let known = reached.get(store);
    if (known?.writes !== store.writes || known.of !== of) {
      const extent = { rows: 0, cols: 0 };
      store.emptied(0, Infinity, (row, col, xf) => {
        if (!isGround(of[xf]) || of[xf] === WHITE) return;
        extent.rows = Math.max(extent.rows, row + 1);
        extent.cols = Math.max(extent.cols, col + 1);
      });
      reached.set(store, (known = { writes: store.writes, of, extent }));
    }
    rows = Math.max(rows, known.extent.rows);
    cols = Math.max(cols, known.extent.cols);
  }
  return rows <= own.rows && cols <= own.cols ? own : { rows: Math.max(rows, own.rows), cols: Math.max(cols, own.cols) };
}
