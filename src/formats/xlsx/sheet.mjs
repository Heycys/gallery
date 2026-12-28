import { createGroundReader, hexOfGround } from "./grounds.mjs";
import { LimitError } from "./package.mjs";
import { createRichText, createTextPool, poolBuffers, unescapeText } from "./strings.mjs";
import { TEXT_MOST } from "./xml.mjs";

// A worksheet's part read as it streams, into cells kept as columns of fixed-size numbers (docs/folders.md "Excel workbooks"):
// a batch is row (Uint32, the sheet's row, from 0), col (Uint16, 0 to 16383), kind (Uint8, KIND below), num (Float64: the number,
// the shared string's index, the boolean, or the index of a text in the batch's texts), xf (Uint16, the cell's format) and f
// (Uint32: 1 + the index of its formula in the batch's formulas, 0 none, FORMULA_DROPPED one past FORMULAS_MOST); with the texts
// of its cells (text in the cell, a formula's text result, an error, an ISO date) and its formulas as pools (./strings.mjs), and the
// rows it hid. Only cells with a value or a formula are kept: a cell with a style alone, a row with a style alone, a column style to
// the sheet's end (<col min="5" max="16384">) take no room and are no part of the sheet's extent; nothing is ever sized by the last
// row and column (<dimension> is read for an estimate of the progress, never trusted). The plain colours such cells stand on go beside
// the cells, in areas (./grounds.mjs; the batch's `grounds`), where the workbook has any.
//   - The head (what comes before <sheetData>: its dimension, the default widths, the columns with their widths and the hidden ones,
//     the first view's frozen pane, state="frozen" or "frozenSplit"; `transition`: its formulas are calculated as Lotus did) goes to onHead as <sheetData> starts.
//   - A batch goes to onBatch (its buffers listed, to transfer) every BATCH_CELLS cells or BATCH_MS milliseconds, at a row's end
//     (a row is never cut between two): the first screen does not wait for the sheet's end.
//   - A row or a cell without r is where its order puts it (after the one before); a row's cells out of order are put in order
//     at its end; rows out of order are said (`unordered`: the store orders them at the end).
//   - An error's `vm` (the value's metadata) says one of the newer errors (`errors`: #SPILL!, #CALC!) its value says as #VALUE!. Any
//     other is no error at all but what an older Excel shows of a picture in a cell or a linked data type: the meta lists them (`rich`).
//   - A formula: its text, Excel's escapes read (normal), a shared formula's anchor (its text and range) and the cells that point at it (only the anchor's
//     place: the text is not moved by the reader), an array formula's anchor (its range; `cm` on it: a dynamic array, one that spills);
//     its cached result is the cell's value; a formula with no cached result (no <v>, or an empty one) is KIND.NONE: shown as not
//     calculated, never as 0. The other cells of an array's range, and of a data table's, are said only by the anchor's: they are
//     formulas too ("part", their anchor's place; Excel writes some of them an <f/> with nothing in it), kept though they have no
//     value (a result taken away: not calculated, not blank).
//   - Past CELLS_MOST cells, or TEXTS_MOST bytes of the cells' own texts (looked at a cell at a time: one row may hold gigabytes of
//     them), or BYTES_MOST bytes of the sheet as the store holds it (batchBytes: the cells' columns, their texts and formulas with
//     where each ends, the hidden rows; a sheet of texts written in its cells reaches it before either: "cells"), the cells are no
//     longer kept (the sheet is read on to its merged areas, at its end). The bytes are looked at as a row starts, with room for a
//     row as large as the largest before it (a sheet stops between two rows), and as each cell is kept (a row larger than all
//     before it stops where it reaches them): the batches together are never past BYTES_MOST. Past MERGES_MOST merged areas none
//     more; past FORMULAS_MOST bytes of formulas a formula is FORMULA_DROPPED (its result shown, its text not
//     kept). A time or the inflated bytes run out (the budget's LimitError): what was read is the sheet, `degraded` says why.

