// Where things stand on an Excel workbook's page (docs/folders.md "Excel workbooks"; index.mjs, grid.mjs), worked out and nothing drawn.
// The page counts rows and columns as it shows them: a row as shown is the sheet's own with its hidden rows left out (the server maps
// them: src/server/folder-sheets.mjs rowOfShown), a column as shown is a place of `list`, the sheet's own columns in order with the
// hidden ones left out (the page's to work out: the sheet's <cols> say them). A merged area is the server's (its own rows and columns
// and the rows shown it covers), made places here. Pure: no DOM; tests/unit/sheet-view-map.mjs.
import { plainPx, pxOfWidth, shownPx } from "../../../shared/column-widths.mjs";

import { areaOf } from "../../../shared/grid/select.mjs";

/** The last column a sheet may have (XFD), from 0. */
export const MAX_COLS = 16384;

/** px of the widest digit where the sheet's head is not here yet: Calibri 11's. */
const DIGIT = 7;

/** The characters of a cell's text a window carries (src/server/folder-sheets.mjs SHOWN_MOST): one this long may be cut. */
export const SHOWN_MOST = 1000;

/** Column `col` (from 0) as its letters: 0 A, 25 Z, 26 AA, 16383 XFD. */
export function lettersOf(col) {
  let letters = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return letters;
}

/** Row `r` and column `c` of a sheet (from 0) as Excel writes them: B12. */
export const addressOf = (r, c) => `${lettersOf(c)}${r + 1}`;

/** Letters (any case) as a column from 0, -1 where they are none (or past XFD). */
function columnOfLetters(letters) {
  let col = 0;
  for (const char of letters.toUpperCase()) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) return -1;
    col = col * 26 + (code - 64);
    if (col > MAX_COLS) return -1;
  }
  return col - 1;
}

/**
 * A place in a workbook as an address writes it (the page's ?at=, gallery open --cell): `销售!B12`, `'成本 & 费用'!$C$3` (a name in
 * quotes, a quote in it doubled), `B12` (no sheet: the one shown). → { sheet: its name or null, row, col } (from 0), or null where it
 * says no cell.
 */
export function parseAt(text) {
  const words = String(text ?? "").trim();
  if (!words) return null;
  let sheet = null;
  let cell = words;
  const bang = words.lastIndexOf("!");
  if (bang >= 0) {
    const named = words.slice(0, bang).trim();
    cell = words.slice(bang + 1).trim();
    sheet = /^'.*'$/s.test(named) ? named.slice(1, -1).replace(/''/g, "'") : named;
    if (!sheet) return null;
  }
  const match = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(cell);
  if (!match) return null;
  const col = columnOfLetters(match[1]);
  const row = Number(match[2]) - 1;
  if (col < 0 || row < 0 || row > 1_048_575) return null;
  return { sheet, row, col };
}

/** A sheet's name as an address writes it (parseAt's other way): a plain name as it is, any other in quotes (a quote in it doubled): 销售, 'Q1 report'. */
export const quoteSheet = (name) => (/^[\p{L}\p{N}_.]+$/u.test(name) && !/^\d+$/.test(name) ? name : `'${String(name).replace(/'/g, "''")}'`);

