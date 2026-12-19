// A table's selected cells worked out (a table's core: docs/render.md "A table's controls"), nothing drawn: `sel` is
// { r0, c0, r1, c1, row? } in the places of the rows and columns a table shows (r0, c0 where it started, r1, c1 the cell the
// keys are at; `row`, a row picked by its handle: its cells lit across, none framed). The controller (./controller.mjs)
// keeps one; the drawing asks how a cell shows (cellClass) as it draws it.

/** Its rows and columns from the top left to the bottom right ({ top, bottom, left, right }), or null for none. */
export const areaOf = (sel) => sel && { top: Math.min(sel.r0, sel.r1), bottom: Math.max(sel.r0, sel.r1), left: Math.min(sel.c0, sel.c1), right: Math.max(sel.c0, sel.c1) };

/** Whether `area` (areaOf) is more than one cell. */
export const isMany = (area) => Boolean(area) && (area.bottom > area.top || area.right > area.left);

/** How many cells `area` holds. */
export const cellCount = (area) => (area ? (area.bottom - area.top + 1) * (area.right - area.left + 1) : 0);

/** One cell selected. */
export const oneCell = (r, c) => ({ r0: r, c0: c, r1: r, c1: c });

/** Every cell of `rows` rows and `columns` columns, from the first (the keys at the last). */
export const allCells = (rows, columns) => ({ r0: 0, c0: 0, r1: rows - 1, c1: columns - 1 });

/** `sel` kept within `rows` rows and `columns` columns: null where there are none (a row picked is a range once kept). */
export function clampSelection(sel, rows, columns) {
  if (!sel) return null;
  const maxR = rows - 1;
  const maxC = columns - 1;
  if (maxR < 0 || maxC < 0) return null;
  const k = (value, most) => Math.max(0, Math.min(value, most));
  return { r0: k(sel.r0, maxR), r1: k(sel.r1, maxR), c0: k(sel.c0, maxC), c1: k(sel.c1, maxC) };
}

/**
 * How a cell at r, c shows: " cursor" the one the keys are at (framed), " in-sel" one of a range of several or of a row
 * picked (lit), both, or "".
 */
export function cellClass(sel, r, c) {
  const area = areaOf(sel);
  if (!area) return "";
  const many = Boolean(sel.row) || isMany(area);
  const inside = r >= area.top && r <= area.bottom && c >= area.left && c <= area.right;
  return `${many && inside ? " in-sel" : ""}${sel.r1 === r && sel.c1 === c ? " cursor" : ""}`;
}

/**
 * The selection after the keys moved `dr` rows and `dc` columns from the cell they are at (none: from the first), within
 * `rows` and `columns`; `extend` (Shift): the range grown to there, else that cell alone.
 */
export function moveSelection(sel, dr, dc, extend, rows, columns) {
  const from = sel || oneCell(0, 0);
  const r = Math.max(0, Math.min(rows - 1, from.r1 + dr));
  const c = Math.max(0, Math.min(columns - 1, from.c1 + dc));
  return extend ? { ...from, r1: r, c1: c } : oneCell(r, c);
}

/** As far as the keys go with Ctrl or ⌘: to the end. */
const END = 9999;

/**
 * What a key moves: { dr, dc, extend } for an arrow (Shift grows the range, Ctrl or ⌘ goes to the end) and Tab (Shift+Tab
 * back; never grows), else null.
 */
export function keyStep(key, { mod = false, shift = false } = {}) {
  const far = mod ? END : 1;
  switch (key) {
    case "ArrowDown": return { dr: far, dc: 0, extend: shift };
    case "ArrowUp": return { dr: -far, dc: 0, extend: shift };
    case "ArrowLeft": return { dr: 0, dc: -far, extend: shift };
    case "ArrowRight": return { dr: 0, dc: far, extend: shift };
    case "Tab": return { dr: 0, dc: shift ? -1 : 1, extend: false };
  }
  return null;
}

/**
 * Where a block of cells `block` (rows of words) pasted lands: from `at` ({ r, c }: a cell being edited pasted into), else
 * from the selection's top left, else (nothing selected) under the last of `rows`; one value over a range of several fills
 * it. A line past the last row lands in a row put after it, where `addRows`; else it is left out; words past the last of
 * `columns` are left out. Returns { cells: [{ r, c, text }] (r past the last row: the new rows' places), added (how many
 * rows put in), start: { r, c }, tall, wide }, or null where the block is empty.
 */
export function pastePlan(block, { sel = null, at = null, rows, columns, addRows = true }) {
  if (!block?.length) return null;
  const area = areaOf(sel);
  const start = at || (area ? { r: area.top, c: area.left } : { r: rows, c: 0 });
  const cells = [];
  let added = 0;
  if (!at && block.length === 1 && block[0].length === 1 && isMany(area)) {
    for (let r = area.top; r <= area.bottom; r++) for (let c = area.left; c <= area.right; c++) cells.push({ r, c, text: block[0][0] });
  } else {
    block.forEach((line, i) => {
      const r = start.r + i;
      if (r >= rows) {
        if (!addRows) return;
        added++;
      }
      line.forEach((text, j) => { if (start.c + j < columns) cells.push({ r, c: start.c + j, text }); });
    });
  }
  return { cells, added, start, tall: block.length, wide: Math.min(block[0].length, columns - start.c) };
}