/** What a cell holds. */
export const KIND = Object.freeze({ NUMBER: 1, SHARED: 2, TEXT: 3, BOOL: 4, ERROR: 5, ISO: 6, NONE: 7 });
/** A formula whose text was not kept (past FORMULAS_MOST). */
export const FORMULA_DROPPED = 0xffffffff;
/** The last row and column a sheet may have (1,048,576 and 16,384, from 0). */
export const ROW_LAST = 1048575;
export const COL_LAST = 16383;
const ROW_CELLS = COL_LAST + 1;
/** The shared formulas whose anchor is remembered, at most (a child past them says only its group). */
const ANCHORS_MOST = 1_000_000;
/** The cells of rich values listed (the sheet reader's meta), at most. */
export const RICH_MOST = 100_000;

/** Column letters (A, XFD) as a column from 0, or -1. */
export function columnOf(letters) {
  let col = 0;
  for (let at = 0; at < letters.length; at += 1) {
    const code = letters.charCodeAt(at) & ~32;
    if (code < 65 || code > 90) return -1;
    col = col * 26 + (code - 64);
  }
  return col - 1;
}

/** A column from 0 as its letters (0 is A). */
export function lettersOf(col) {
  let out = "";
  for (let at = col + 1; at > 0; at = Math.floor((at - 1) / 26)) out = String.fromCharCode(65 + ((at - 1) % 26)) + out;
  return out;
}

/** An address (B12, $B$12) as { row, col } from 0, or null. */
export function addressOf(text) {
  const match = /^\$?([A-Za-z]{1,3})\$?([0-9]{1,7})$/.exec(String(text ?? "").trim());
  if (!match) return null;
  const col = columnOf(match[1]);
  const row = Number(match[2]) - 1;
  return col >= 0 && col <= COL_LAST && row >= 0 && row <= ROW_LAST ? { row, col } : null;
}

/** A range (A1:B2, or a single cell) as [top, left, bottom, right] from 0, or null. */
export function rangeOf(text) {
  const [from, to = from] = String(text ?? "").split(":");
  const a = addressOf(from);
  const b = addressOf(to);
  if (!a || !b) return null;
  return [Math.min(a.row, b.row), Math.min(a.col, b.col), Math.max(a.row, b.row), Math.max(a.col, b.col)];
}

/** Where a cell is: { row, col } from 0 for "D4" (fast: a cell's r of every cell). */
function cellRef(text, into) {
  let col = 0;
  let at = 0;
  const n = text.length;
  for (; at < n; at += 1) {
    const code = text.charCodeAt(at);
    if (code >= 65 && code <= 90) col = col * 26 + code - 64;
    else if (code >= 97 && code <= 122) col = col * 26 + code - 96;
    else if (code !== 36) break; // $
  }
  let row = 0;
  let digits = 0;
  for (; at < n; at += 1) {
    const code = text.charCodeAt(at);
    if (code >= 48 && code <= 57) {
      row = row * 10 + code - 48;
      digits += 1;
    } else if (code !== 36) return false;
  }
  into.col = col > 0 ? col - 1 : -1;
  into.row = digits > 0 ? row - 1 : -1;
  return true;
}

function createBatch(capacity) {
  return {
    row: new Uint32Array(capacity),
    col: new Uint16Array(capacity),
    kind: new Uint8Array(capacity),
    num: new Float64Array(capacity),
    xf: new Uint16Array(capacity),
    f: new Uint32Array(capacity),
    count: 0,
    texts: createTextPool(1 << 12),
    formulas: createTextPool(1 << 10),
    hidden: [],
    maxCol: -1,
  };
}

/** The buffers of batch `batch` (as onBatch has it), to transfer. */
export const batchBuffers = (batch) => [batch.row.buffer, batch.col.buffer, batch.kind.buffer, batch.num.buffer, batch.xf.buffer, batch.f.buffer, batch.hidden.buffer, ...poolBuffers(batch.texts), ...poolBuffers(batch.formulas), ...(batch.grounds ? [batch.grounds.areas.buffer, batch.grounds.growing.buffer] : [])];

