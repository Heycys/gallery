import { COLUMNS_MOST } from "../../../shared/column-widths.mjs";
import { opened, withAttributes } from "./cell.mjs";
import { splicesFrom } from "./splices.mjs";
import { CLOSE, OPEN, PatchError, SELF, bytesOf, createTagScanner, textOfBytes } from "./tags.mjs";

// The widths of a sheet's columns (docs/folders.md "Editing a workbook", "A column's width"): its <cols>, whose every <col> says one
// width, one look, hidden or not, an outline's level … for a run of columns (min to max, from 1). Nothing else of the sheet is touched.
//   - A run with a column in it that takes another width is cut where it must be: each piece is the <col> as it is written with its own
//     min and max, so that what else the run says (a look, hidden, an outline, what this does not know) stands for all its columns.
//   - The column's own piece gets `width` and customWidth="1", and loses bestFit (that Excel fitted it itself).
//   - Columns no run speaks of get one, at their place in the order; a sheet with no <cols> gets that, right before its cells' element
//     (behind whatever comes before it: sheetFormatPr as a rule).
// Runs out of order, over each other or past the last column, and anything in <cols> that is not a <col>, are refused
// ("columns"): Excel mends such a file itself, in a way nothing here knows. Pure: a part's blocks in (read as far as its cells, no
// further), splices out.

const EMPTY = new Uint8Array(0);
const yes = (value) => value === "1" || value === "true" || value === "on";
const wholeOf = (text) => (/^\s*\d{1,9}\s*$/.test(text ?? "") ? Number(text) : null);

/** The columns' runs of a sheet part (its `blocks`) and where they stand: { runs: [{ min, max (from 0), at, end (its tags'), from, cut (its first tag's) … }], list (its <cols>), behind, prefix, format (sheetFormatPr's) }. */
async function readRuns(blocks) {
  const runs = [];
  let behind = null; // just past what stands before the cells: where a <cols> would go
  let prefix = "";
  let list = null; // the last <cols>: { prefix, self: { at, bytes } (written closed in itself), inside (just past its start tag) }
  let within = false;
  let run = null; // a <col …> not closed in itself, until it is
  let done = false;
  const format = { defaultColWidth: null, baseColWidth: null };
  const scanner = createTagScanner((tag) => {
    if (done) return;
    if (tag.depth === 0) {
      if (tag.kind === CLOSE) return;
      if (!tag.is("worksheet")) throw new PatchError("kind", { what: tag.local });
      [behind, prefix] = [tag.end, tag.prefix];
      return;
    }
    if (tag.depth === 1) {
      if (tag.is("sheetData")) done = true;
      else if (tag.is("sheetFormatPr")) for (const name of Object.keys(format)) format[name] ??= Number(tag.get(name)) || null;
      else if (tag.is("cols")) {
        within = tag.kind === OPEN;
        if (tag.kind !== CLOSE) list = { prefix: tag.prefix, self: tag.kind === SELF ? { at: tag.at, bytes: scanner.slice(tag.at, tag.end) } : null, inside: tag.end };
      }
      if (!done && tag.kind !== OPEN) behind = tag.end;
      return;
    }
    if (!within) return;
    if (tag.depth !== 2 || !tag.is("col")) throw new PatchError("columns", { what: tag.local });
    if (tag.kind === CLOSE) {
      run.end = tag.end;
      return;
    }
    const [min, max] = [wholeOf(tag.get("min")), wholeOf(tag.get("max"))];
    if (min === null || max === null || min < 1 || max < min || max > COLUMNS_MOST) throw new PatchError("columns", { what: "col" });
    if (runs.length && min - 1 <= runs[runs.length - 1].max) throw new PatchError("columns", { what: "order" });
    const width = Number(tag.get("width"));
    run = { min: min - 1, max: max - 1, at: tag.at, end: tag.end, from: tag.end, cut: scanner.slice(tag.at, tag.end), prefix: tag.prefix, width: Number.isFinite(width) && width >= 0 ? width : null, hidden: yes(tag.get("hidden")) };
    runs.push(run);
  });
  for await (const block of blocks) {
    scanner.write(block);
    if (done) break;
  }
  if (!done) throw new PatchError("markup", { what: "sheetData" });
  return { runs, list, behind, prefix, format };
}