/** The number of `sorted`'s values at most `value` (a binary search). */
export function upTo(sorted, value) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid] <= value) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * The columns shown of a sheet whose head (the server's facts: `cols` [{ min, max, width?, hidden? }] from 0, `defaultColWidth`,
 * `baseColWidth`, `digit`: px of its font's widest digit) is `head`, each as wide as Excel shows it (src/shared/column-widths.mjs; `drawn`:
 * Map col → px, the ones the reader drew, not in the file yet: ./widths.mjs): its columns as far as `extentCols` and on to fill a view
 * `view` px wide (the grid goes on, as Excel's: the empty ones past the sheet's as far as the view's right edge, the last of them cut
 * there), the hidden ones left out.
 * → { list (the sheet's columns, in order), lefts, widths (px, of each place), total, content (px of the sheet's own: its columns
 * up to the extent, how far it scrolls across: never the empty ones drawn to fill the view), hidden (a Set of the sheet's) }.
 */
export function layoutColumns(head, { extentCols = 0, view = 0, drawn = null } = {}) {
  const digit = head?.digit ?? DIGIT;
  const plain = shownPx(plainPx(head, digit), digit);
  const hidden = new Set();
  const sized = new Map();
  for (const each of head?.cols ?? []) {
    // (A run over the whole sheet, min 1 max 16384, a style alone: its width, never more columns than the extent and the view's.)
    for (let col = Math.max(0, each.min); col <= Math.min(each.max, MAX_COLS - 1); col++) {
      if (each.hidden) hidden.add(col);
      else if (each.width) sized.set(col, shownPx(pxOfWidth(each.width, digit), digit));
    }
  }
  for (const [col, px] of drawn ?? []) sized.set(col, px);
  const wanted = Math.max(1, extentCols);
  const list = [];
  const lefts = [];
  const widths = [];
  let total = 0;
  let content = 0;
  for (let col = 0; col < MAX_COLS && (col < wanted || total < view); col++) {
    if (hidden.has(col)) continue;
    const width = sized.get(col) ?? plain;
    list.push(col);
    lefts.push(total);
    widths.push(width);
    total += width;
    if (col < extentCols) content = total;
  }
  return { list, lefts, widths, total, content, hidden };
}

/**
 * The lines a cell shows of its words `text` (its lines split at its line breaks) where `height` px are room for lines (a row's, a
 * merged area's, less a row's own room from its top and bottom: grid.mjs INSET each) whose lines are `line` px each, as its file
 * lays it out (`wrap`: the window's `w`, its line breaks lines; none: Excel shows its words on one line, so its lines joined by a
 * space, the card has them as they are) and aligns it down (`valign`: the window's `v`, none the bottom, Excel's default): as many
 * as fit whole (one at least), never a line cut through (Excel's own cuts them): the bottom's its last ones, the top's (and
 * justify's, distributed's) its first ones, a centered one's its middle ones (from (lines - fit) / 2 down: of an even count the
 * upper), its words cut at SHOWN_MOST (`partial`) its first ones (its last lines are not here). → { text (the lines shown, joined),
 * more (whether what shows is less than its words as they are: lines left out, or joined on one line) }.
 */
export function linesShown(text, { height, line, valign = "bottom", wrap = false, partial = false }) {
  const words = String(text ?? "");
  if (!words.includes("\n")) return { text: words, more: false };
  const lines = words.split(/\r?\n/);
  if (!wrap) return { text: lines.join(" "), more: true };
  const fit = Math.max(1, Math.floor((height + 0.01) / line));
  if (lines.length <= fit) return { text: lines.join("\n"), more: false };
  const bottom = !valign || valign === "bottom";
  const from = partial ? 0 : bottom ? lines.length - fit : valign === "center" ? Math.floor((lines.length - fit) / 2) : 0;
  return { text: lines.slice(from, from + fit).join("\n"), more: true };
}

/** The place of the sheet's column `col` among `list` (the columns shown), or -1 where it is hidden (or past them). */
export function placeOfColumn(list, col) {
  const at = upTo(list, col) - 1;
  return at >= 0 && list[at] === col ? at : -1;
}

/** The place of the first column shown at or after the sheet's column `col` (a hidden one's next), or list.length. */
export const placeFrom = (list, col) => upTo(list, col - 1);

/** The place whose box holds `x` px past the first column's left, among places `from` to `to` (inclusive). */
export function placeAtX(lefts, widths, x, from = 0, to = lefts.length - 1) {
  let low = from;
  let high = to;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (lefts[mid] <= x) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * The frozen pane as the page draws it: `rows` the rows shown that stand still (the server's facts' frozenRows), `cols` the places
 * that do (the sheet's frozen columns shown: those of `list` before head.frozen.cols), or the reader's own of either (`chosen`:
 * { rows, cols }, each a count of the rows or places shown, null the file's: 表格设置 › 固定行, 固定列), each group none where it
 * takes more than half the view (`room`: { width, height } of the cells' part of the view; 0: not laid out yet, any fits).
 * → { rows, cols, width, height }.
 */
export function frozenOf({ frozen = null, frozenRows = 0, chosen = null, list, widths, row, room = { width: 0, height: 0 }, shownRows = Infinity }) {
  const own = (n) => Number.isInteger(n) && n >= 0;
  let cols = own(chosen?.cols) ? Math.min(chosen.cols, list.length) : frozen?.cols ? upTo(list, frozen.cols - 1) : 0;
  let width = 0;
  for (let at = 0; at < cols; at++) width += widths[at];
  if (cols && room.width && width > room.width / 2) {
    cols = 0;
    width = 0;
  }
  let rows = Math.max(0, Math.min(own(chosen?.rows) ? chosen.rows : frozenRows, shownRows));
  if (rows && room.height && rows * row > room.height / 2) rows = 0;
  return { rows, cols, width, height: rows * row };
}

/**
 * The merged areas of the server's windows (`merges`: [{ area: [top, left, bottom, right] of the sheet's, rows: [first, last] shown,
 * cell }]) as places: { top, bottom, left, right, area, cell }, the hidden columns left out (one of hidden columns alone: none).
 */
export function mergePlaces(merges, list) {
  const out = [];
  for (const merge of merges ?? []) {
    const left = placeFrom(list, merge.area[1]);
    const right = upTo(list, merge.area[3]) - 1;
    if (right < left || merge.rows[1] < merge.rows[0]) continue;
    out.push({ top: merge.rows[0], bottom: merge.rows[1], left, right, area: merge.area, cell: merge.cell ?? null, ground: merge.g ?? null });
  }
  return out;
}

/** The merged area (of `places`, mergePlaces's) that holds row `r`, column `c` (places), or null. */
export function mergeAt(places, r, c) {
  for (const place of places) if (r >= place.top && r <= place.bottom && c >= place.left && c <= place.right) return place;
  return null;
}

/** Whether the merged area `place` is more than one place (a merge of hidden rows or columns but one shows as a cell). */
export const isMerged = (place) => Boolean(place) && (place.bottom > place.top || place.right > place.left);

/**
 * `area` ({ top, bottom, left, right }: ../../../shared/grid/select.mjs areaOf) grown to hold every merged area it meets (as Excel's
 * selection does: a merge is never selected in part).
 */
export function grownToMerges(area, places) {
  if (!area) return area;
  const grown = { ...area };
  for (let changed = true, rounds = 0; changed && rounds < 64; rounds++) {
    changed = false;
    for (const place of places) {
      if (place.bottom < grown.top || place.top > grown.bottom || place.right < grown.left || place.left > grown.right) continue;
      if (place.top < grown.top) [grown.top, changed] = [place.top, true];
      if (place.bottom > grown.bottom) [grown.bottom, changed] = [place.bottom, true];
      if (place.left < grown.left) [grown.left, changed] = [place.left, true];
      if (place.right > grown.right) [grown.right, changed] = [place.right, true];
    }
  }
  return grown;
}

/**
 * What selection `sel` holds of a grid of `rows` and `columns`: its area grown to the merged areas it meets. The columns of a letter pressed
 * and the rows of a number (`sel.whole` "cols", "rows") are those alone, whatever is merged across them, as Excel's: a title over the
 * whole table does not make one column the table.
 */
export function heldBy(sel, places, { rows, columns }) {
  const area = areaOf(sel);
  if (!area) return null;
  if (sel.whole === "cols") return { ...area, top: 0, bottom: rows - 1 };
  if (sel.whole === "rows") return { ...area, left: 0, right: columns - 1 };
  return grownToMerges(area, places);
}

/**
 * The first cell of column place `c`, of row place `r` (the other null) that is its own: none a merged area from another column or row
 * covers, whose words a key pressed there would write over. → a place, 0 where there is none in the first `most`.
 */
export function firstOwn(places, { r = null, c = null }, most) {
  const across = r === null;
  const [from, to] = across ? ["left", "top"] : ["top", "left"];
  const end = across ? "bottom" : "right";
  for (let at = 0; at < most;) {
    const place = across ? mergeAt(places, at, c) : mergeAt(places, r, at);
    if (!place || (place[from] === (across ? c : r) && place[to] === at)) return at;
    at = place[end] + 1;
  }
  return 0;
}

/**
 * Where the keys go from the cell at `r`, `c` (places) by `dr`, `dc` (one of them ±1), out of the merged area it is in first, onto a
 * merged area's first cell where it lands in one, within `rows` and `columns`. → { r, c }.
 */
export function stepFrom(r, c, dr, dc, { places, rows, columns }) {
  const from = mergeAt(places, r, c);
  let nextR = r + dr;
  let nextC = c + dc;
  if (from) {
    if (dr > 0) nextR = from.bottom + 1;
    else if (dr < 0) nextR = from.top - 1;
    if (dc > 0) nextC = from.right + 1;
    else if (dc < 0) nextC = from.left - 1;
    if (!dr) nextR = from.top;
    if (!dc) nextC = from.left;
  }
  nextR = Math.max(0, Math.min(rows - 1, nextR));
  nextC = Math.max(0, Math.min(columns - 1, nextC));
  const into = mergeAt(places, nextR, nextC);
  return into ? { r: into.top, c: into.left } : { r: nextR, c: nextC };
}

// ---------- what each sheet keeps (the browser's tab: sessionStorage) ----------

/**
 * What a workbook's page keeps of each sheet in this tab of the browser (`storage`: sessionStorage, or none; `key`: the workbook's),
 * so that a sheet switched back to, and the page loaded again, show it as it was: the sheet shown (`shown`, its name) and each one's
 * { x, y (the scroll: px), sel (the selection, places), q (the find's words) } by its name. An older page's (the name alone) read too.
 */
export function createSheetMemory(storage, key) {
  let kept = { shown: null, sheets: {} };
  try {
    const said = storage?.getItem(key) ?? null;
    if (said) {
      const read = said.startsWith("{") ? JSON.parse(said) : { shown: said };
      kept = { shown: typeof read.shown === "string" ? read.shown : null, sheets: read.sheets && typeof read.sheets === "object" ? read.sheets : {} };
    }
  } catch {
    // nothing kept, or another page's words
  }
  const write = () => {
    try {
      storage?.setItem(key, JSON.stringify(kept));
    } catch {
      // a browser that keeps nothing
    }
  };
  // At most this many sheets' places kept (a workbook of hundreds of sheets walked through).
  const MOST = 64;
  return {
    get shown() {
      return kept.shown;
    },
    show(name) {
      kept.shown = name;
      write();
    },
    of: (name) => (Object.hasOwn(kept.sheets, name) ? kept.sheets[name] : null),
    /** Sheet `from` is called `to` now. */
    renamed(from, to) {
      if (kept.shown === from) kept.shown = to;
      const { [from]: place, ...others } = kept.sheets;
      if (place) kept.sheets = { ...others, [to]: place };
      write();
    },
    keep(name, place) {
      if (typeof name !== "string") return;
      delete kept.sheets[name];
      kept.sheets[name] = place;
      const names = Object.keys(kept.sheets);
      for (const old of names.slice(0, Math.max(0, names.length - MOST))) delete kept.sheets[old];
      write();
    },
  };
}

/**
 * The sheets of a workbook that have another name in `after` than in `before` (each [{ name, id }], the file's own ids): [{ from, to }]. Where
 * one took another's name: none, unless `ours`, nobody but Gallery having written the file between the two. (Another program may have
 * numbered the sheets anew by their places: two that changed places would look like two that changed names.)
 */
export function sheetsRenamed(before, after, ours = false) {
  const names = new Map(before.filter(({ id }) => id).map(({ id, name }) => [id, name]));
  const out = after.filter(({ id, name }) => names.has(id) && names.get(id) !== name).map(({ id, name }) => ({ from: names.get(id), to: name }));
  return !ours && out.some(({ to }) => before.some(({ name }) => name === to)) ? [] : out;
}
/** `names` (sheetsRenamed's) to be followed one after another: those handed on from sheet to sheet each through one no sheet can have, so that none is taken for the other's. */
export const inSteps = (names) => (!names.some(({ to }) => names.some(({ from }) => from === to)) ? names
  : [...names.map(({ from }, i) => ({ from, to: `\u0001${i}` })), ...names.map(({ to }, i) => ({ from: `\u0001${i}`, to }))]);