/** The bytes of one cell's columns: row 4, col 2, kind 1, num 8, xf 2, f 4. */
const CELL_BYTES = 21;
/** The bytes batch `batch` (as onBatch has it) is held in: its columns, its texts and formulas with where each ends, its hidden rows. */
export const batchBytes = (batch) =>
  batch.row.byteLength + batch.col.byteLength + batch.kind.byteLength + batch.num.byteLength + batch.xf.byteLength + batch.f.byteLength +
  batch.texts.bytes.byteLength + batch.texts.ends.byteLength + batch.formulas.bytes.byteLength + batch.formulas.ends.byteLength + batch.hidden.byteLength;

// The UTF-8 bytes of `text` as a pool writes it (a lone surrogate as the three of U+FFFD).
function utf8Bytes(text) {
  let bytes = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      at += 1;
    } else bytes += 3;
  }
  return bytes;
}

const yes = (value) => value === "1" || value === "true";
// The number of a cell format as s="…" says it (none, or one there cannot be: the default's).
const styleOf = (text) => {
  const xf = text === null ? 0 : Number(text);
  return Number.isSafeInteger(xf) && xf >= 0 && xf <= 0xffff ? xf : 0;
};
// A number as a file writes one (Number() alone would read 0x1F, 0b1 and Infinity too).
const numberOf = (text) => {
  const value = Number(text);
  if (!Number.isFinite(value)) return NaN;
  if (text.length > 1 && text.charCodeAt(0) === 48 && /[xXbBoO]/.test(text[1])) return NaN;
  return value;
};

/**
 * The reader of one sheet (`errors`: the newer errors, [[vm, text]] of ./metadata.mjs; `grounds`: the colour of each cell format,
 * ./grounds.mjs groundsOf, null where the workbook has none): its XML handler (`handler`, for ./package.mjs parse), `degrade(reason)` (a limit reached: what was read
 * stands) and `finish()` → the sheet's meta: { head, merges (Uint32Array, four to an area: top, left, bottom, right),
 * extent: { rows, cols } (of the cells with a value or a formula), rich (Float64Array: row * 16384 + col of the cells whose error is
 * only what stands for a picture or a linked data type; RICH_MOST of them at most, full: any other error may be one),
 * cells (how many were kept), rows (the rows read: one past the last row seen), unordered, dropped (formulas whose text was not
 * kept), fullCalc (sheetCalcPr: this sheet's results are not to be trusted), guarded (the sheet is protected), groundsCut (the row from which no blank cell's ground was
 * kept, or null: no reason to call the sheet read in part), degraded ({ reason: "cells" | "texts" | "order" | "time" | "inflate" | "merges", rows } or null) }.
 */