/**
 * The sheet part `blocks` gives with each of `columns` ([{ col (from 0), width (as the file says one) }], each column once) that wide:
 * { splices, cols (its runs then: [{ min, max, width (0: not said), hidden }], as ../sheet.mjs reads them), was (its runs before), format
 * ({ defaultColWidth, baseColWidth }: what its other columns go by) }.
 */
export async function patchCols(blocks, columns) {
  const wanted = [...columns].sort((a, b) => a.col - b.col);
  for (const [at, { col, width }] of wanted.entries()) {
    if (!Number.isInteger(col) || col < 0 || col >= COLUMNS_MOST || !(width >= 0 && width <= 256) || col === wanted[at - 1]?.col) throw new PatchError("value", { what: "column", col });
  }
  const { runs, list, behind, prefix, format } = await readRuns(blocks);
  const splices = [];
  const cols = [];
  let next = 0; // the first of `wanted` not done yet
  // Columns `min` to `max` of what is wanted, side by side and of one width.
  const stretch = (last) => {
    const { col: min, width } = wanted[next];
    let max = min;
    for (next += 1; next < wanted.length && wanted[next].col === max + 1 && max < last && wanted[next].width === width; next += 1) max += 1;
    return { min, max, width };
  };
  // The runs for what is wanted before column `end` that no run speaks of.
  const fresh = (end, own) => {
    let out = "";
    while (next < wanted.length && wanted[next].col < end) {
      const each = stretch(end - 1);
      out += `<${own}col min="${each.min + 1}" max="${each.max + 1}" width="${each.width}" customWidth="1"/>`;
      cols.push({ ...each, hidden: false });
    }
    return out;
  };
  for (const run of runs) {
    const before = fresh(run.min, run.prefix);
    if (before) splices.push({ at: run.at, cut: EMPTY, put: bytesOf(before) });
    if (next >= wanted.length || wanted[next].col > run.max) {
      cols.push({ min: run.min, max: run.max, width: run.width, hidden: run.hidden });
      continue;
    }
    const tag = textOfBytes(run.cut);
    const [empty, closing] = [run.end === run.from, run.end === run.from ? "" : `</${run.prefix}col>`];
    const pieces = [];
    const piece = (min, max, width) => {
      const own = [["min", min + 1], ["max", max + 1]];
      if (width !== null) own.push(["width", width, ["max"]], ["bestFit", null], ["customWidth", 1, ["width"]]);
      pieces.push(withAttributes(tag, own));
      cols.push({ min, max, width: width ?? run.width, hidden: run.hidden });
    };
    let from = run.min;
    while (next < wanted.length && wanted[next].col <= run.max) {
      const each = stretch(run.max);
      if (each.min > from) piece(from, each.min - 1, null);
      piece(each.min, each.max, each.width);
      from = each.max + 1;
    }
    if (from <= run.max) piece(from, run.max, null);
    // (one written open and closed keeps its closing tag behind the last piece)
    splices.push({ at: run.at, cut: run.cut, put: bytesOf(pieces.join(empty ? "" : closing)) });
  }
  const rest = fresh(COLUMNS_MOST, list?.prefix ?? prefix);
  if (rest) {
    const last = runs[runs.length - 1];
    if (last) splices.push({ at: last.end, cut: EMPTY, put: bytesOf(rest) });
    else if (list?.self) splices.push({ at: list.self.at, cut: list.self.bytes, put: bytesOf(`${opened(textOfBytes(list.self.bytes))}${rest}</${list.prefix}cols>`) });
    else if (list) splices.push({ at: list.inside, cut: EMPTY, put: bytesOf(rest) });
    else splices.push({ at: behind, cut: EMPTY, put: bytesOf(`<${prefix}cols>${rest}</${prefix}cols>`) });
  }
  return { splices: splicesFrom(splices), cols, was: runs.map(({ min, max, width, hidden }) => ({ min, max, width, hidden })), format };
}