export function createSheetReader({ limits, errors = [], grounds: groundOf = null, onHead = () => {}, onBatch = () => {}, now = () => Date.now() }) {
  const richErrors = new Map(errors);
  const capacity = limits.BATCH_CELLS + ROW_CELLS;
  let batch = createBatch(capacity);
  let lastEmit = now();
  const head = { dimension: null, defaultColWidth: null, baseColWidth: null, defaultRowHeight: null, cols: [], frozen: null, transition: false };
  let headSent = false;
  let views = 0;
  let total = 0; // cells kept
  let skipping = false; // past CELLS_MOST: cells read past, not kept
  let degraded = null;
  let unordered = false;
  let maxRow = -1;
  let maxCol = -1;
  let rowsSeen = 0;
  let formulaBytes = 0;
  let dropped = 0;
  let merges = new Uint32Array(1024);
  let mergeCount = 0;
  let hiddenCount = 0;
  let fullCalc = false; // the sheet asks for its formulas to be calculated again on opening
  let guarded = false; // the sheet is protected
  let textBytes = 0;
  let held = 0; // the bytes of the batches handed over (batchBytes)
  let rowFrom = 0; // heldNow() as the row's cells started
  let rowUpper = 0; // at least the bytes of the row's cells so far (three to a character of their texts)
  let rowMost = 0; // the bytes of the largest row so far
  const sharedAnchors = new Map(); // si -> row * 16384 + col of its anchor
  const richCells = []; // row * 16384 + col of the errors that are none (above)
  const grounds = groundOf ? createGroundReader(groundOf, limits.GROUNDS_MOST) : null;
  let parts = null; // the array ranges over each column, the last one there: { top, bottom, anchor (as above) } of 16384 columns
  // where the reader is
  let inData = false;
  let inRow = false;
  let rowIndex = -1;
  let rowStart = 0; // the batch's index of the row's first cell
  let rowSorted = true;
  let lastCol = -1;
  let inCell = false;
  const cell = { row: 0, col: 0, type: "", vm: null, dynamic: false, xf: 0, value: null, hasValue: false, formula: null, inV: false, inF: false, inIs: false, inline: null };
  const ref = { row: 0, col: 0 };
  let tokens = null;
  const rich = createRichText(() => tokens);

  // The bytes of the sheet so far as the store will hold them: the batches handed over and this one (batchBytes of it once made).
  const heldNow = () => held + batch.count * CELL_BYTES + batch.texts.size + batch.texts.count * 4 + batch.formulas.size + batch.formulas.count * 4 + batch.hidden.length * 4;

  const sendHead = () => {
    if (headSent) return;
    headSent = true;
    onHead({ ...head, cols: head.cols.slice() });
  };

  const emit = () => {
    const taken = grounds?.take() ?? null;
    if (batch.count === 0 && batch.hidden.length === 0 && !taken) return;
    const count = batch.count;
    const out = {
      count,
      row: batch.row.slice(0, count),
      col: batch.col.slice(0, count),
      kind: batch.kind.slice(0, count),
      num: batch.num.slice(0, count),
      xf: batch.xf.slice(0, count),
      f: batch.f.slice(0, count),
      texts: batch.texts.done(),
      formulas: batch.formulas.done(),
      hidden: Uint32Array.from(batch.hidden),
      firstRow: count ? batch.row[0] : batch.hidden[0] ?? 0,
      lastRow: count ? batch.row[count - 1] : batch.hidden[batch.hidden.length - 1] ?? 0,
      maxCol: batch.maxCol,
      unordered, // whether rows have come out of their order so far (the store answers no window of it until finish)
      ...(taken ? { grounds: taken } : {}),
    };
    formulaBytes += out.formulas.bytes.length;
    textBytes += out.texts.bytes.length;
    held += batchBytes(out);
    batch = createBatch(capacity);
    lastEmit = now();
    onBatch(out, batchBuffers(out));
  };

  // The cells of the row just read put in order of their columns (a writer that wrote C before A), the last of a column kept.
  const sortRow = () => {
    const from = rowStart;
    const to = batch.count;
    const order = Array.from({ length: to - from }, (_, at) => from + at).sort((a, b) => batch.col[a] - batch.col[b] || a - b);
    const keep = order.filter((at, index) => index === order.length - 1 || batch.col[order[index + 1]] !== batch.col[at]);
    for (const name of ["row", "col", "kind", "num", "xf", "f"]) {
      const column = batch[name];
      const values = keep.map((at) => column[at]);
      values.forEach((value, at) => (column[from + at] = value));
    }
    batch.count = from + keep.length;
  };

  const endRow = () => {
    inRow = false;
    if (!rowSorted) sortRow();
    rowSorted = true;
    grounds?.end();
    const bytes = heldNow() - rowFrom;
    if (bytes > rowMost) rowMost = bytes;
    if (batch.count + batch.hidden.length >= limits.BATCH_CELLS || (batch.count > 0 && now() - lastEmit >= limits.BATCH_MS)) emit();
    rowStart = batch.count;
  };

  const formulaEntry = (formula) => {
    if (formula.type === "shared" && !formula.text && formula.si !== null) {
      const anchor = sharedAnchors.get(formula.si);
      return anchor === undefined ? `c?${formula.si}` : `c${Math.floor(anchor / ROW_CELLS)},${anchor % ROW_CELLS}`;
    }
    if (formula.type === "part") return `p${Math.floor(formula.anchor / ROW_CELLS)},${formula.anchor % ROW_CELLS}`;
    const text = formula.text ?? "";
    if (formula.type === "shared") return `s${formula.ref ?? ""}\u0001${text}`;
    if (formula.type === "array") return `${formula.dynamic ? "d" : "a"}${formula.ref ?? ""}\u0001${text}`;
    if (formula.type === "dataTable") return `t${formula.ref ?? ""}\u0001${text}`;
    return `n${text}`;
  };

  // An array's (a data table's) range as its first cell is read: its other cells, in the rows and the row's cells to come, are its parts.
  const startParts = (formula) => {
    const range = rangeOf(formula.ref);
    if (!range || (range[0] === range[2] && range[1] === range[3]) || cell.col > COL_LAST) return;
    parts ??= { top: new Uint32Array(ROW_CELLS), bottom: new Uint32Array(ROW_CELLS), anchor: new Float64Array(ROW_CELLS) };
    parts.top.fill(range[0], range[1], range[3] + 1);
    parts.bottom.fill(range[2] + 1, range[1], range[3] + 1);
    parts.anchor.fill(cell.row * ROW_CELLS + cell.col, range[1], range[3] + 1);
  };

  const commit = () => {
    if ((cell.formula === null || (cell.formula.type === "normal" && !cell.formula.text)) && parts !== null && cell.col <= COL_LAST && cell.row < parts.bottom[cell.col] && cell.row >= parts.top[cell.col]) cell.formula = { type: "part", anchor: parts.anchor[cell.col], text: null, ref: null, si: null };
    const formula = cell.formula;
    const type = cell.type;
    const value = cell.value;
    const hasValue = cell.hasValue || (type === "inlineStr" && cell.inline !== null);
    const { row, col } = cell;
    if (row < 0 || row > ROW_LAST || col < 0 || col > COL_LAST) return;
    if (!formula && !hasValue) return void grounds?.cell(col, cell.xf, true);
    if (formula !== null && (formula.type === "array" || formula.type === "dataTable")) startParts(formula);
    let kind;
    let num = 0;
    let text = null;
    // nothing in the value: no result (blanks alone are none either, but in a text: Number(" ") would be a 0 the file never said)
    const empty = !cell.hasValue || value === "" || (type !== "str" && type !== "inlineStr" && value.charCodeAt(0) <= 32 && value.trim() === "");
    switch (type) {
      case "s": {
        if (empty) kind = KIND.NONE;
        else {
          kind = KIND.SHARED;
          num = /^\s*\d+\s*$/.test(value) ? Number(value) : -1;
        }
        break;
      }
      case "str":
        kind = KIND.TEXT;
        text = unescapeText(value ?? "");
        if (!cell.hasValue && formula) kind = KIND.NONE;
        break;
      case "inlineStr":
        kind = KIND.TEXT;
        text = cell.inline ?? value ?? "";
        break;
      case "b":
        if (empty) kind = KIND.NONE;
        else {
          kind = KIND.BOOL;
          const flag = value.trim();
          num = flag === "1" || flag.toLowerCase() === "true" ? 1 : 0;
        }
        break;
      case "e":
        if (empty) kind = KIND.NONE;
        else {
          kind = KIND.ERROR;
          text = richErrors.get(cell.vm) ?? value.trim();
          if (cell.vm !== null && !richErrors.has(cell.vm) && richCells.length < RICH_MOST) richCells.push(cell.row * ROW_CELLS + cell.col);
        }
        break;
      case "d":
        if (empty) kind = KIND.NONE;
        else {
          kind = KIND.ISO;
          text = value.trim();
        }
        break;
      default:
        if (empty) {
          if (!formula) return void grounds?.cell(col, cell.xf, true);
          kind = KIND.NONE;
        } else if (!Number.isNaN((num = numberOf(value)))) {
          kind = KIND.NUMBER;
        } else {
          num = 0;
          kind = KIND.TEXT;
          text = value;
        }
    }
    if (kind === KIND.NONE && !formula) return void grounds?.cell(col, cell.xf, true);
    grounds?.cell(col, cell.xf, false);
    if (formula && formula.type === "shared" && formula.text && formula.si !== null && sharedAnchors.size < ANCHORS_MOST) sharedAnchors.set(formula.si, row * ROW_CELLS + col);
    if (skipping) return;
    if (text !== null && textBytes + batch.texts.size + text.length > limits.TEXTS_MOST) {
      skipping = true;
      degraded = { reason: "texts", rows: rowsSeen };
      return;
    }
    const entry = formula && formulaBytes + batch.formulas.size <= limits.FORMULAS_MOST ? formulaEntry(formula) : null;
    // the sheet's bytes with this cell's: a sum of three bytes a character first (cheap), the bytes themselves only near the limit
    rowUpper += CELL_BYTES + (text === null ? 0 : text.length * 3 + 4) + (entry === null ? 0 : entry.length * 3 + 4);
    if (rowFrom + rowUpper > limits.BYTES_MOST && heldNow() + CELL_BYTES + (text === null ? 0 : utf8Bytes(text) + 4) + (entry === null ? 0 : utf8Bytes(entry) + 4) > limits.BYTES_MOST) {
      skipping = true;
      degraded = { reason: "cells", rows: rowsSeen };
      return;
    }
    const at = batch.count;
    if (at - rowStart >= ROW_CELLS || at >= capacity) return; // a row of more cells than a sheet has columns: the same ones again
    if (at > rowStart && col <= batch.col[at - 1]) rowSorted = false;
    batch.row[at] = row;
    batch.col[at] = col;
    batch.kind[at] = kind;
    batch.num[at] = text === null ? num : batch.texts.add(text);
    batch.xf[at] = cell.xf;
    if (formula) {
      if (entry === null) {
        batch.f[at] = FORMULA_DROPPED;
        dropped += 1;
      } else batch.f[at] = batch.formulas.add(entry) + 1;
    } else batch.f[at] = 0;
    batch.count = at + 1;
    total += 1;
    if (row > maxRow) maxRow = row;
    if (col > maxCol) maxCol = col;
    if (col > batch.maxCol) batch.maxCol = col;
  };

  const handler = {
    open(tag) {
      const name = tag.name;
      if (inCell) {
        if (cell.inIs) {
          rich.open(tag);
          return;
        }
        if (name === "v") {
          cell.inV = true;
          cell.hasValue = true;
          cell.value = "";
          if (!tag.self) tokens.keepText = !skipping;
        } else if (name === "f") {
          const type = tag.get("t");
          cell.formula = { type: type === "shared" || type === "array" || type === "dataTable" ? type : "normal", text: null, ref: tag.get("ref"), si: tag.get("si"), dynamic: cell.dynamic };
          if (!tag.self) {
            cell.inF = true;
            tokens.keepText = !skipping;
          }
        } else if (name === "is") {
          cell.inIs = !tag.self;
          cell.inline = "";
          rich.start();
        }
        return;
      }
      if (name === "c") {
        if (!inRow) return; // a cell in no row: not a workbook's
        inCell = true;
        const r = tag.get("r");
        cell.col = r !== null && cellRef(r, ref) && ref.col >= 0 ? ref.col : lastCol + 1;
        cell.row = rowIndex;
        lastCol = cell.col;
        cell.xf = styleOf(tag.get("s"));
        cell.type = tag.get("t") ?? "";
        cell.dynamic = tag.get("cm") !== null;
        cell.vm = cell.type === "e" && tag.get("vm") !== null ? Number(tag.get("vm")) || 0 : null;
        cell.value = null;
        cell.hasValue = false;
        cell.formula = null;
        cell.inV = cell.inF = cell.inIs = false;
        cell.inline = null;
        if (tag.self) {
          inCell = false;
          commit();
        }
        return;
      }
      if (name === "row") {
        if (!inData) return;
        if (inRow) endRow(); // a row inside a row (no workbook's): the one before ends here
        inRow = true;
        const r = tag.get("r");
        const at = r === null ? NaN : Number(r) - 1;
        const next = Number.isSafeInteger(at) && at >= 0 && at <= ROW_LAST ? at : rowIndex + 1;
        const backward = next <= rowIndex && rowsSeen > 0; // a row written out of its order (or twice)
        const rowsBefore = rowsSeen;
        rowIndex = next;
        rowsSeen = Math.max(rowsSeen, rowIndex + 1);
        rowStart = batch.count;
        lastCol = -1;
        // the sheet's bytes: room for a row as large as the largest before it, and for this one's place among the hidden rows
        const full = total >= limits.CELLS_MOST || heldNow() + rowMost + 4 > limits.BYTES_MOST;
        const stop = full ? "cells" : textBytes + batch.texts.size >= limits.TEXTS_MOST ? "texts" : (backward || unordered) && total >= limits.UNORDERED_MOST ? "order" : null;
        if (!skipping && stop) {
          skipping = true;
          degraded = { reason: stop, rows: rowsBefore };
          emit();
        } else if (backward && !skipping) unordered = true;
        // a height of 0 hides a row too, one said by hand (Excel passes over it in a SUBTOTAL(109 …) and writes it hidden)
        const hidden = yes(tag.get("hidden")) || (yes(tag.get("customHeight")) && Number(tag.get("ht") ?? 1) === 0);
        if (hidden && !skipping && rowIndex <= ROW_LAST && hiddenCount <= ROW_LAST) {
          batch.hidden.push(rowIndex);
          hiddenCount += 1;
        }
        rowFrom = heldNow();
        rowUpper = 0;
        if (grounds !== null && skipping) grounds.stop();
        else if (grounds !== null && rowIndex <= ROW_LAST) grounds.row(rowIndex, yes(tag.get("customFormat")) ? styleOf(tag.get("s")) : null);
        if (tag.self) endRow();
        return;
      }
      switch (name) {
        case "sheetData":
          sendHead();
          inData = !tag.self;
          rowIndex = -1;
          break;
        case "sheetPr":
          head.transition = yes(tag.get("transitionEvaluation"));
          break;
        case "sheetCalcPr":
          fullCalc = yes(tag.get("fullCalcOnLoad"));
          break;
        case "sheetProtection":
          guarded = yes(tag.get("sheet"));
          break;
        case "dimension":
          head.dimension = tag.get("ref");
          break;
        case "sheetFormatPr": {
          const number = (key) => {
            const value = Number(tag.get(key));
            return Number.isFinite(value) && value >= 0 ? value : null;
          };
          head.defaultColWidth = number("defaultColWidth");
          head.baseColWidth = number("baseColWidth");
          head.defaultRowHeight = number("defaultRowHeight");
          break;
        }
        case "col": {
          if (head.cols.length >= ROW_CELLS) break;
          const min = Number(tag.get("min"));
          const max = Number(tag.get("max"));
          if (!(min >= 1 && max >= min)) break;
          const width = Number(tag.get("width"));
          const last = Math.min(max, ROW_CELLS) - 1;
          const ground = grounds !== null && tag.get("style") !== null && min <= ROW_CELLS ? hexOfGround(grounds.col(min - 1, last, styleOf(tag.get("style"))) ?? undefined) : null;
          head.cols.push({ min: min - 1, max: last, width: Number.isFinite(width) && width >= 0 ? width : null, hidden: yes(tag.get("hidden")), ...(ground ? { ground } : {}) });
          break;
        }
        case "sheetView":
          views += 1;
          break;
        case "pane": {
          if (views !== 1 || head.frozen) break;
          const state = tag.get("state");
          if (state === "frozen" || state === "frozenSplit") {
            const rows = Number(tag.get("ySplit"));
            const cols = Number(tag.get("xSplit"));
            head.frozen = { rows: Number.isSafeInteger(rows) && rows > 0 ? Math.min(rows, ROW_LAST) : 0, cols: Number.isSafeInteger(cols) && cols > 0 ? Math.min(cols, COL_LAST) : 0 };
          }
          break;
        }
        case "mergeCell": {
          const area = rangeOf(tag.get("ref"));
          if (!area) break;
          if (mergeCount >= limits.MERGES_MOST) {
            if (!degraded) degraded = { reason: "merges", rows: rowsSeen };
            break;
          }
          if ((mergeCount + 1) * 4 > merges.length) {
            const grown = new Uint32Array(merges.length * 2);
            grown.set(merges);
            merges = grown;
          }
          merges.set(area, mergeCount * 4);
          mergeCount += 1;
          break;
        }
        default:
      }
    },
    close(name) {
      if (inCell) {
        if (cell.inIs) {
          if (name === "is") {
            cell.inIs = false;
            cell.inline = rich.end();
          } else rich.close(name);
          return;
        }
        if (name === "v") {
          cell.inV = false;
          tokens.keepText = false;
        } else if (name === "f") {
          cell.inF = false;
          tokens.keepText = false;
          if (cell.formula) cell.formula.text = unescapeText(cell.formula.text ?? "");
        } else if (name === "c") {
          inCell = false;
          commit();
        }
        return;
      }
      if (name === "row") {
        if (inRow) endRow();
      } else if (name === "sheetData") {
        inData = false;
        emit();
      }
    },
    text(text) {
      if (!inCell) return;
      if (cell.inIs) rich.text(text);
      else if (cell.inV) {
        if (cell.value.length < TEXT_MOST) cell.value += text;
      } else if (cell.inF && cell.formula && (cell.formula.text?.length ?? 0) < TEXT_MOST) cell.formula.text = (cell.formula.text ?? "") + text;
    },
  };
  Object.defineProperty(handler, "tokens", {
    get: () => tokens,
    set: (value) => {
      tokens = value;
    },
  });

  return {
    handler,
    get cells() {
      return total;
    },
    degrade(reason) {
      if (!degraded || degraded.reason === "merges") degraded = { reason, rows: rowsSeen };
    },
    finish() {
      sendHead();
      emit();
      return {
        head,
        merges: merges.slice(0, mergeCount * 4),
        extent: { rows: maxRow + 1, cols: maxCol + 1 },
        rich: Float64Array.from(richCells),
        cells: total,
        rows: rowsSeen,
        unordered,
        dropped,
        degraded,
        fullCalc,
        guarded,
        groundsCut: grounds?.cut ?? null,
      };
    },
  };
}

/**
 * Sheet part `part` of package `pkg` (opened with the read's budget: ./package.mjs openPackage) read within `limits`: its head to
 * onHead, its cells to onBatch(batch, buffers) as they are read; → the sheet's meta (createSheetReader's finish). A part that is not
 * XML, or whose bytes are not what the zip says, throws BookError "corrupt"; a cancel throws as the budget's check throws.
 */
export async function readSheet(pkg, part, { limits, errors, grounds, onHead, onBatch, now }) {
  const reader = createSheetReader({ limits, errors, grounds, onHead, onBatch, now });
  try {
    await pkg.parse(part, reader.handler);
  } catch (error) {
    if (!(error instanceof LimitError)) throw error;
    reader.degrade(error.reason);
  }
  return reader.finish();
}
